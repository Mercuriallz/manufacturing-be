import { ForbiddenException, Injectable } from '@nestjs/common';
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
import { DeadlineEngine } from '../deadlines/deadline-engine.service';
import { day, err, notify } from '../finance/finance.util';
import {
  ListDepositsDto,
  RecordTransferDto,
  SetCommitmentDto,
} from './deposits.dto';
import {
  DepositApprovalStatus,
  DepositCtx,
  DepositStatus,
} from './deposits.state';

const REFUND_RULE = 'DL-04';
const UNSETTLED_REQUESTS = ['diajukan', 'diperiksa', 'dikembalikan'];

const include = {
  masterPo: {
    select: {
      id: true,
      poNo: true,
      status: true,
      clientId: true,
      client: { select: { id: true, legalName: true } },
    },
  },
  invoice: { select: { id: true, invoiceNo: true, status: true } },
  decisionApproval: {
    select: { id: true, status: true, currentStep: true },
  },
  financeTransactionsByDeposit: {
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
} satisfies Prisma.DepositInclude;

type Row = Prisma.DepositGetPayload<{ include: typeof include }>;

/**
 * Deposit PO Induk (FR-FN-04/06/07). Baris dibuat oleh alur invoice Deposit (`ditagih` → `diterima`); modul ini
 * mengurus sisanya: ditahan, siap dikembalikan (BR-12), pemeriksaan Legal + keputusan Direktur (BR-13), dan pengembalian
 * dengan bukti transfer. Deposit tidak pernah dihitung sebagai pembayaran tahap (BR-11).
 */
@Injectable()
export class DepositsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly approvals: ApprovalsService,
    private readonly deadlines: DeadlineEngine,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'Deposit',
    ) as Prisma.DepositWhereInput;
  }

  private present(row: Row, settlement?: unknown) {
    const {
      decisionApproval,
      financeTransactionsByDeposit,
      masterPo,
      ...rest
    } = row;
    const { client, ...po } = masterPo;
    return {
      ...rest,
      masterPo: po,
      client,
      approval: decisionApproval,
      transfers: financeTransactionsByDeposit,
      isRefundOverdue:
        row.status === 'siap_kembali' &&
        !!row.refundDueDate &&
        row.refundDueDate < this.clock.today(),
      ...(settlement ? { settlement } : {}),
    };
  }

  /** PO Induk beserta PO Parsialnya: cakupan "semua tagihan lunas" (BR-12). */
  private async scopePoIds(tx: DbTx, masterPoId: bigint) {
    const kids = await tx.purchaseOrder.findMany({
      where: { parentPoId: masterPoId, deletedAt: null },
      select: { id: true },
    });
    return [masterPoId, ...kids.map((k) => k.id)];
  }

  private async settlement(tx: DbTx, masterPoId: bigint) {
    const poIds = await this.scopePoIds(tx, masterPoId);
    const [unpaid, open] = await Promise.all([
      tx.invoice.count({
        where: {
          poId: { in: poIds },
          deletedAt: null,
          status: { notIn: ['lunas', 'batal'] },
        },
      }),
      tx.invoiceRequest.count({
        where: {
          poId: { in: poIds },
          deletedAt: null,
          status: { in: UNSETTLED_REQUESTS },
        },
      }),
    ]);
    return { poIds, unpaidInvoiceCount: unpaid, openRequestCount: open };
  }

  async list(q: ListDepositsDto, ability: AppAbility) {
    const filters: Prisma.DepositWhereInput[] = [this.where(ability, 'read')];
    if (q.status) filters.push({ status: q.status });
    if (q.masterPoId) filters.push({ masterPoId: BigInt(q.masterPoId) });
    if (q.clientId)
      filters.push({ masterPo: { clientId: BigInt(q.clientId) } });
    if (q.refundOverdue)
      filters.push({
        status: 'siap_kembali',
        refundDueDate: { lt: this.clock.today() },
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.deposit.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.deposit.count({ where }),
    ]);
    return paginated(
      rows.map((r) => this.present(r)),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.deposit.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
      include,
    });
    if (!row) return notFound('Deposit');
    const s = await this.settlement(this.prisma.client, row.masterPoId);
    return this.present(row, {
      commitmentCompleted: !!row.commitmentCompletedDate,
      unpaidInvoiceCount: s.unpaidInvoiceCount,
      openRequestCount: s.openRequestCount,
    });
  }

  private async lock(tx: DbTx, id: bigint) {
    await tx.$queryRaw`SELECT id FROM deposits WHERE id = ${id} FOR UPDATE`;
  }

  /** Mgr Ops mencatat tanggal komitmen selesai (data produksi). Tanggal peristiwa, bukan waktu input (BR-05). */
  async setCommitment(
    id: bigint,
    dto: SetCommitmentDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    if (!user.roles.includes('OPS'))
      throw new ForbiddenException(
        'Hanya Manager Operasional yang mencatat penyelesaian komitmen.',
      );
    return this.prisma.client.$transaction(async (tx) => {
      await this.lock(tx, id);
      const before = await tx.deposit.findFirst({
        where: { AND: [{ id }, this.where(ability, 'read')] },
      });
      if (!before) return notFound('Deposit');
      const ref = { type: 'deposits', id: String(id) };
      if (before.status !== 'ditahan')
        throw err(
          'DEPOSIT_NOT_HELD',
          'Penyelesaian komitmen hanya dicatat saat Deposit berstatus ditahan.',
          ref,
        );
      const date = day(dto.completedDate);
      if (date > this.clock.today())
        throw err(
          'COMMITMENT_DATE_IN_FUTURE',
          'Tanggal penyelesaian komitmen tidak boleh di masa depan.',
          ref,
        );
      if (before.receivedDate && date < before.receivedDate)
        throw err(
          'COMMITMENT_DATE_BEFORE_DEPOSIT',
          'Tanggal penyelesaian komitmen tidak boleh sebelum Deposit diterima.',
          ref,
        );
      const row = await tx.deposit.update({
        where: { id },
        data: { commitmentCompletedDate: date },
        include,
      });
      await this.activity.record(
        {
          entityType: 'deposits',
          entityId: id,
          action: 'deposit.commitment_completed',
          before: { commitmentCompletedDate: before.commitmentCompletedDate },
          after: { commitmentCompletedDate: date },
        },
        tx,
      );
      return this.present(row);
    });
  }

  /** Finance mencatat transfer pengembalian dengan bukti. Hanya setelah Direktur menyetujui; nilainya sebesar Deposit. */
  async recordTransfer(
    id: bigint,
    dto: RecordTransferDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.lock(tx, id);
      const dep = await tx.deposit.findFirst({
        where: { AND: [{ id }, this.where(ability, 'update')] },
        include: { decisionApproval: { select: { status: true } } },
      });
      if (!dep) return notFound('Deposit');
      const ref = { type: 'deposits', id: String(id) };
      if (dep.status !== 'siap_kembali')
        throw err(
          'DEPOSIT_NOT_READY',
          'Transfer pengembalian hanya dicatat saat Deposit berstatus siap dikembalikan.',
          ref,
        );
      if (dep.decisionApproval?.status !== 'disetujui')
        throw err(
          'REFUND_NOT_APPROVED',
          'Pengembalian Deposit belum disetujui Direktur.',
          ref,
        );
      const exists = await tx.financeTransaction.count({
        where: {
          depositId: id,
          txnType: 'pengembalian_deposit',
          deletedAt: null,
        },
      });
      if (exists)
        throw err(
          'REFUND_ALREADY_RECORDED',
          'Transfer pengembalian untuk Deposit ini sudah dicatat.',
          ref,
        );
      const txnDate = day(dto.txnDate);
      if (txnDate > this.clock.today())
        throw err(
          'TRANSFER_DATE_IN_FUTURE',
          'Tanggal transfer tidak boleh di masa depan.',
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
          'Dokumen bukti transfer tidak ditemukan.',
          { type: 'documents', id: dto.proofDocId },
        );
      const row = await tx.financeTransaction.create({
        data: {
          txnType: 'pengembalian_deposit',
          depositId: id,
          amount: dep.amount,
          txnDate,
          proofDocId,
        },
      });
      await this.activity.record(
        {
          entityType: 'deposits',
          entityId: id,
          action: 'deposit.refund_transfer_recorded',
          after: {
            transactionId: row.id,
            amount: row.amount,
            txnDate,
            by: user.id,
          },
        },
        tx,
      );
      return row;
    });
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.deposit.findFirst({
      where: { id },
      select: { id: true },
    });
    if (!found) return notFound('Deposit');
    await this.lock(tx, id);
    const dep = await tx.deposit.findFirstOrThrow({
      where: { id },
      include: {
        masterPo: { select: { status: true } },
        decisionApproval: { select: { status: true } },
      },
    });
    const s = await this.settlement(tx, dep.masterPoId);
    const [running, transfers] = await Promise.all([
      tx.purchaseOrder.count({
        where: {
          parentPoId: dep.masterPoId,
          deletedAt: null,
          status: { in: ['aktif', 'selesai'] },
        },
      }),
      tx.financeTransaction.count({
        where: {
          depositId: id,
          txnType: 'pengembalian_deposit',
          proofDocId: { not: null },
          deletedAt: null,
        },
      }),
    ]);
    const ctx: DepositCtx = {
      depositId: id,
      amount: dep.amount.toString(),
      masterPoStatus: dep.masterPo.status,
      runningStageCount: running,
      commitmentCompletedDate: dep.commitmentCompletedDate
        ? dep.commitmentCompletedDate.toISOString().slice(0, 10)
        : null,
      unpaidInvoiceCount: s.unpaidInvoiceCount,
      openRequestCount: s.openRequestCount,
      approvalStatus: (dep.decisionApproval?.status ??
        null) as DepositApprovalStatus,
      hasTransfer: transfers > 0,
    };
    return {
      status: dep.status as DepositStatus,
      ctx,
      record: dep as unknown as Record<string, unknown>,
    };
  }

  private needNote(note: string | undefined, what: string, id: bigint) {
    if (!note?.trim())
      throw err('NOTE_REQUIRED', `Catatan wajib diisi untuk ${what}.`, {
        type: 'deposits',
        id: String(id),
      });
    return note.trim();
  }

  /** Tanggal peristiwa DL-04: yang lebih akhir antara komitmen selesai dan pembayaran terverifikasi terakhir (BE spec §7). */
  private async refundEventDate(
    tx: DbTx,
    dep: { masterPoId: bigint; commitmentCompletedDate: Date | null },
  ) {
    const poIds = await this.scopePoIds(tx, dep.masterPoId);
    const last = await tx.payment.aggregate({
      _max: { paymentDate: true },
      where: {
        status: 'terverifikasi',
        invoice: { poId: { in: poIds } },
      },
    });
    const dates = [dep.commitmentCompletedDate, last._max.paymentDate].filter(
      (d): d is Date => !!d,
    );
    return dates.length
      ? new Date(Math.max(...dates.map((d) => d.getTime())))
      : null;
  }

  private async openRefundDeadline(
    tx: DbTx,
    id: bigint,
    eventDate: Date | null,
  ) {
    const dl = await this.deadlines.open(tx, {
      ruleCode: REFUND_RULE,
      entityType: 'deposits',
      entityId: id,
      eventDate,
    });
    return dl?.dueDate ?? null;
  }

  private async cancelRefundDeadline(tx: DbTx, id: bigint, reason: string) {
    const rows = await tx.deadline.findMany({
      where: {
        entityType: 'deposits',
        entityId: id,
        status: { in: ['berjalan', 'terlewat'] },
        rule: { code: REFUND_RULE },
      },
      select: { id: true },
    });
    for (const r of rows) await this.deadlines.cancel(tx, r.id, reason);
  }

  /** Efek samping transisi di transaksi yang sama; satu-satunya tempat kolom status Deposit berubah. */
  async persistTransition(
    id: bigint,
    to: DepositStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const { action, note, user } = input;
    const dep = await tx.deposit.findFirstOrThrow({ where: { id } });
    const key = { entityType: 'deposits', entityId: id };
    const data: Prisma.DepositUncheckedUpdateInput = { status: to };
    const ref = { type: 'deposits', id: String(id) };

    switch (action) {
      case 'mark_ready': {
        const eventDate = await this.refundEventDate(tx, dep);
        data.refundDueDate = await this.openRefundDeadline(tx, id, eventDate);
        const req = await this.approvals.submit(tx, {
          transactionType: 'deposit_refund',
          ...key,
          proposerId: user.id,
          amount: dep.amount,
        });
        data.decisionApprovalId = req.id;
        await notify(
          tx,
          this.clock,
          { role: 'DIR' },
          { type: 'deposits', id },
          'Deposit siap dikembalikan dan menunggu persetujuan Direktur.',
        );
        break;
      }
      case 'start_review': {
        const req = await this.approvals.submit(tx, {
          transactionType: 'deposit_decision',
          ...key,
          proposerId: user.id,
          amount: dep.amount,
        });
        data.decisionApprovalId = req.id;
        await notify(
          tx,
          this.clock,
          { role: 'LEGAL' },
          { type: 'deposits', id },
          'Deposit PO yang dibatalkan menunggu pemeriksaan Legal.',
        );
        break;
      }
      case 'legal_check': {
        const n = this.needNote(note, 'hasil pemeriksaan Legal', id);
        await this.approvals.decide(tx, {
          ...key,
          decision: 'setuju',
          notes: n,
          user,
        });
        await notify(
          tx,
          this.clock,
          { role: 'DIR' },
          { type: 'deposits', id },
          'Pemeriksaan Legal atas Deposit selesai; menunggu keputusan Direktur.',
        );
        break;
      }
      case 'reject_check':
      case 'reject_decision':
      case 'reject_refund': {
        const n = this.needNote(note, 'penolakan', id);
        await this.approvals.decide(tx, {
          ...key,
          decision: 'tolak',
          notes: n,
          user,
        });
        if (action === 'reject_refund') {
          data.refundDueDate = null;
          await this.cancelRefundDeadline(tx, id, `Pengembalian ditolak: ${n}`);
        }
        break;
      }
      case 'approve_refund':
      case 'decide_forfeit':
      case 'decide_other':
      case 'decide_refund': {
        // keputusan yang menentukan nasib Deposit wajib beralasan (BR-13)
        const n =
          action === 'approve_refund'
            ? note?.trim()
            : this.needNote(note, 'keputusan Deposit', id);
        const { outcome } = await this.approvals.decide(tx, {
          ...key,
          decision: 'setuju',
          notes: n,
          user,
        });
        if (outcome !== 'approved')
          throw err(
            'APPROVAL_STEP_PENDING',
            'Persetujuan Deposit belum final.',
            ref,
          );
        if (action === 'decide_refund')
          data.refundDueDate = await this.openRefundDeadline(
            tx,
            id,
            this.clock.today(),
          );
        await notify(
          tx,
          this.clock,
          { role: 'FINANCE' },
          { type: 'deposits', id },
          action === 'decide_forfeit'
            ? 'Direktur memutuskan Deposit menjadi hak perusahaan.'
            : action === 'decide_other'
              ? 'Direktur memutuskan Deposit diselesaikan dengan cara lain.'
              : 'Pengembalian Deposit disetujui Direktur; catat transfer dan bukti.',
        );
        break;
      }
      case 'refund':
        await this.deadlines.fulfilByEntity(tx, REFUND_RULE, 'deposits', id);
        break;
      default:
        break;
    }
    return tx.deposit.update({ where: { id }, data });
  }
}
