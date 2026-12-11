import { defineMachine, GuardResult } from '../../common/state-machine';
import type { ReconciliationsStatus } from '../../common/enums/db-enums';

export type ReconciliationStatus = ReconciliationsStatus;

export type ReconciliationApprovalStatus =
  | 'menunggu_periksa'
  | 'menunggu_setuju'
  | 'disetujui'
  | 'ditolak'
  | 'revisi'
  | 'batal'
  | null;

/** Jenis yang menghasilkan pergerakan uang sehingga butuh bukti transaksi sebelum selesai. */
export const MONEY_TYPES = ['refund', 'rebate', 'biaya_tambahan'] as const;

export interface ReconciliationCtx {
  reconId: bigint;
  reconType: string;
  calculationBasis: string | null;
  qtyInitial: string | null;
  qtyActual: string | null;
  qtyDiff: string | null;
  adjustmentValue: string | null;
  depositId: bigint | null;
  approvalStatus: ReconciliationApprovalStatus;
  settledDate: string | null;
  hasTransaction: boolean;
}

const ref = (c: ReconciliationCtx) => ({
  type: 'reconciliations',
  id: String(c.reconId),
});

/** FR-FN-05: dasar hitung, qty, selisih, dan nilai penyesuaian harus lengkap sebelum diajukan. */
function submitGuard(c: ReconciliationCtx): GuardResult {
  const r = [];
  if (!c.calculationBasis?.trim())
    r.push({
      code: 'RECON_BASIS_REQUIRED',
      message: 'Dasar perhitungan rekonsiliasi belum diisi.',
      ref: ref(c),
    });
  if (!c.adjustmentValue || Number(c.adjustmentValue) <= 0)
    r.push({
      code: 'RECON_ADJUSTMENT_REQUIRED',
      message: 'Nilai penyesuaian belum diisi atau tidak lebih dari 0.',
      ref: ref(c),
    });
  if (c.reconType === 'kurang' || c.reconType === 'lebih') {
    if (c.qtyInitial === null || c.qtyActual === null || c.qtyDiff === null)
      r.push({
        code: 'RECON_QTY_REQUIRED',
        message: 'Qty awal dan qty aktual wajib diisi untuk selisih produksi.',
        ref: ref(c),
      });
    else if (c.reconType === 'kurang' && Number(c.qtyDiff) >= 0)
      r.push({
        code: 'RECON_QTY_NOT_SHORT',
        message: 'Jenis "kurang" butuh qty aktual lebih kecil dari qty awal.',
        ref: ref(c),
      });
    else if (c.reconType === 'lebih' && Number(c.qtyDiff) <= 0)
      r.push({
        code: 'RECON_QTY_NOT_EXCESS',
        message: 'Jenis "lebih" butuh qty aktual lebih besar dari qty awal.',
        ref: ref(c),
      });
  }
  if (c.reconType === 'deposit' && !c.depositId)
    r.push({
      code: 'RECON_DEPOSIT_REQUIRED',
      message: 'Rekonsiliasi jenis Deposit harus menunjuk Deposit.',
      ref: ref(c),
    });
  return r.length ? r : true;
}

const pendingApproval = (c: ReconciliationCtx): GuardResult =>
  c.approvalStatus === 'menunggu_setuju'
    ? true
    : [
        {
          code: 'RECON_APPROVAL_NOT_PENDING',
          message: 'Tidak ada persetujuan Direktur yang sedang menunggu.',
          ref: ref(c),
        },
      ];

/** FR-FN-05: tanpa approval tidak bisa selesai; jenis berdampak uang juga butuh transaksi berbukti. */
function settleGuard(c: ReconciliationCtx): GuardResult {
  const r = [];
  if (c.approvalStatus !== 'disetujui')
    r.push({
      code: 'RECON_NOT_APPROVED',
      message: 'Rekonsiliasi belum disetujui Direktur.',
      ref: ref(c),
    });
  if (!c.settledDate)
    r.push({
      code: 'RECON_SETTLEMENT_NOT_RECORDED',
      message: 'Tanggal penyelesaian belum dicatat.',
      ref: ref(c),
    });
  if (
    (MONEY_TYPES as readonly string[]).includes(c.reconType) &&
    !c.hasTransaction
  )
    r.push({
      code: 'RECON_PROOF_REQUIRED',
      message: 'Transaksi keuangan dengan bukti belum dicatat.',
      ref: ref(c),
    });
  return r.length ? r : true;
}

const update = { action: 'update', subject: 'Reconciliation' };
const approve = { action: 'approve', subject: 'Reconciliation' };

/** State machine rekonsiliasi: draft → menunggu_approval → disetujui → selesai. Penolakan kembali ke draft. */
export const reconciliationMachine = defineMachine<
  ReconciliationStatus,
  ReconciliationCtx
>('reconciliation', {
  draft: {
    submit: {
      to: 'menunggu_approval',
      permission: update,
      guard: submitGuard,
      blockedCode: 'RECON_SUBMIT_BLOCKED',
      blockedMessage: 'Rekonsiliasi belum dapat diajukan.',
    },
  },
  menunggu_approval: {
    approve: {
      to: 'disetujui',
      permission: approve,
      guard: pendingApproval,
      blockedCode: 'RECON_APPROVE_BLOCKED',
      blockedMessage: 'Rekonsiliasi belum dapat disetujui.',
    },
    reject: { to: 'draft', permission: approve, guard: pendingApproval },
  },
  disetujui: {
    settle: {
      to: 'selesai',
      permission: update,
      guard: settleGuard,
      blockedCode: 'RECON_SETTLE_BLOCKED',
      blockedMessage: 'Rekonsiliasi belum dapat diselesaikan.',
    },
  },
});
