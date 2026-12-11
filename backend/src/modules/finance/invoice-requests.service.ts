import { Injectable } from '@nestjs/common';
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
import {
  CreateInvoiceRequestDto,
  ListInvoiceRequestsDto,
  UpdateInvoiceRequestDto,
} from './finance.dto';
import { err, notify } from './finance.util';
import {
  InvoiceRequestCtx,
  InvoiceRequestStatus,
  PRODUCTION_INVOICE_TYPES,
} from './finance.state';

const include = {
  po: { select: { id: true, poNo: true, clientId: true } },
  invoicesByInvoiceRequest: {
    where: { status: { not: 'batal' } },
    select: { id: true, invoiceNo: true, status: true },
  },
} satisfies Prisma.InvoiceRequestInclude;

type Row = Prisma.InvoiceRequestGetPayload<{ include: typeof include }>;

/** Bentuk respons: invoice yang masih berlaku dilaporkan sebagai satu `invoice` (atau null). */
export function presentRequest(row: Row) {
  const { invoicesByInvoiceRequest, ...rest } = row;
  return { ...rest, invoice: invoicesByInvoiceRequest[0] ?? null };
}

/** Permintaan invoice dari CS ke Finance (FR-FN-01). Aturan nilai dan jenis ditegakkan di sini, bukan di UI. */
@Injectable()
export class InvoiceRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'InvoiceRequest',
    ) as Prisma.InvoiceRequestWhereInput;
  }

  /**
   * Aturan jenis dan nilai permintaan. `excludeId` mengecualikan permintaan yang sedang diubah dari hitungan.
   * - PO harus aktif dan tidak dibekukan.
   * - Deposit hanya untuk PO Induk, nilainya persentase Deposit PO (BR-11), dan hanya satu.
   * - Uang muka dan pelunasan tidak untuk PO Induk (Deposit terpisah dari pembayaran tahap), dan total tagihan produksi
   *   tidak melebihi nilai PO.
   */
  async assertRequestable(
    tx: DbTx,
    poId: bigint,
    invoiceType: string,
    amount: string,
    excludeId?: bigint,
  ) {
    const po = await tx.purchaseOrder.findFirst({ where: { id: poId } });
    if (!po) return notFound('PO');
    const ref = { type: 'purchase_orders', id: String(po.id) };
    if (po.status !== 'aktif' || po.frozen)
      throw err(
        'INVOICE_PO_NOT_ACTIVE',
        'Invoice hanya dapat diminta untuk PO yang aktif dan tidak dibekukan.',
        ref,
      );
    const value = new Prisma.Decimal(amount);

    if (invoiceType === 'deposit') {
      if (po.poType !== 'induk')
        throw err(
          'DEPOSIT_ONLY_MASTER_PO',
          'Deposit hanya ditagihkan pada PO Induk.',
          ref,
        );
      const pct = po.depositPct
        ? po.depositPct
        : new Prisma.Decimal(
            await this.settings.get<number>('po.default_deposit_pct', 30),
          );
      const expected = po.totalValue.mul(pct).div(100).toDecimalPlaces(2);
      if (!value.eq(expected))
        throw err(
          'DEPOSIT_AMOUNT_MISMATCH',
          `Nilai Deposit harus ${pct.toString()}% dari nilai PO Induk, yaitu ${expected.toFixed(2)}.`,
          ref,
        );
      const existing = await tx.invoiceRequest.findFirst({
        where: {
          poId,
          invoiceType: 'deposit',
          status: { not: 'dikembalikan' },
          ...(excludeId ? { id: { not: excludeId } } : {}),
          OR: [
            { status: { in: ['diajukan', 'diperiksa'] } },
            {
              invoicesByInvoiceRequest: { some: { status: { not: 'batal' } } },
            },
          ],
        },
        select: { id: true },
      });
      if (existing)
        throw err(
          'DEPOSIT_ALREADY_REQUESTED',
          'PO Induk ini sudah punya permintaan atau invoice Deposit.',
          { type: 'invoice_requests', id: String(existing.id) },
        );
      return po;
    }

    if ((PRODUCTION_INVOICE_TYPES as readonly string[]).includes(invoiceType)) {
      if (po.poType === 'induk')
        throw err(
          'STAGE_INVOICE_NOT_ON_MASTER_PO',
          'Uang muka dan pelunasan ditagihkan pada PO Parsial atau PO Sekaligus, bukan PO Induk. Deposit dicatat terpisah (BR-11).',
          ref,
        );
      const types = [...PRODUCTION_INVOICE_TYPES];
      const [open, issued] = await Promise.all([
        tx.invoiceRequest.aggregate({
          _sum: { amount: true },
          where: {
            poId,
            invoiceType: { in: types },
            status: { in: ['diajukan', 'diperiksa'] },
            ...(excludeId ? { id: { not: excludeId } } : {}),
          },
        }),
        tx.invoice.aggregate({
          _sum: { amount: true },
          where: {
            poId,
            invoiceType: { in: types },
            status: { not: 'batal' },
          },
        }),
      ]);
      const committed = (open._sum.amount ?? new Prisma.Decimal(0)).plus(
        issued._sum.amount ?? 0,
      );
      if (committed.plus(value).gt(po.totalValue))
        throw err(
          'INVOICE_EXCEEDS_PO',
          `Total tagihan produksi (${committed.plus(value).toFixed(2)}) melebihi nilai PO (${po.totalValue.toFixed(2)}).`,
          ref,
        );
    }
    return po;
  }

  async create(
    dto: CreateInvoiceRequestDto,
    ability: AppAbility,
    user: AuthUser,
  ) {
    const poId = BigInt(dto.poId);
    return this.prisma.client.$transaction(async (tx) => {
      const readable = await tx.purchaseOrder.findFirst({
        where: {
          AND: [
            { id: poId },
            accessibleWhere(
              ability,
              'read',
              'PurchaseOrder',
            ) as Prisma.PurchaseOrderWhereInput,
          ],
        },
        select: { id: true },
      });
      if (!readable) return notFound('PO');
      const po = await this.assertRequestable(
        tx,
        poId,
        dto.invoiceType,
        dto.amount,
      );
      const row = await tx.invoiceRequest.create({
        data: {
          poId,
          requestedBy: user.id,
          invoiceType: dto.invoiceType,
          amount: dto.amount,
          billingBasis: dto.billingBasis ?? null,
        },
        include,
      });
      await this.activity.record(
        {
          entityType: 'invoice_requests',
          entityId: row.id,
          action: 'invoice_request.created',
          after: row,
        },
        tx,
      );
      await notify(
        tx,
        this.clock,
        { role: 'FINANCE' },
        { type: 'invoice_requests', id: row.id },
        `Permintaan invoice ${dto.invoiceType} untuk ${po.poNo} menunggu diperiksa Finance.`,
      );
      return presentRequest(row);
    });
  }

  async list(q: ListInvoiceRequestsDto, ability: AppAbility) {
    const filters: Prisma.InvoiceRequestWhereInput[] = [
      this.where(ability, 'read'),
    ];
    if (q.poId) filters.push({ poId: BigInt(q.poId) });
    if (q.status) filters.push({ status: q.status });
    if (q.invoiceType) filters.push({ invoiceType: q.invoiceType });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.invoiceRequest.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.invoiceRequest.count({ where }),
    ]);
    return paginated(rows.map(presentRequest), total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.invoiceRequest.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
      include,
    });
    return row ? presentRequest(row) : notFound('Permintaan invoice');
  }

  /** CS memperbaiki permintaannya selama belum diperiksa Finance atau setelah dikembalikan. Nilai divalidasi ulang. */
  async update(id: bigint, dto: UpdateInvoiceRequestDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const before = await tx.invoiceRequest.findFirst({
        where: { AND: [{ id }, this.where(ability, 'read')] },
      });
      if (!before) return notFound('Permintaan invoice');
      if (!['diajukan', 'dikembalikan'].includes(before.status))
        throw err(
          'INVOICE_REQUEST_LOCKED',
          'Permintaan yang sedang diperiksa atau sudah diterbitkan tidak dapat diubah.',
          { type: 'invoice_requests', id: String(id) },
        );
      await this.assertRequestable(
        tx,
        before.poId,
        dto.invoiceType ?? before.invoiceType,
        dto.amount ?? before.amount.toString(),
        id,
      );
      const row = await tx.invoiceRequest.update({
        where: { id },
        data: {
          invoiceType: dto.invoiceType,
          amount: dto.amount,
          billingBasis: dto.billingBasis,
        },
        include,
      });
      await this.activity.record(
        {
          entityType: 'invoice_requests',
          entityId: id,
          action: 'invoice_request.updated',
          before,
          after: row,
        },
        tx,
      );
      return presentRequest(row);
    });
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const row = await tx.invoiceRequest.findFirst({
      where: { id },
      include: {
        po: { select: { status: true, frozen: true } },
        invoicesByInvoiceRequest: {
          where: { status: { not: 'batal' } },
          select: { id: true },
        },
      },
    });
    if (!row) return notFound('Permintaan invoice');
    const ctx: InvoiceRequestCtx = {
      requestId: id,
      billingBasis: row.billingBasis,
      poStatus: row.po.status,
      poFrozen: row.po.frozen,
      hasInvoice: row.invoicesByInvoiceRequest.length > 0,
    };
    return {
      status: row.status as InvoiceRequestStatus,
      ctx,
      record: row as unknown as Record<string, unknown>,
    };
  }

  /** Efek samping transisi: pengembalian wajib beralasan dan memberi tahu pengusul; pengajuan ulang memvalidasi ulang nilai. */
  async onTransition(
    tx: DbTx,
    id: bigint,
    action: string,
    user: AuthUser,
    note?: string,
  ) {
    const row = await tx.invoiceRequest.findFirstOrThrow({ where: { id } });
    if (action === 'issue')
      throw err(
        'USE_INVOICE_ENDPOINT',
        'Terbitkan invoice lewat POST /invoices dengan jatuh tempo.',
        { type: 'invoice_requests', id: String(id) },
      );
    if (action === 'return') {
      if (!note?.trim())
        throw err(
          'RETURN_REASON_REQUIRED',
          'Alasan pengembalian permintaan wajib diisi.',
          { type: 'invoice_requests', id: String(id) },
        );
      await notify(
        tx,
        this.clock,
        { userId: row.requestedBy },
        { type: 'invoice_requests', id },
        `Permintaan invoice dikembalikan Finance: ${note.trim()}`,
      );
    }
    if (action === 'resubmit') {
      await this.assertRequestable(
        tx,
        row.poId,
        row.invoiceType,
        row.amount.toString(),
        id,
      );
      await notify(
        tx,
        this.clock,
        { role: 'FINANCE' },
        { type: 'invoice_requests', id },
        'Permintaan invoice diajukan ulang dan menunggu diperiksa Finance.',
      );
    }
    void user;
  }
}
