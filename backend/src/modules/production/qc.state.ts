import { defineMachine, GuardResult } from '../../common/state-machine';
import type { QcRecordsStatus } from '../../common/enums/db-enums';

export type QcStatus = QcRecordsStatus;

export interface QcCtx {
  qcId: bigint;
  qcDate: string | null;
  result: string | null;
  hasResultDoc: boolean;
}

const ref = (c: QcCtx) => ({ type: 'qc_records', id: String(c.qcId) });

/** "Lulus QC" butuh tanggal, hasil, dan dokumen hasil terunggah (FR-QC-01, state diagram). */
function passGuard(c: QcCtx): GuardResult {
  const r = [];
  if (!c.qcDate)
    r.push({
      code: 'QC_DATE_REQUIRED',
      message: 'Tanggal pemeriksaan QC belum diisi.',
      ref: ref(c),
    });
  if (!c.result?.trim())
    r.push({
      code: 'QC_RESULT_REQUIRED',
      message: 'Hasil pemeriksaan QC belum diisi.',
      ref: ref(c),
    });
  if (!c.hasResultDoc)
    r.push({
      code: 'QC_DOC_REQUIRED',
      message: 'Dokumen hasil QC belum diunggah.',
      ref: ref(c),
    });
  return r.length ? r : true;
}

function failGuard(c: QcCtx): GuardResult {
  const r = [];
  if (!c.qcDate)
    r.push({
      code: 'QC_DATE_REQUIRED',
      message: 'Tanggal pemeriksaan QC belum diisi.',
      ref: ref(c),
    });
  if (!c.result?.trim())
    r.push({
      code: 'QC_RESULT_REQUIRED',
      message: 'Hasil pemeriksaan QC (penyebab tidak lulus) belum diisi.',
      ref: ref(c),
    });
  return r.length ? r : true;
}

const update = { action: 'update', subject: 'QcRecord' };

/** State machine QC per percobaan: menunggu → pemeriksaan → lulus | tidak_lulus → (pemeriksaan ulang = percobaan baru). */
export const qcMachine = defineMachine<QcStatus, QcCtx>('qc', {
  menunggu: {
    start: { to: 'pemeriksaan', permission: update, guard: () => true },
  },
  pemeriksaan: {
    pass: {
      to: 'lulus',
      permission: update,
      guard: passGuard,
      blockedCode: 'QC_PASS_BLOCKED',
      blockedMessage: 'Hasil QC belum dapat dinyatakan lulus.',
    },
    fail: {
      to: 'tidak_lulus',
      permission: update,
      guard: failGuard,
      blockedCode: 'QC_FAIL_BLOCKED',
      blockedMessage: 'Hasil QC belum dapat dinyatakan tidak lulus.',
    },
  },
  tidak_lulus: {
    recheck: { to: 'ulang', permission: update, guard: () => true },
  },
});
