import { defineMachine, GuardResult } from '../../common/state-machine';

export type LotQuality = 'karantina' | 'lulus' | 'ditolak' | 'kedaluwarsa';

export interface LotCtx {
  lotId: bigint;
  /** `YYYY-MM-DD` atau null. */
  expiryDate: string | null;
  today: string;
  qtyAllocated: string;
}

const ref = (c: LotCtx) => ({ type: 'inventory_batches', id: String(c.lotId) });
const isExpired = (c: LotCtx) => !!c.expiryDate && c.expiryDate <= c.today;
const hasAllocation = (c: LotCtx) => Number(c.qtyAllocated) > 0;

/** Lot yang sudah lewat kedaluwarsa tidak boleh dirilis; alokasi aktif harus dilepas dulu sebelum lot ditolak/kedaluwarsa. */
function releaseGuard(c: LotCtx): GuardResult {
  return isExpired(c)
    ? [
        {
          code: 'LOT_EXPIRED',
          message:
            'Lot sudah melewati tanggal kedaluwarsa dan tidak dapat dirilis.',
          ref: ref(c),
        },
      ]
    : true;
}

function noAllocationGuard(c: LotCtx): GuardResult {
  return hasAllocation(c)
    ? [
        {
          code: 'LOT_HAS_ALLOCATION',
          message: `Lot masih punya alokasi aktif (${c.qtyAllocated}); lepaskan alokasi lebih dulu.`,
          ref: ref(c),
        },
      ]
    : true;
}

function expireGuard(c: LotCtx): GuardResult {
  const r = [];
  if (!isExpired(c))
    r.push({
      code: 'LOT_NOT_EXPIRED',
      message: 'Lot belum mencapai tanggal kedaluwarsa.',
      ref: ref(c),
    });
  if (hasAllocation(c))
    r.push({
      code: 'LOT_HAS_ALLOCATION',
      message: `Lot masih punya alokasi aktif (${c.qtyAllocated}); lepaskan alokasi lebih dulu.`,
      ref: ref(c),
    });
  return r.length ? r : true;
}

const update = { action: 'update', subject: 'InventoryBatch' };

/**
 * Status mutu lot (FR-IN-02): karantina → lulus | ditolak; lulus → ditolak; karantina/lulus → kedaluwarsa. Hanya lot
 * `lulus` yang dapat dialokasikan atau dipakai. Status berubah lewat transisi, bukan input langsung.
 */
export const lotMachine = defineMachine<LotQuality, LotCtx>('lot', {
  karantina: {
    release: {
      to: 'lulus',
      permission: update,
      guard: releaseGuard,
      blockedCode: 'LOT_RELEASE_BLOCKED',
      blockedMessage: 'Lot belum dapat dirilis.',
    },
    reject: {
      to: 'ditolak',
      permission: update,
      guard: noAllocationGuard,
      blockedCode: 'LOT_REJECT_BLOCKED',
      blockedMessage: 'Lot belum dapat ditolak.',
    },
    mark_expired: {
      to: 'kedaluwarsa',
      permission: update,
      guard: expireGuard,
      blockedCode: 'LOT_EXPIRE_BLOCKED',
      blockedMessage: 'Lot belum dapat ditandai kedaluwarsa.',
    },
  },
  lulus: {
    reject: {
      to: 'ditolak',
      permission: update,
      guard: noAllocationGuard,
      blockedCode: 'LOT_REJECT_BLOCKED',
      blockedMessage: 'Lot belum dapat ditolak.',
    },
    mark_expired: {
      to: 'kedaluwarsa',
      permission: update,
      guard: expireGuard,
      blockedCode: 'LOT_EXPIRE_BLOCKED',
      blockedMessage: 'Lot belum dapat ditandai kedaluwarsa.',
    },
  },
});
