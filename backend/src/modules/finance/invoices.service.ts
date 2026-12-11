import { ForbiddenException, Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../../common/settings/settings.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import { CreateInvoiceDto, ListInvoicesDto } from './finance.dto';
import {
  InvoiceCtx,
  InvoiceStatus,
  PAYABLE_INVOICE_STATUSES,
  invoiceRequestMachine,
} from './finance.state';
import { day, err, notify } from './finance.util';
import { InvoiceRequestsService } from './invoice-requests.service';

const include = {
  po: { select: { id: true, poNo: true } },
  client: { select: { id: true, legalName: true } },
} satisfies Prisma.InvoiceInclude;

type Row = Prisma.InvoiceGetPayload<{ include: typeof include }>;

const OPEN_FOR_PAYMENT = new Set<string>(PAYABLE_INVOICE_STATUSES);

/** Format nomor dari `invoice.number_format`, mis. `INV/{YYYY}/{SEQ:5}`. */
function numberParts(format: string, year: number) {
  const m = /\{SEQ:(\d+)\}/.exec(format);
  const width = m ? Number(m[1]) : 5;
  const [before, after] = m
    ? [format.slice(0, m.index), format.slice(m.index + m[0].length)]
    : [format + '/', ''];
  const fill = (s: string) => s.replace('{YYYY}', String(year));
  return { prefix: fill(before), suffix: fill(after), width };
}

/** Invoice yang diterbitkan Finance dari permintaan CS (FR-FN-02). Status pembayaran dihitung sistem dari pembayaran terverifikasi. */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly requests: InvoiceRequestsService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'Invoice',
    ) as Prisma.InvoiceWhereInput;
  }

  /** "Terlambat" dihitung sistem (BR-02): lewat jatuh tempo dan belum lunas atau batal. */
  private present(row: Row) {
    const today = this.clock.today();
    return {
      ...row,
      isOverdue:
        !!row.dueDate &&
        row.dueDate.getTime() < today.getTime() &&
        OPEN_FOR_PAYMENT.has(row.status),
    };
  }

  /** Nomor berikutnya per tahun dengan advisory lock, supaya dua penerbitan bersamaan tidak mendapat nomor sama. */
  private async nextNumber(tx: DbTx, year: number) {
    const format = await this.settings.get<string>(
      'invoice.number_format',
      'INV/{YYYY}/{SEQ:5}',
    );
    const { prefix, suffix, width } = numberParts(format, year);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'invoice_no_' + year}))`;
    const existing = await tx.$queryRaw<{ invoice_no: string }[]>`
      SELECT invoice_no FROM invoices WHERE invoice_no LIKE ${prefix.replace(/[%_\\]/g, '\\$&') + '%'}`;
    let max = 0;
    for (const { invoice_no } of existing) {
      if (!invoice_no.endsWith(suffix)) continue;
      const mid = invoice_no.slice(
        prefix.length,
        invoice_no.length - suffix.length,
      );
      if (/^\d+$/.test(mid)) max = Math.max(max, Number(mid));
    }
    return `${prefix}${String(max + 1).padStart(width, '0')}${suffix}`;
  }

  async create(dto: CreateInvoiceDto, ability: AppAbility, user: AuthUser) {
    // spec §9: penerbit wajib Finance, bukan sekadar pemegang izin kelola
    if (!user.roles.includes('FINANCE'))
      throw new ForbiddenException(
        'Hanya Finance yang dapat menerbitkan invoice.',
      );
    const requestId = BigInt(dto.invoiceRequestId);
    const issueDate = dto.issueDate ? day(dto.issueDate) : this.clock.today();
    const dueDate = day(dto.dueDate);
    if (dueDate.getTime() < issueDate.getTime())
      throw err(
        'DUE_DATE_BEFORE_ISSUE',
        'Tanggal jatuh tempo tidak boleh sebelum tanggal terbit.',
      );
    return this.prisma.client.$transaction(async (tx) => {
      const visible = await tx.invoiceRequest.findFirst({
        where: {
          AND: [
            { id: requestId },
            accessibleWhere(
              ability,
              'update',
              'InvoiceRequest',
            ) as Prisma.InvoiceRequestWhereInput,
          ],
        },
        select: { id: true },
      });
      if (!visible) return notFound('Permintaan invoice');
      // kunci baris permintaan: dua penerbitan bersamaan dari permintaan yang sama tidak boleh keduanya lolos
      await tx.$queryRaw`SELECT id FROM invoice_requests WHERE id = ${requestId} FOR UPDATE`;
      const { status, ctx } = await this.requests.loadForTransition(
        requestId,
        tx,
      );
      if (dto.billingBasis?.trim()) ctx.billingBasis = dto.billingBasis;
      await invoiceRequestMachine.resolve(status, 'issue', ctx, ability);
      const req = await tx.invoiceRequest.findFirstOrThrow({
        where: { id: requestId },
        include: { po: true },
      });
      // nilai dan jenis divalidasi ulang terhadap kondisi PO saat ini
      await this.requests.assertRequestable(
        tx,
        req.poId,
        req.invoiceType,
        req.amount.toString(),
        requestId,
      );
      const invoiceNo = await this.nextNumber(tx, issueDate.getUTCFullYear());
      const invoice = await tx.invoice.create({
        data: {
          invoiceNo,
          invoiceRequestId: requestId,
          poId: req.poId,
          clientId: req.po.clientId,
          invoiceType: req.invoiceType,
          amount: req.amount,
          issueDate,
          dueDate,
          status: 'terbit',
          issuedBy: user.id,
          paidAmount: 0,
          outstanding: req.amount,
        },
        include,
      });
      await tx.invoiceRequest.update({
        where: { id: requestId },
        data: {
          status: 'diterbitkan',
          basisConfirmedBy: user.id,
          billingBasis: dto.billingBasis?.trim() || req.billingBasis,
        },
      });
      // BR-11: Deposit dicatat di tabel terpisah dan tidak pernah menjadi pembayaran tahap
      if (req.invoiceType === 'deposit')
        await tx.deposit.create({
          data: {
            masterPoId: req.poId,
            invoiceId: invoice.id,
            amount: req.amount,
            status: 'ditagih',
          },
        });
      await this.activity.record(
        {
          entityType: 'invoices',
          entityId: invoice.id,
          action: 'invoice.issued',
          after: invoice,
        },
        tx,
      );
      await this.activity.record(
        {
          entityType: 'invoice_requests',
          entityId: requestId,
          action: 'invoice_request.issued',
          before: { status },
          after: { status: 'diterbitkan', invoiceId: invoice.id },
        },
        tx,
      );
      await notify(
        tx,
        this.clock,
        { userId: req.requestedBy },
        { type: 'invoices', id: invoice.id },
        `Invoice ${invoice.invoiceNo} telah diterbitkan Finance.`,
      );
      return this.present(invoice);
    });
  }

  async list(q: ListInvoicesDto, ability: AppAbility) {
    const filters: Prisma.InvoiceWhereInput[] = [this.where(ability, 'read')];
    if (q.poId) filters.push({ poId: BigInt(q.poId) });
    if (q.clientId) filters.push({ clientId: BigInt(q.clientId) });
    if (q.status) filters.push({ status: q.status });
    if (q.invoiceType) filters.push({ invoiceType: q.invoiceType });
    if (q.overdue === true)
      filters.push({
        dueDate: { lt: this.clock.today() },
        status: { in: [...PAYABLE_INVOICE_STATUSES] },
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.invoice.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.invoice.count({ where }),
    ]);
    return paginated(
      rows.map((r) => this.present(r)),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.invoice.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
      include,
    });
    return row ? this.present(row) : notFound('Invoice');
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const row = await tx.invoice.findFirst({
      where: { id },
      include: {
        paymentsByInvoice: {
          where: { status: { not: 'ditolak' } },
          select: { id: true },
        },
      },
    });
    if (!row) return notFound('Invoice');
    const ctx: InvoiceCtx = {
      invoiceId: id,
      livePayments: row.paymentsByInvoice.length,
    };
    return {
      status: row.status as InvoiceStatus,
      ctx,
      record: row as unknown as Record<string, unknown>,
    };
  }

  /** Efek samping transisi: `send` mencatat tanggal kirim; `cancel` wajib beralasan dan membatalkan Deposit yang belum dibayar. */
  async onTransition(tx: DbTx, id: bigint, action: string, note?: string) {
    if (action === 'send')
      await tx.invoice.update({
        where: { id },
        data: { sentToClientDate: this.clock.today() },
      });
    if (action === 'cancel') {
      if (!note?.trim())
        throw err(
          'CANCEL_REASON_REQUIRED',
          'Alasan pembatalan invoice wajib diisi.',
          { type: 'invoices', id: String(id) },
        );
      // Deposit yang ditagih lewat invoice ini ikut tidak berlaku; yang sudah diterima tidak pernah sampai di sini (ada pembayaran)
      await tx.deposit.updateMany({
        where: { invoiceId: id, status: 'ditagih' },
        data: { deletedAt: this.clock.now() },
      });
    }
  }
}
