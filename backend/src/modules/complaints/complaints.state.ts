import { defineMachine, GuardResult } from '../../common/state-machine';
import type { ComplaintsStatus } from '../../common/enums/db-enums';

export type ComplaintStatus = ComplaintsStatus;

/** Jenis yang terlihat saat pemeriksaan penerimaan: tunduk pada batas klaim 7 Hari Kalender (DL-05). */
export const VISIBLE_TYPES = [
  'kurang_qty',
  'kemasan_rusak',
  'cacat_terlihat',
] as const;

export interface ComplaintCtx {
  complaintId: bigint;
  type: string;
  /** Jumlah dokumen bukti yang tertaut ke tiket. */
  evidenceCount: number;
  resolution: string | null;
}

const ref = (c: ComplaintCtx) => ({
  type: 'complaints',
  id: String(c.complaintId),
});

/** BRD §16: cacat tersembunyi harus dilengkapi bukti pendukung sebelum diinvestigasi. */
function startGuard(c: ComplaintCtx): GuardResult {
  if (c.type === 'cacat_tersembunyi' && c.evidenceCount === 0)
    return [
      {
        code: 'COMPLAINT_EVIDENCE_REQUIRED',
        message:
          'Komplain cacat tersembunyi wajib dilengkapi bukti pendukung sebelum diinvestigasi.',
        ref: ref(c),
      },
    ];
  return true;
}

/** Penyelesaian wajib menyebut hasil penanganan. */
function resolveGuard(c: ComplaintCtx): GuardResult {
  if (!c.resolution?.trim())
    return [
      {
        code: 'COMPLAINT_RESOLUTION_REQUIRED',
        message: 'Hasil penanganan (resolusi) belum diisi.',
        ref: ref(c),
      },
    ];
  return true;
}

const update = { action: 'update', subject: 'Complaint' };
const reject = { to: 'ditolak' as const, permission: update };

/**
 * State machine komplain: baru → investigasi ⇄ menunggu_klien → selesai; atau ditolak (catatan wajib).
 * "selesai" dan "ditolak" final.
 */
export const complaintMachine = defineMachine<ComplaintStatus, ComplaintCtx>(
  'complaint',
  {
    baru: {
      start: {
        to: 'investigasi',
        permission: update,
        guard: startGuard,
        blockedCode: 'COMPLAINT_START_BLOCKED',
        blockedMessage: 'Komplain belum dapat diinvestigasi.',
      },
      reject,
    },
    investigasi: {
      ask_client: { to: 'menunggu_klien', permission: update },
      resolve: {
        to: 'selesai',
        permission: update,
        guard: resolveGuard,
        blockedCode: 'COMPLAINT_RESOLVE_BLOCKED',
        blockedMessage: 'Komplain belum dapat diselesaikan.',
      },
      reject,
    },
    menunggu_klien: {
      client_replied: { to: 'investigasi', permission: update },
      reject,
    },
  },
);
