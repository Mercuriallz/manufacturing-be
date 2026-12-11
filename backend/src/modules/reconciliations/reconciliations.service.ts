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
import { ApprovalsService } from '../approvals/approvals.service';
import { day, err, notify } from '../finance/finance.util';
import {
  CreateReconciliationDto,
  ListReconciliationsDto,
  SettleReconciliationDto,
  UpdateReconciliationDto,
} from './reconciliations.dto';
import {
  MONEY_TYPES,
  ReconciliationApprovalStatus,
  ReconciliationCtx,
  ReconciliationStatus,
} from './reconciliations.state';

const include = {
  po: {
    select: {
      id: true,
      poNo: true,
      status: true,
      parentPoId: true,
      clientId: true,
      client: { select: { id: true, legalName: true } },
    },
  },
  deposit: { select: { id: true, status: true, amount: true } },
  approvalRequest: { select: { id: true, status: true, currentStep: true } },
  financeTransactionsByReconciliation: {
    where: { deletedAt: null },
    select: {
      id: true,
      txnType: true,
      amount: true,
      txnDate: true,
      proofDocId: true,
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.ReconciliationInclude;

type Row = Prisma.ReconciliationGetPayload<{ include: typeof include }>;

const dec = (v: string | null | undefined) =>
  v === null || v === undefined ? null : new Prisma.Decimal(v);

/**
 * Rekonsiliasi operasional (FR-FN-05): selisih qty produksi, biaya tambahan, refund, rebate, dan penyelesaian Deposit.
 * Selisih qty dihitung sistem (aktual − awal). Status hanya lewat transisi; "selesai" butuh persetujuan Direktur dan,
 * untuk jenis berdampak uang, transaksi keuangan dengan bukti.
 */
@Injectable()
export class ReconciliationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly approvals: ApprovalsService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'Reconciliation',
    ) as Prisma.ReconciliationWhereInput;
  }

  private present(row: Row) {
    const {
      approvalRequest,
      financeTransactionsByReconciliation,
      po,
      ...rest
    } = row;
    const { client, ...poRest } = po;
    return {
      ...rest,
      po: poRest,
      client,
      approval: approvalRequest,
      transactions: financeTransactionsByReconciliation,
    };
  }

  async list(q: ListReconciliationsDto, ability: AppAbility) {
    const filters: Prisma.ReconciliationWhereInput[] = [
      this.where(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.status) filters.push({ status: q.status });
    if (q.reconType) filters.push({ reconType: q.reconType });
    if (q.poId) filters.push({ poId: BigInt(q.poId) });
    if (q.depositId) filters.push({ depositId: BigInt(q.depositId) });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.reconciliation.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.reconciliation.count({ where }),
    ]);
    return paginated(
      rows.map((r) => this.present(r)),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.reconciliation.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.where(ability, 'read')],
      },
      include,
    });
    if (!row) return notFound('Rekonsiliasi');
    return this.present(row);
  }

  private async lock(tx: DbTx, id: bigint) {
    await tx.$queryRaw`SELECT id FROM reconciliations WHERE id = ${id} FOR UPDATE`;
  }

  /** PO harus terlihat oleh pengguna; Deposit harus milik PO Induk dari PO itu; Batch harus berasal dari PO itu. */
  private async validateLinks(
    tx: DbTx,
    ability: AppAbility,
    poId: bigint,
    depositId: bigint | null,
    batchId: bigint | null,
  ) {
    const po = await tx.purchaseOrder.findFirst({
      where: {
        AND: [
          { id: poId, deletedAt: null },
          accessibleWhere(
            ability,
            'read',
            'PurchaseOrder',
          ) as Prisma.PurchaseOrderWhereInput,
        ],
      },
      select: { id: true, parentPoId: true },
    });
    if (!po) return notFound('Purchase Order');
    if (depositId) {
      const dep = await tx.deposit.findFirst({
        where: { id: depositId, deletedAt: null },
        select: { masterPoId: true },
      });
      if (!dep || dep.masterPoId !== (po.parentPoId ?? po.id))
        throw err(
          'RECON_DEPOSIT_MISMATCH',
          'Deposit tidak termasuk PO Induk dari PO ini.',
          { type: 'deposits', id: String(depositId) },
        );
    }
    if (batchId) {
      const batch = await tx.productionBatch.findFirst({
        where: { id: batchId, deletedAt: null },
        select: {
          productionRecord: { select: { poItem: { select: { poId: true } } } },
        },
      });
      if (!batch || batch.productionRecord.poItem.poId !== poId)
        throw err('RECON_BATCH_MISMATCH', 'Batch tidak berasal dari PO ini.', {
          type: 'production_batches',
          id: String(batchId),
        });
    }
  }

  private diff(initial: Prisma.Decimal | null, actual: Prisma.Decimal | null) {
    return initial && actual ? actual.minus(initial) : null;
  }

  async create(
    dto: CreateReconciliationDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      const poId = BigInt(dto.poId);
      const depositId = dto.depositId ? BigInt(dto.depositId) : null;
      const batchId = dto.batchId ? BigInt(dto.batchId) : null;
      await this.validateLinks(tx, ability, poId, depositId, batchId);
      const qtyInitial = dec(dto.qtyInitial);
      const qtyActual = dec(dto.qtyActual);
      const row = await tx.reconciliation.create({
        data: {
          poId,
          batchId,
          depositId,
          reconType: dto.reconType,
          calculationBasis: dto.calculationBasis ?? null,
          qtyInitial,
          qtyActual,
          qtyDiff: this.diff(qtyInitial, qtyActual),
          adjustmentValue: dec(dto.adjustmentValue),
          status: 'draft',
        },
        include,
      });
      await this.activity.record(
        {
          entityType: 'reconciliations',
          entityId: row.id,
          action: 'reconciliation.created',
          after: { poId, reconType: dto.reconType, by: user.id },
        },
        tx,
      );
      return this.present(row);
    });
  }

  /** Hanya saat draft: setelah diajukan, angka yang disetujui tidak boleh berubah diam-diam. */
  async update(
    id: bigint,
    dto: UpdateReconciliationDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.lock(tx, id);
      const before = await tx.reconciliation.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!before) return notFound('Rekonsiliasi');
      if (before.status !== 'draft')
        throw err(
          'RECON_NOT_EDITABLE',
          'Rekonsiliasi hanya dapat diubah saat berstatus draft.',
          { type: 'reconciliations', id: String(id) },
        );
      const depositId =
        dto.depositId === undefined
          ? before.depositId
          : dto.depositId
            ? BigInt(dto.depositId)
            : null;
      const batchId =
        dto.batchId === undefined
          ? before.batchId
          : dto.batchId
            ? BigInt(dto.batchId)
            : null;
      await this.validateLinks(tx, ability, before.poId, depositId, batchId);
      const qtyInitial =
        dto.qtyInitial === undefined ? before.qtyInitial : dec(dto.qtyInitial);
      const qtyActual =
        dto.qtyActual === undefined ? before.qtyActual : dec(dto.qtyActual);
      const row = await tx.reconciliation.update({
        where: { id },
        data: {
          reconType: dto.reconType,
          calculationBasis: dto.calculationBasis,
          depositId,
          batchId,
          qtyInitial,
          qtyActual,
          qtyDiff: this.diff(qtyInitial, qtyActual),
          adjustmentValue:
            dto.adjustmentValue === undefined
              ? undefined
              : dec(dto.adjustmentValue),
        },
        include,
      });
      await this.activity.record(
        {
          entityType: 'reconciliations',
          entityId: id,
          action: 'reconciliation.updated',
          before: {
            reconType: before.reconType,
            qtyInitial: before.qtyInitial,
            qtyActual: before.qtyActual,
            adjustmentValue: before.adjustmentValue,
          },
          after: { by: user.id, ...dto },
        },
        tx,
      );
      return this.present(row);
    });
  }

  /**
   * Mencatat penyelesaian setelah Direktur menyetujui: tanggal selesai, dan untuk refund/rebate/biaya tambahan sebuah
   * `finance_transactions` bernilai sebesar nilai penyesuaian dengan bukti. Status "selesai" tetap lewat transisi `settle`.
   */
  async settlement(
    id: bigint,
    dto: SettleReconciliationDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.lock(tx, id);
      const rec = await tx.reconciliation.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
        include: { approvalRequest: { select: { status: true } } },
      });
      if (!rec) return notFound('Rekonsiliasi');
      const ref = { type: 'reconciliations', id: String(id) };
      if (
        rec.status !== 'disetujui' ||
        rec.approvalRequest?.status !== 'disetujui'
      )
        throw err(
          'RECON_NOT_APPROVED',
          'Penyelesaian hanya dicatat setelah rekonsiliasi disetujui Direktur.',
          ref,
        );
      if (rec.settledDate)
        throw err(
          'RECON_ALREADY_SETTLED',
          'Penyelesaian rekonsiliasi ini sudah dicatat.',
          ref,
        );
      const settledDate = day(dto.settledDate);
      if (settledDate > this.clock.today())
        throw err(
          'SETTLED_DATE_IN_FUTURE',
          'Tanggal penyelesaian tidak boleh di masa depan.',
          ref,
        );
      const isMoney = (MONEY_TYPES as readonly string[]).includes(
        rec.reconType,
      );
      if (isMoney) {
        if (!dto.proofDocId)
          throw err(
            'RECON_PROOF_REQUIRED',
            'Bukti transaksi wajib dilampirkan.',
            ref,
          );
        const proofDocId = BigInt(dto.proofDocId);
        const doc = await tx.document.findFirst({
          where: { id: proofDocId },
          select: { id: true },
        });
        if (!doc)
          throw err(
            'INVALID_PROOF_DOCUMENT',
            'Dokumen bukti tidak ditemukan.',
            {
              type: 'documents',
              id: dto.proofDocId,
            },
          );
        await tx.financeTransaction.create({
          data: {
            txnType: rec.reconType,
            reconciliationId: id,
            depositId: rec.depositId,
            amount: rec.adjustmentValue ?? new Prisma.Decimal(0),
            txnDate: settledDate,
            proofDocId,
          },
        });
      }
      const row = await tx.reconciliation.update({
        where: { id },
        data: { settledDate },
        include,
      });
      await this.activity.record(
        {
          entityType: 'reconciliations',
          entityId: id,
          action: 'reconciliation.settlement_recorded',
          after: { settledDate, by: user.id, money: isMoney },
        },
        tx,
      );
      return this.present(row);
    });
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.reconciliation.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!found) return notFound('Rekonsiliasi');
    await this.lock(tx, id);
    const rec = await tx.reconciliation.findFirstOrThrow({
      where: { id },
      include: { approvalRequest: { select: { status: true } } },
    });
    const txns = await tx.financeTransaction.count({
      where: {
        reconciliationId: id,
        proofDocId: { not: null },
        deletedAt: null,
      },
    });
    const ctx: ReconciliationCtx = {
      reconId: id,
      reconType: rec.reconType,
      calculationBasis: rec.calculationBasis,
      qtyInitial: rec.qtyInitial?.toString() ?? null,
      qtyActual: rec.qtyActual?.toString() ?? null,
      qtyDiff: rec.qtyDiff?.toString() ?? null,
      adjustmentValue: rec.adjustmentValue?.toString() ?? null,
      depositId: rec.depositId,
      approvalStatus: (rec.approvalRequest?.status ??
        null) as ReconciliationApprovalStatus,
      settledDate: rec.settledDate
        ? rec.settledDate.toISOString().slice(0, 10)
        : null,
      hasTransaction: txns > 0,
    };
    return {
      status: rec.status as ReconciliationStatus,
      ctx,
      record: rec as unknown as Record<string, unknown>,
    };
  }

  /** Efek samping transisi di transaksi yang sama; satu-satunya tempat kolom status berubah. */
  async persistTransition(
    id: bigint,
    to: ReconciliationStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const { action, note, user } = input;
    const rec = await tx.reconciliation.findFirstOrThrow({ where: { id } });
    const key = { entityType: 'reconciliations', entityId: id };
    const data: Prisma.ReconciliationUncheckedUpdateInput = { status: to };

    switch (action) {
      case 'submit': {
        const req = await this.approvals.submit(tx, {
          transactionType: 'reconciliation',
          ...key,
          proposerId: user.id,
          amount: rec.adjustmentValue,
        });
        data.approvalRequestId = req.id;
        await notify(
          tx,
          this.clock,
          { role: 'DIR' },
          { type: 'reconciliations', id },
          'Rekonsiliasi menunggu persetujuan Direktur.',
        );
        break;
      }
      case 'approve': {
        const { outcome } = await this.approvals.decide(tx, {
          ...key,
          decision: 'setuju',
          notes: note?.trim(),
          user,
        });
        if (outcome !== 'approved')
          throw err(
            'APPROVAL_STEP_PENDING',
            'Persetujuan rekonsiliasi belum final.',
            { type: 'reconciliations', id: String(id) },
          );
        await notify(
          tx,
          this.clock,
          { role: 'FINANCE' },
          { type: 'reconciliations', id },
          'Rekonsiliasi disetujui Direktur; catat penyelesaian dan bukti.',
        );
        break;
      }
      case 'reject': {
        const n = note?.trim();
        if (!n)
          throw err('NOTE_REQUIRED', 'Catatan wajib diisi untuk penolakan.', {
            type: 'reconciliations',
            id: String(id),
          });
        await this.approvals.decide(tx, {
          ...key,
          decision: 'tolak',
          notes: n,
          user,
        });
        break;
      }
      default:
        break;
    }
    return tx.reconciliation.update({ where: { id }, data });
  }
}
