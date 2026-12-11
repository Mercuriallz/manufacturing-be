import { defineMachine, GuardResult } from '../../common/state-machine';
import type { StockOpnameStatus as DbStatus } from '../../common/enums/db-enums';

export type StockOpnameStatus = DbStatus;

export type OpnameApprovalStatus =
  | 'menunggu_periksa'
  | 'menunggu_setuju'
  | 'disetujui'
  | 'ditolak'
  | 'revisi'
  | 'batal'
  | null;

export interface StockOpnameCtx {
  opnameId: bigint;
  lineCount: number;
  /** Baris yang belum dihitung. */
  uncounted: number;
  /** Lot yang saldonya berubah sejak snapshot opname dibuat. */
  staleLines: number;
  /** Lot yang hasil hitungnya di bawah qty teralokasi (penyesuaian tidak mungkin diterapkan). */
  belowAllocated: string[];
  approvalStatus: OpnameApprovalStatus;
}

const ref = (c: StockOpnameCtx) => ({
  type: 'stock_opname',
  id: String(c.opnameId),
});

function completeGuard(c: StockOpnameCtx): GuardResult {
  const r = [];
  if (c.lineCount === 0)
    r.push({
      code: 'OPNAME_NO_LINES',
      message: 'Stock opname belum memiliki lot yang dihitung.',
      ref: ref(c),
    });
  if (c.uncounted > 0)
    r.push({
      code: 'OPNAME_UNCOUNTED',
      message: `${c.uncounted} lot belum dihitung.`,
      ref: ref(c),
    });
  return r.length ? r : true;
}

function approveGuard(c: StockOpnameCtx): GuardResult {
  const r = [];
  if (c.approvalStatus !== 'menunggu_setuju')
    r.push({
      code: 'OPNAME_APPROVAL_NOT_PENDING',
      message: 'Tidak ada persetujuan yang sedang menunggu.',
      ref: ref(c),
    });
  if (c.staleLines > 0)
    r.push({
      code: 'OPNAME_STALE',
      message: `${c.staleLines} lot berubah saldonya sejak opname dibuat; kembalikan ke draft agar selisih dihitung ulang.`,
      ref: ref(c),
    });
  if (c.belowAllocated.length)
    r.push({
      code: 'OPNAME_BELOW_ALLOCATED',
      message: `Hasil hitung lot ${c.belowAllocated.join(', ')} di bawah qty yang sudah dialokasikan; lepaskan alokasi lebih dulu.`,
      ref: ref(c),
    });
  return r.length ? r : true;
}

const pending = (c: StockOpnameCtx): GuardResult =>
  c.approvalStatus === 'menunggu_setuju'
    ? true
    : [
        {
          code: 'OPNAME_APPROVAL_NOT_PENDING',
          message: 'Tidak ada persetujuan yang sedang menunggu.',
          ref: ref(c),
        },
      ];

const update = { action: 'update', subject: 'StockOpname' };
const approve = { action: 'approve', subject: 'StockOpname' };

/**
 * Stock opname (FR-IN-06): draft → dihitung (menunggu persetujuan) → disetujui.
 * Hanya persetujuan yang melahirkan transaksi `opname`; penolakan kembali ke draft dan selisih dihitung ulang.
 */
export const stockOpnameMachine = defineMachine<
  StockOpnameStatus,
  StockOpnameCtx
>('stock_opname', {
  draft: {
    complete_count: {
      to: 'dihitung',
      permission: update,
      guard: completeGuard,
      blockedCode: 'OPNAME_COUNT_BLOCKED',
      blockedMessage: 'Hasil hitung belum dapat diajukan.',
    },
  },
  dihitung: {
    approve: {
      to: 'disetujui',
      permission: approve,
      guard: approveGuard,
      blockedCode: 'OPNAME_APPROVE_BLOCKED',
      blockedMessage: 'Stock opname belum dapat disetujui.',
    },
    reject: { to: 'draft', permission: approve, guard: pending },
  },
});
