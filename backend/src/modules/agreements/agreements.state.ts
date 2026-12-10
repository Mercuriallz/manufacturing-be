import { defineMachine, GuardResult } from '../../common/state-machine';

export type SignStatus = 'draft' | 'review' | 'menunggu_ttd' | 'ditandatangani';

export interface AgreementCtx {
  agreementId: bigint;
  signedDate: Date | null;
  startDate: Date | null;
  /** Dokumen aktif yang tertaut ke perjanjian (naskah/lampiran bertanda tangan). */
  documentCount: number;
}

const edit = { action: 'update', subject: 'Agreement' };
const approve = { action: 'approve', subject: 'Agreement' };
const ref = (c: AgreementCtx) => ({
  type: 'agreements',
  id: String(c.agreementId),
});

function submitGuard(c: AgreementCtx): GuardResult {
  if (c.documentCount > 0) return true;
  return [
    {
      code: 'DRAFT_DOCUMENT_REQUIRED',
      message:
        'Unggah naskah perjanjian dan tautkan ke perjanjian ini sebelum diajukan review.',
      ref: ref(c),
    },
  ];
}

/** Perjanjian ditandai ditandatangani hanya dengan tanggal TTD, tanggal mulai, dan dokumen terunggah. */
function signGuard(c: AgreementCtx): GuardResult {
  const reasons = [];
  if (!c.signedDate)
    reasons.push({
      code: 'SIGNED_DATE_REQUIRED',
      message: 'Tanggal tanda tangan belum diisi.',
      ref: ref(c),
    });
  if (!c.startDate)
    reasons.push({
      code: 'START_DATE_REQUIRED',
      message: 'Tanggal mulai berlaku belum diisi.',
      ref: ref(c),
    });
  if (c.documentCount === 0)
    reasons.push({
      code: 'SIGNED_DOCUMENT_REQUIRED',
      message: 'Dokumen perjanjian bertanda tangan belum terunggah.',
      ref: ref(c),
    });
  return reasons.length ? reasons : true;
}

/** Status TTD perjanjian (BRD §5/§6): Legal mengajukan, Direktur menyetujui, lalu Legal mencatat TTD. */
export const agreementMachine = defineMachine<SignStatus, AgreementCtx>(
  'agreement',
  {
    draft: {
      submit_review: {
        to: 'review',
        permission: edit,
        guard: submitGuard,
        blockedCode: 'AGREEMENT_SUBMIT_BLOCKED',
      },
    },
    review: {
      request_revision: { to: 'draft', permission: approve },
      approve: { to: 'menunggu_ttd', permission: approve },
    },
    menunggu_ttd: {
      mark_signed: {
        to: 'ditandatangani',
        permission: edit,
        guard: signGuard,
        blockedCode: 'AGREEMENT_SIGN_BLOCKED',
        blockedMessage: 'Perjanjian belum dapat ditandai ditandatangani.',
      },
      reopen: { to: 'draft', permission: edit },
    },
  },
);
