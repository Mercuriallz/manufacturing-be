import { defineMachine } from '../../common/state-machine';

export type IntakeStatus =
  'lead_baru' | 'pemeriksaan' | 'menunggu_dok' | 'siap' | 'tidak_lanjut';
const perm = { action: 'update', subject: 'Project' };

/**
 * Status intake proyek (BRD §7). Status proyek (`projects.status`: aktif → produksi → selesai …) bergantung pada PO dan
 * produksi, jadi mesinnya dibuat bersama modul PO (L7); kolomnya tetap `aktif` sampai saat itu.
 */
export const projectIntakeMachine = defineMachine<IntakeStatus, object>(
  'project_intake',
  {
    lead_baru: {
      start_review: { to: 'pemeriksaan', permission: perm },
      reject: { to: 'tidak_lanjut', permission: perm },
    },
    pemeriksaan: {
      request_documents: { to: 'menunggu_dok', permission: perm },
      mark_ready: { to: 'siap', permission: perm },
      reject: { to: 'tidak_lanjut', permission: perm },
    },
    menunggu_dok: {
      documents_received: { to: 'pemeriksaan', permission: perm },
      reject: { to: 'tidak_lanjut', permission: perm },
    },
  },
);
