import { defineMachine, GuardResult } from '../../common/state-machine';
import type { PurchaseRequestsStatus } from '../../common/enums/db-enums';

export type PurchaseRequestStatus = PurchaseRequestsStatus;

export type PurchaseRequestApprovalStatus =
  | 'menunggu_periksa'
  | 'menunggu_setuju'
  | 'disetujui'
  | 'ditolak'
  | 'revisi'
  | 'batal'
  | null;

export interface PurchaseRequestCtx {
  prId: bigint;
  itemCount: number;
  approvalStatus: PurchaseRequestApprovalStatus;
}

const ref = (c: PurchaseRequestCtx) => ({
  type: 'purchase_requests',
  id: String(c.prId),
});

function submitGuard(c: PurchaseRequestCtx): GuardResult {
  return c.itemCount > 0
    ? true
    : [
        {
          code: 'PR_NO_ITEMS',
          message: 'Purchase Request belum memiliki bahan atau kemasan.',
          ref: ref(c),
        },
      ];
}

const pendingApproval = (c: PurchaseRequestCtx): GuardResult =>
  c.approvalStatus === 'menunggu_setuju'
    ? true
    : [
        {
          code: 'PR_APPROVAL_NOT_PENDING',
          message: 'Tidak ada persetujuan yang sedang menunggu.',
          ref: ref(c),
        },
      ];

const update = { action: 'update', subject: 'PurchaseRequest' };
const approve = { action: 'approve', subject: 'PurchaseRequest' };

/**
 * State machine Purchase Request (FR-IN-05): draft → diajukan → disetujui → dipesan → diterima.
 * Penolakan kembali ke draft; pembatalan boleh dari status mana pun sebelum diterima (catatan wajib).
 */
export const purchaseRequestMachine = defineMachine<
  PurchaseRequestStatus,
  PurchaseRequestCtx
>('purchase_request', {
  draft: {
    submit: {
      to: 'diajukan',
      permission: update,
      guard: submitGuard,
      blockedCode: 'PR_SUBMIT_BLOCKED',
      blockedMessage: 'Purchase Request belum dapat diajukan.',
    },
    cancel: { to: 'batal', permission: update },
  },
  diajukan: {
    approve: {
      to: 'disetujui',
      permission: approve,
      guard: pendingApproval,
      blockedCode: 'PR_APPROVE_BLOCKED',
      blockedMessage: 'Purchase Request belum dapat disetujui.',
    },
    reject: { to: 'draft', permission: approve, guard: pendingApproval },
    cancel: { to: 'batal', permission: update },
  },
  disetujui: {
    order: { to: 'dipesan', permission: update },
    cancel: { to: 'batal', permission: update },
  },
  dipesan: {
    receive: { to: 'diterima', permission: update },
    cancel: { to: 'batal', permission: update },
  },
});
