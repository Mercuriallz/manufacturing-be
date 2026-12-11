import { defineMachine, GuardResult } from '../../common/state-machine';
import type { DepositsStatus } from '../../common/enums/db-enums';

export type DepositStatus = DepositsStatus;

/** Status approval_requests yang dibaca guard. `null` = belum ada permintaan. */
export type DepositApprovalStatus =
  | 'menunggu_periksa'
  | 'menunggu_setuju'
  | 'disetujui'
  | 'ditolak'
  | 'revisi'
  | 'batal'
  | null;

export interface DepositCtx {
  depositId: bigint;
  amount: string;
  masterPoStatus: string;
  /** PO Parsial dari Induk ini yang sudah berjalan (aktif atau selesai): tanda produksi tahap berjalan. */
  runningStageCount: number;
  commitmentCompletedDate: string | null;
  /** Invoice PO Induk + PO Parsialnya yang belum lunas atau batal. */
  unpaidInvoiceCount: number;
  /** Permintaan invoice PO Induk + PO Parsialnya yang belum terbit. */
  openRequestCount: number;
  approvalStatus: DepositApprovalStatus;
  /** Ada bukti transfer pengembalian Deposit. */
  hasTransfer: boolean;
}

const ref = (c: DepositCtx) => ({ type: 'deposits', id: String(c.depositId) });

/** Produksi tahap berjalan: Induk masih aktif dan sudah ada minimal satu PO Parsial yang berjalan. */
function holdGuard(c: DepositCtx): GuardResult {
  const r = [];
  if (c.masterPoStatus !== 'aktif')
    r.push({
      code: 'DEPOSIT_PO_NOT_ACTIVE',
      message: `PO Induk berstatus "${c.masterPoStatus}"; Deposit hanya ditahan saat PO Induk aktif.`,
      ref: ref(c),
    });
  if (c.runningStageCount < 1)
    r.push({
      code: 'DEPOSIT_NO_RUNNING_STAGE',
      message:
        'Belum ada PO Parsial yang berjalan, jadi produksi tahap belum dimulai.',
      ref: ref(c),
    });
  return r.length ? r : true;
}

/** BR-12 / FR-FN-06: siap dikembalikan hanya bila komitmen selesai dan semua tagihan lunas. */
function readyGuard(c: DepositCtx): GuardResult {
  const r = [];
  if (!c.commitmentCompletedDate)
    r.push({
      code: 'COMMITMENT_NOT_COMPLETED',
      message: 'Penyelesaian komitmen belum dicatat oleh Manager Operasional.',
      ref: ref(c),
    });
  if (c.unpaidInvoiceCount > 0)
    r.push({
      code: 'INVOICES_NOT_PAID',
      message: `Masih ada ${c.unpaidInvoiceCount} invoice yang belum lunas.`,
      ref: ref(c),
    });
  if (c.openRequestCount > 0)
    r.push({
      code: 'INVOICE_REQUESTS_OPEN',
      message: `Masih ada ${c.openRequestCount} permintaan invoice yang belum terbit.`,
      ref: ref(c),
    });
  return r.length ? r : true;
}

/** BRD §34: pemeriksaan hanya untuk PO Induk yang dibatalkan atau tidak dilanjutkan. */
function reviewGuard(c: DepositCtx): GuardResult {
  if (c.masterPoStatus === 'dalam_pembatalan' || c.masterPoStatus === 'batal')
    return true;
  return [
    {
      code: 'DEPOSIT_PO_NOT_CANCELLED',
      message:
        'Pemeriksaan hanya dapat dimulai setelah PO Induk diajukan atau dinyatakan batal.',
      ref: ref(c),
    },
  ];
}

const awaiting =
  (status: DepositApprovalStatus, code: string, message: string) =>
  (c: DepositCtx): GuardResult =>
    c.approvalStatus === status ? true : [{ code, message, ref: ref(c) }];

const needsLegalCheck = awaiting(
  'menunggu_periksa',
  'LEGAL_CHECK_NOT_PENDING',
  'Tidak ada pemeriksaan Legal yang sedang menunggu.',
);
const needsDirector = awaiting(
  'menunggu_setuju',
  'DIRECTOR_DECISION_NOT_READY',
  'Keputusan Direktur baru dapat diambil setelah pemeriksaan Legal selesai.',
);

