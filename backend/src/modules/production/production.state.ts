import { defineMachine, GuardResult } from '../../common/state-machine';
import type { ProductionRecordsStatus } from '../../common/enums/db-enums';

export type ProductionStatus = ProductionRecordsStatus;

export interface ProductionCtx {
  recordId: bigint;
  poStatus: string;
  poType: string;
  /** Label prasyarat wajib yang belum terpenuhi. */
  unmetLabels: string[];
  /** Kemasan khusus yang belum disetujui desain + biayanya (BR-04); null = tidak ada masalah. */
  packagingIssue: string | null;
}

const ref = (c: ProductionCtx) => ({
  type: 'production_records',
  id: String(c.recordId),
});

/** BR-07 / FR-OP-01: "Siap Produksi" hanya bila semua prasyarat wajib terpenuhi; tiap yang kurang disebut. */
function readyGuard(c: ProductionCtx): GuardResult {
  const r = [];
  if (c.poStatus !== 'aktif')
    r.push({
      code: 'PO_NOT_ACTIVE',
      message: `PO berstatus "${c.poStatus}"; produksi hanya untuk PO aktif.`,
      ref: ref(c),
    });
  for (const label of c.unmetLabels)
    r.push({
      code: 'READINESS_ITEM_UNMET',
      message: `Prasyarat belum terpenuhi: ${label}.`,
      ref: ref(c),
    });
  if (c.packagingIssue)
    r.push({
      code: 'PACKAGING_NOT_APPROVED',
      message: c.packagingIssue,
      ref: ref(c),
    });
  return r.length ? r : true;
}

const update = { action: 'update', subject: 'ProductionRecord' };

/**
 * State machine catatan produksi per item PO. Baru dua status (`menunggu`, `siap`); `produksi` dan seterusnya
 * ditambahkan bersama modul Batch. Tidak ada jalan dari `menunggu` ke status lain selain lewat checklist lengkap.
 */
export const productionMachine = defineMachine<ProductionStatus, ProductionCtx>(
  'production_record',
  {
    menunggu: {
      mark_ready: {
        to: 'siap',
        permission: update,
        guard: readyGuard,
        blockedCode: 'PRODUCTION_NOT_READY',
        blockedMessage: 'Item PO belum memenuhi syarat Siap Produksi.',
      },
    },
    siap: {
      revert: { to: 'menunggu', permission: update, guard: () => true },
    },
  },
);
