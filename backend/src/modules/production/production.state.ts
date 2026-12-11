import { defineMachine, GuardResult } from '../../common/state-machine';
import type { ProductionRecordsStatus } from '../../common/enums/db-enums';

export type ProductionStatus = ProductionRecordsStatus;

export interface ProductionCtx {
  recordId: bigint;
  poStatus: string;
  poType: string;
  /** Label prasyarat wajib yang belum terpenuhi. */
  unmetLabels: string[];
  /** Bahan/kemasan BOM yang belum teralokasi penuh (satu pesan per bahan). Kosong bila tercukupi atau tanpa BOM. */
  materialShortages: string[];
  /** Kemasan khusus yang belum disetujui desain + biayanya (BR-04); null = tidak ada masalah. */
  packagingIssue: string | null;
  /** Jumlah Batch (belum dihapus) dan yang masih menunggu/berjalan/tertunda. */
  batchCount: number;
  batchesInProgress: number;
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
  for (const message of c.materialShortages)
    r.push({ code: 'MATERIAL_SHORTAGE', message, ref: ref(c) });
  if (c.packagingIssue)
    r.push({
      code: 'PACKAGING_NOT_APPROVED',
      message: c.packagingIssue,
      ref: ref(c),
    });
  return r.length ? r : true;
}

/** Produksi dianggap selesai bila ada Batch dan semuanya sudah selesai diproduksi (FR-OP-03). */
function finishGuard(c: ProductionCtx): GuardResult {
  const r = [];
  if (c.batchCount < 1)
    r.push({
      code: 'NO_BATCH',
      message: 'Belum ada Batch yang diproduksi.',
      ref: ref(c),
    });
  if (c.batchesInProgress > 0)
    r.push({
      code: 'BATCH_IN_PROGRESS',
      message: `Masih ada ${c.batchesInProgress} Batch yang belum selesai diproduksi.`,
      ref: ref(c),
    });
  return r.length ? r : true;
}

const update = { action: 'update', subject: 'ProductionRecord' };

/**
 * State machine catatan produksi per item PO: `menunggu → siap` (checklist lengkap, BR-07), `siap → produksi` (otomatis saat Batch
 * pertama dimulai), `produksi → selesai` (semua Batch selesai diproduksi), dan `lulus` (otomatis saat semua Batch lulus QC).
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
    // `siap → produksi` terjadi otomatis saat Batch pertama dimulai (lihat BatchesService), bukan transisi manual.
    produksi: {
      finish_production: {
        to: 'selesai',
        permission: update,
        guard: finishGuard,
        blockedCode: 'PRODUCTION_NOT_FINISHABLE',
        blockedMessage: 'Produksi item PO belum dapat ditandai selesai.',
      },
    },
  },
);
