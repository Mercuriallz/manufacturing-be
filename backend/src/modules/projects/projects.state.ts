import { defineMachine, GuardResult } from '../../common/state-machine';

export type IntakeStatus =
  'lead_baru' | 'pemeriksaan' | 'menunggu_dok' | 'siap' | 'tidak_lanjut';
export interface ProjectCtx {
  projectId: bigint;
  pics: {
    picCsId: bigint | null;
    picLegalId: bigint | null;
    picOpsId: bigint | null;
  };
}

const perm = { action: 'update', subject: 'Project' };

/** "Siap Dilanjutkan" membuat task lanjutan untuk ketiga PIC, jadi ketiganya harus sudah ditetapkan (task tanpa PIC tidak boleh ada). */
function readyGuard(c: ProjectCtx): GuardResult {
  const labels: [keyof ProjectCtx['pics'], string][] = [
    ['picCsId', 'PIC Customer Service'],
    ['picLegalId', 'PIC Legal'],
    ['picOpsId', 'PIC Operasional'],
  ];
  const reasons = labels
    .filter(([k]) => c.pics[k] === null)
    .map(([, label]) => ({
      code: 'PIC_MISSING',
      message: `${label} belum ditetapkan.`,
      ref: { type: 'projects', id: String(c.projectId) },
    }));
  return reasons.length ? reasons : true;
}

/**
 * Status intake proyek (BRD §7). Status proyek (`projects.status`: aktif → produksi → selesai …) bergantung pada PO dan
 * produksi, jadi mesinnya dibuat bersama modul PO (L7); kolomnya tetap `aktif` sampai saat itu.
 */
export const projectIntakeMachine = defineMachine<IntakeStatus, ProjectCtx>(
  'project_intake',
  {
    lead_baru: {
      start_review: { to: 'pemeriksaan', permission: perm },
      reject: { to: 'tidak_lanjut', permission: perm },
    },
    pemeriksaan: {
      request_documents: { to: 'menunggu_dok', permission: perm },
      mark_ready: {
        to: 'siap',
        permission: perm,
        guard: readyGuard,
        blockedCode: 'PROJECT_NOT_READY',
        blockedMessage: 'Proyek belum dapat ditandai Siap Dilanjutkan.',
      },
      reject: { to: 'tidak_lanjut', permission: perm },
    },
    menunggu_dok: {
      documents_received: { to: 'pemeriksaan', permission: perm },
      reject: { to: 'tidak_lanjut', permission: perm },
    },
  },
);
