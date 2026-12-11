import { Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import {
  CreatePaymentDto,
  ListPaymentsDto,
  UpdatePaymentDto,
} from './finance.dto';
import {
  InvoiceStatus,
  PAYABLE_INVOICE_STATUSES,
  PaymentCtx,
  PaymentStatus,
  invoiceStatusAfterPayments,
} from './finance.state';
import { day, err, notify } from './finance.util';

const include = {
  invoice: {
    select: {
      id: true,
      invoiceNo: true,
      invoiceType: true,
      amount: true,
      outstanding: true,
      status: true,
    },
  },
} satisfies Prisma.PaymentInclude;

/** Pembayaran dari klien dan verifikasinya oleh Finance (FR-FN-03). Pembayaran terverifikasi menghitung ulang invoice. */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'Payment',
    ) as Prisma.PaymentWhereInput;
  }

  private async assertProof(tx: DbTx, docId: bigint) {
    const doc = await tx.document.findFirst({
      where: { id: docId },
      select: { id: true },
    });
    if (!doc)
      throw err(
        'INVALID_PROOF_DOCUMENT',
        'Dokumen bukti pembayaran tidak ditemukan.',
        { type: 'documents', id: String(docId) },
      );
  }

  async create(dto: CreatePaymentDto, user: AuthUser) {
    const invoiceId = BigInt(dto.invoiceId);
    return this.prisma.client.$transaction(async (tx) => {
      // kunci invoice: input pembayaran bersamaan dihitung terhadap sisa tagihan yang sama
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
      const invoice = await tx.invoice.findFirst({ where: { id: invoiceId } });
      if (!invoice) return notFound('Invoice');
      const ref = { type: 'invoices', id: String(invoiceId) };
      if (!PAYABLE_INVOICE_STATUSES.includes(invoice.status as InvoiceStatus))
        throw err(
          'INVOICE_NOT_PAYABLE',
          `Invoice berstatus "${invoice.status}" dan tidak dapat menerima pembayaran.`,
          ref,
        );
      const pending = await tx.payment.aggregate({
        _sum: { amount: true },
        where: { invoiceId, status: 'menunggu_verifikasi' },
      });
      const open = invoice.outstanding.minus(pending._sum.amount ?? 0);
      if (new Prisma.Decimal(dto.amount).gt(open))
        throw err(
          'PAYMENT_EXCEEDS_OUTSTANDING',
          `Nilai pembayaran melebihi sisa tagihan yang belum tercakup pembayaran lain (${open.toFixed(2)}).`,
          ref,
        );
      const proofDocId = dto.proofDocId ? BigInt(dto.proofDocId) : null;
      if (proofDocId) await this.assertProof(tx, proofDocId);
      const row = await tx.payment.create({
        data: {
          invoiceId,
          amount: dto.amount,
          paymentDate: day(dto.paymentDate),
          proofDocId,
          inputBy: user.id,
        },
        include,
      });
      await this.activity.record(
        {
          entityType: 'payments',
          entityId: row.id,
          action: 'payment.created',
          after: row,
        },
        tx,
      );
      return row;
    });
  }

  /** Bukti boleh dilengkapi selama pembayaran belum diputuskan. */
  async attachProof(id: bigint, dto: UpdatePaymentDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const before = await tx.payment.findFirst({
        where: { AND: [{ id }, this.where(ability, 'read')] },
      });
      if (!before) return notFound('Pembayaran');
      if (before.status !== 'menunggu_verifikasi')
        throw err(
          'PAYMENT_DECIDED',
          'Pembayaran yang sudah diverifikasi atau ditolak tidak dapat diubah.',
          { type: 'payments', id: String(id) },
        );
      await this.assertProof(tx, BigInt(dto.proofDocId));
      const row = await tx.payment.update({
        where: { id },
        data: { proofDocId: BigInt(dto.proofDocId) },
        include,
      });
      await this.activity.record(
        {
          entityType: 'payments',
          entityId: id,
          action: 'payment.proof_attached',
          before,
          after: row,
        },
        tx,
      );
      return row;
    });
  }

  async list(q: ListPaymentsDto, ability: AppAbility) {
    const filters: Prisma.PaymentWhereInput[] = [this.where(ability, 'read')];
    if (q.invoiceId) filters.push({ invoiceId: BigInt(q.invoiceId) });
    if (q.status) filters.push({ status: q.status });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.payment.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.payment.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.payment.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
      include,
    });
    return row ?? notFound('Pembayaran');
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.payment.findFirst({
      where: { id },
      select: { invoiceId: true },
    });
    if (!found) return notFound('Pembayaran');
    // kunci invoice sebelum menghitung sisa: dua verifikasi bersamaan tidak boleh melewati batas tagihan
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${found.invoiceId} FOR UPDATE`;
    const row = await tx.payment.findFirstOrThrow({
      where: { id },
      include: { invoice: true },
    });
    const paid = await tx.payment.aggregate({
      _sum: { amount: true },
      where: { invoiceId: row.invoiceId, status: 'terverifikasi' },
    });
    const ctx: PaymentCtx = {
      paymentId: id,
      amount: row.amount.toString(),
      proofDocId: row.proofDocId,
      invoiceStatus: row.invoice.status as InvoiceStatus,
      invoiceAmount: row.invoice.amount.toString(),
      invoicePaid: (paid._sum.amount ?? new Prisma.Decimal(0)).toString(),
    };
    return {
      status: row.status as PaymentStatus,
      ctx,
      record: row as unknown as Record<string, unknown>,
    };
  }

  /**
   * Menulis hasil keputusan. Verifikasi mencatat pemeriksa dan menghitung ulang invoice dari pembayaran terverifikasi
   * (BR-19): paid_amount, outstanding, dan status. Deposit yang lunas menjadi `diterima`, tanpa menyentuh pembayaran tahap (BR-11).
   */
  async onDecision(
    tx: DbTx,
    id: bigint,
    to: PaymentStatus,
    user: AuthUser,
    note?: string,
  ) {
    const payment = await tx.payment.findFirstOrThrow({ where: { id } });
    if (to === 'ditolak') {
      if (!note?.trim())
        throw err(
          'REJECT_REASON_REQUIRED',
          'Alasan penolakan pembayaran wajib diisi.',
          { type: 'payments', id: String(id) },
        );
      if (payment.inputBy)
        await notify(
          tx,
          this.clock,
          { userId: payment.inputBy },
          { type: 'payments', id },
          `Pembayaran ditolak Finance: ${note.trim()}`,
        );
      return tx.payment.update({
        where: { id },
        data: { status: to, verifiedBy: user.id, verifiedAt: this.clock.now() },
      });
    }
    const updated = await tx.payment.update({
      where: { id },
      data: {
        status: 'terverifikasi',
        verifiedBy: user.id,
        verifiedAt: this.clock.now(),
      },
    });
    const invoice = await tx.invoice.findFirstOrThrow({
      where: { id: payment.invoiceId },
    });
    const paid = (
      await tx.payment.aggregate({
        _sum: { amount: true },
        where: { invoiceId: invoice.id, status: 'terverifikasi' },
      })
    )._sum.amount!;
    const status = invoiceStatusAfterPayments(
      invoice.status as InvoiceStatus,
      invoice.amount,
      paid,
    );
    const after = await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        paidAmount: paid,
        outstanding: invoice.amount.minus(paid),
        status,
      },
    });
    await this.activity.record(
      {
        entityType: 'invoices',
        entityId: invoice.id,
        action: 'invoice.payment_verified',
        before: {
          status: invoice.status,
          paidAmount: invoice.paidAmount,
          outstanding: invoice.outstanding,
        },
        after: {
          status: after.status,
          paidAmount: after.paidAmount,
          outstanding: after.outstanding,
          paymentId: id,
        },
      },
      tx,
    );
    if (invoice.invoiceType === 'deposit' && status === 'lunas')
      await tx.deposit.updateMany({
        where: { invoiceId: invoice.id, status: 'ditagih' },
        data: { status: 'diterima', receivedDate: payment.paymentDate },
      });
    return updated;
  }
}
