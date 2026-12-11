import { defineMachine, GuardResult } from '../../common/state-machine';
import type { ProductionBatchesStatus } from '../../common/enums/db-enums';

export type BatchStatus = ProductionBatchesStatus;

export interface BatchCtx {
  batchId: bigint;
  recordStatus: string;
  poStatus: string;
  productionDate: string | null;
  qtyActual: string | null;
  delayReasonId: bigint | null;
  delayRequiresNote: boolean;
  delayNote: string | null;
  /** Bahan/kemasan BOM yang belum teralokasi penuh; Batch tidak dimulai/dilanjutkan sampai terisi. */
  materialShortages: string[];
}

const ref = (c: BatchCtx) => ({
  type: 'production_batches',
  id: String(c.batchId),
});

/** Batch hanya dimulai bila item PO sudah Siap Produksi (BR-07) dan tanggal produksi dicatat (BR-05). */
function startGuard(c: BatchCtx): GuardResult {
  const r = [];
  if (c.recordStatus !== 'siap' && c.recordStatus !== 'produksi')
    r.push({
      code: 'PRODUCTION_NOT_READY',
      message:
        'Item PO belum Siap Produksi; lengkapi checklist kesiapan lebih dulu.',
      ref: ref(c),
    });
  if (c.poStatus !== 'aktif')
    r.push({
      code: 'PO_NOT_ACTIVE',
      message: `PO berstatus "${c.poStatus}"; produksi hanya untuk PO aktif.`,
      ref: ref(c),
    });
  for (const message of c.materialShortages)
    r.push({ code: 'MATERIAL_SHORTAGE', message, ref: ref(c) });
  if (!c.productionDate)
    r.push({
      code: 'PRODUCTION_DATE_REQUIRED',
      message: 'Tanggal produksi Batch belum diisi.',
      ref: ref(c),
    });
  return r.length ? r : true;
}

/** Produksi dilanjutkan hanya bila bahan/kemasan BOM sudah terisi lagi. */
function resumeGuard(c: BatchCtx): GuardResult {
  const r = c.materialShortages.map((message) => ({
    code: 'MATERIAL_SHORTAGE',
    message,
    ref: ref(c),
  }));
  return r.length ? r : true;
}

/** Tertunda butuh kendala dengan penyebab dari daftar (BRD §23); "Lainnya" wajib catatan. */
function delayGuard(c: BatchCtx): GuardResult {
  if (!c.delayReasonId)
    return [
      {
        code: 'DELAY_REASON_REQUIRED',
        message: 'Pilih penyebab kendala sebelum menandai Batch tertunda.',
        ref: ref(c),
      },
    ];
  if (c.delayRequiresNote && !c.delayNote?.trim())
    return [
      {
        code: 'DELAY_NOTE_REQUIRED',
        message: 'Penyebab "Lainnya" wajib disertai catatan.',
        ref: ref(c),
      },
    ];
  return true;
}

function finishGuard(c: BatchCtx): GuardResult {
  return c.qtyActual && Number(c.qtyActual) > 0
    ? true
    : [
        {
          code: 'QTY_ACTUAL_REQUIRED',
          message: 'Qty aktual hasil produksi belum diinput.',
          ref: ref(c),
        },
      ];
}

const update = { action: 'update', subject: 'ProductionBatch' };

/**
 * State machine Batch (diagram Produksi, Batch, dan QC). Status setelah `menunggu_qc` (`lulus`, `gagal`) digerakkan
 * oleh hasil QC, bukan transisi manual pada Batch.
 */
export const batchMachine = defineMachine<BatchStatus, BatchCtx>('batch', {
  menunggu: {
    start: {
      to: 'produksi',
      permission: update,
      guard: startGuard,
      blockedCode: 'BATCH_START_BLOCKED',
      blockedMessage: 'Batch belum dapat dimulai.',
    },
  },
  produksi: {
    delay: {
      to: 'tertunda',
      permission: update,
      guard: delayGuard,
      blockedCode: 'BATCH_DELAY_BLOCKED',
      blockedMessage: 'Batch belum dapat ditandai tertunda.',
    },
    finish: {
      to: 'selesai',
      permission: update,
      guard: finishGuard,
      blockedCode: 'BATCH_FINISH_BLOCKED',
      blockedMessage: 'Batch belum dapat ditandai selesai diproduksi.',
    },
  },
  tertunda: {
    resume: {
      to: 'produksi',
      permission: update,
      guard: resumeGuard,
      blockedCode: 'BATCH_RESUME_BLOCKED',
      blockedMessage: 'Batch belum dapat dilanjutkan.',
    },
  },
  selesai: {
    submit_qc: {
      to: 'menunggu_qc',
      permission: update,
      guard: finishGuard,
      blockedCode: 'BATCH_QC_BLOCKED',
      blockedMessage: 'Batch belum dapat diajukan ke QC.',
    },
  },
});
