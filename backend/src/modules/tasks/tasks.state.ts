import { defineMachine, GuardResult } from '../../common/state-machine';

export type TaskStatus =
  | 'belum'
  | 'proses'
  | 'menunggu_klien'
  | 'menunggu_internal'
  | 'revisi'
  | 'selesai'
  | 'batal';

export interface TaskCtx {
  taskId: bigint;
  evidenceRequired: boolean;
  /** Dokumen aktif yang tertaut ke task ini (`document_links.entity_type = 'tasks'`). */
  evidenceCount: number;
  /** Penyebab tertunda yang sudah dipilih (FR-TK-03), beserta apakah kategorinya mewajibkan catatan ("Lainnya"). */
  delayReasonId: bigint | null;
  delayReasonRequiresNote: boolean;
  delayNote: string | null;
}

const perm = { action: 'update', subject: 'Task' };

/** BR-01 / FR-TK-02: task yang mewajibkan bukti tidak boleh "Selesai" tanpa dokumen bukti. */
export function evidenceGuard(ctx: TaskCtx): GuardResult {
  if (!ctx.evidenceRequired || ctx.evidenceCount > 0) return true;
  return [
    {
      code: 'EVIDENCE_REQUIRED',
      message:
        'Bukti belum ada. Unggah dokumen bukti dan tautkan ke task ini sebelum menandainya selesai.',
      ref: { type: 'tasks', id: String(ctx.taskId) },
    },
  ];
}

/**
 * FR-TK-03 / BRD §23: task yang menunggu atau perlu revisi wajib punya kategori penyebab; "Lainnya" wajib catatan.
 * Penyebab diisi lewat `PUT /tasks/:id/delay-reason` sebelum transisi.
 */
export function delayReasonGuard(ctx: TaskCtx): GuardResult {
  const ref = { type: 'tasks', id: String(ctx.taskId) };
  if (ctx.delayReasonId === null)
    return [
      {
        code: 'DELAY_REASON_REQUIRED',
        message:
          'Pilih penyebab tertunda terlebih dahulu (mis. menunggu dokumen klien) sebelum mengubah status ini.',
        ref,
      },
    ];
  if (ctx.delayReasonRequiresNote && !ctx.delayNote?.trim())
    return [
      {
        code: 'DELAY_NOTE_REQUIRED',
        message: 'Penyebab "Lainnya" wajib disertai catatan.',
        ref,
      },
    ];
  return true;
}
const delayBlock = {
  guard: delayReasonGuard,
  blockedCode: 'DELAY_REASON_REQUIRED',
  blockedMessage: 'Penyebab tertunda belum diisi.',
};

/**
 * Status task yang dipilih pengguna (BRD §22). "Terlambat" bukan status: dihitung sistem lewat `is_overdue` (BR-02).
 * Status akhir (`selesai`, `batal`) tidak punya transisi keluar.
 */
export const taskMachine = defineMachine<TaskStatus, TaskCtx>('task', {
  belum: {
    start: { to: 'proses', permission: perm },
    cancel: { to: 'batal', permission: perm },
  },
  proses: {
    wait_client: { to: 'menunggu_klien', permission: perm, ...delayBlock },
    wait_internal: {
      to: 'menunggu_internal',
      permission: perm,
      ...delayBlock,
    },
    request_revision: { to: 'revisi', permission: perm, ...delayBlock },
    complete: {
      to: 'selesai',
      permission: perm,
      guard: evidenceGuard,
      blockedCode: 'EVIDENCE_REQUIRED',
      blockedMessage: 'Task tidak dapat diselesaikan tanpa bukti.',
    },
    cancel: { to: 'batal', permission: perm },
  },
  menunggu_klien: {
    resume: { to: 'proses', permission: perm },
    cancel: { to: 'batal', permission: perm },
  },
  menunggu_internal: {
    resume: { to: 'proses', permission: perm },
    cancel: { to: 'batal', permission: perm },
  },
  revisi: {
    resume: { to: 'proses', permission: perm },
    cancel: { to: 'batal', permission: perm },
  },
});