/** FR-FN-06: pengembalian butuh persetujuan Direktur dan bukti transfer. */
function refundGuard(c: DepositCtx): GuardResult {
  const r = [];
  if (c.approvalStatus !== 'disetujui')
    r.push({
      code: 'REFUND_NOT_APPROVED',
      message: 'Pengembalian Deposit belum disetujui Direktur.',
      ref: ref(c),
    });
  if (!c.hasTransfer)
    r.push({
      code: 'REFUND_PROOF_REQUIRED',
      message: 'Bukti transfer pengembalian belum dicatat.',
      ref: ref(c),
    });
  return r.length ? r : true;
}

const update = { action: 'update', subject: 'Deposit' };
const verify = { action: 'verify', subject: 'Deposit' };
const approve = { action: 'approve', subject: 'Deposit' };

/**
 * State machine Deposit (BR-11/12/13). Tidak ada transisi `ditahan → hak_perusahaan`: jalur itu selalu lewat
 * `dalam_pemeriksaan` (pemeriksaan Legal lalu keputusan Direktur). `diterima` dibuat sistem dari pembayaran invoice Deposit.
 */
export const depositMachine = defineMachine<DepositStatus, DepositCtx>(
  'deposit',
  {
    diterima: {
      hold: {
        to: 'ditahan',
        permission: update,
        guard: holdGuard,
        blockedCode: 'DEPOSIT_HOLD_BLOCKED',
        blockedMessage: 'Deposit belum dapat ditahan.',
      },
    },
    ditahan: {
      mark_ready: {
        to: 'siap_kembali',
        permission: update,
        guard: readyGuard,
        blockedCode: 'DEPOSIT_NOT_READY_FOR_REFUND',
        blockedMessage: 'Deposit belum memenuhi syarat untuk dikembalikan.',
      },
      start_review: {
        to: 'dalam_pemeriksaan',
        permission: update,
        guard: reviewGuard,
        blockedCode: 'DEPOSIT_REVIEW_BLOCKED',
        blockedMessage: 'Pemeriksaan Deposit belum dapat dimulai.',
      },
    },
    dalam_pemeriksaan: {
      legal_check: {
        to: 'dalam_pemeriksaan',
        permission: verify,
        guard: needsLegalCheck,
      },
      reject_check: {
        to: 'ditahan',
        permission: verify,
        guard: needsLegalCheck,
      },
      decide_forfeit: {
        to: 'hak_perusahaan',
        permission: approve,
        guard: needsDirector,
        blockedCode: 'DEPOSIT_DECISION_BLOCKED',
        blockedMessage: 'Keputusan Deposit belum dapat diambil.',
      },
      decide_other: {
        to: 'penyelesaian_lain',
        permission: approve,
        guard: needsDirector,
        blockedCode: 'DEPOSIT_DECISION_BLOCKED',
        blockedMessage: 'Keputusan Deposit belum dapat diambil.',
      },
      decide_refund: {
        to: 'siap_kembali',
        permission: approve,
        guard: needsDirector,
        blockedCode: 'DEPOSIT_DECISION_BLOCKED',
        blockedMessage: 'Keputusan Deposit belum dapat diambil.',
      },
      reject_decision: {
        to: 'ditahan',
        permission: approve,
        guard: needsDirector,
      },
    },
    siap_kembali: {
      approve_refund: {
        to: 'siap_kembali',
        permission: approve,
        guard: needsDirector,
        blockedCode: 'REFUND_APPROVAL_BLOCKED',
        blockedMessage: 'Persetujuan pengembalian belum dapat diberikan.',
      },
      reject_refund: {
        to: 'ditahan',
        permission: approve,
        guard: needsDirector,
      },
      refund: {
        to: 'dikembalikan',
        permission: update,
        guard: refundGuard,
        blockedCode: 'REFUND_BLOCKED',
        blockedMessage: 'Deposit belum dapat ditandai dikembalikan.',
      },
    },
  },
);
