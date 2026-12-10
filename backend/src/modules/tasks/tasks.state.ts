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
 * Status task yang dipilih pengguna (BRD §22). "Terlambat" bukan status: dihitung sistem lewat `is_overdue` (BR-02).
 * Status akhir (`selesai`, `batal`) tidak punya transisi keluar.
 */
export const taskMachine = defineMachine<TaskStatus, TaskCtx>('task', {
  belum: {
    start: { to: 'proses', permission: perm },
    cancel: { to: 'batal', permission: perm },
  },
  proses: {
    wait_client: { to: 'menunggu_klien', permission: perm },
    wait_internal: { to: 'menunggu_internal', permission: perm },
    request_revision: { to: 'revisi', permission: perm },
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
