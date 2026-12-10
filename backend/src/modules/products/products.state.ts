import { defineMachine, GuardResult } from '../../common/state-machine';

export type SampleStatus =
  | 'belum'
  | 'pengembangan'
  | 'siap'
  | 'menunggu'
  | 'revisi'
  | 'disetujui'
  | 'batal';

/** Iterasi sampel terbaru + apakah Berita Acara persetujuannya sah (dokumen aktif, tertaut ke produk ini). */
export interface ProductCtx {
  productId: bigint;
  latest?: {
    iterationNo: number;
    result: string | null;
    approvalDocValid: boolean;
  };
}

const perm = { action: 'update', subject: 'Product' };
const ref = (ctx: ProductCtx) => ({
  type: 'products',
  id: String(ctx.productId),
});

function revisionGuard(ctx: ProductCtx): GuardResult {
  if (ctx.latest?.result === 'revisi') return true;
  return [
    {
      code: 'CLIENT_RESPONSE_MISSING',
      message:
        'Tanggapan revisi dari klien belum dicatat pada iterasi sampel terbaru.',
      ref: ref(ctx),
    },
  ];
}

/** FR-PR-02: "Disetujui" wajib dengan Berita Acara persetujuan yang sudah terunggah. */
function approvalGuard(ctx: ProductCtx): GuardResult {
  const l = ctx.latest;
  const reasons = [];
  if (l?.result !== 'disetujui')
    reasons.push({
      code: 'CLIENT_APPROVAL_MISSING',
      message: 'Persetujuan klien belum dicatat pada iterasi sampel terbaru.',
      ref: ref(ctx),
    });
  else if (!l.approvalDocValid)
    reasons.push({
      code: 'APPROVAL_DOC_REQUIRED',
      message:
        'Berita Acara persetujuan sampel belum terunggah atau tidak lagi aktif.',
      ref: ref(ctx),
    });
  return reasons.length ? reasons : true;
}

/**
 * Status sampel produk (BRD §8). Tanggapan klien dicatat pada iterasi (`POST /products/:id/samples/:no/response`);
 * transisi `request_revision` dan `approve` hanya lolos bila tanggapan itu ada. Revisi otomatis membuka iterasi
 * berikutnya dan membuat task (FR-PR-02).
 */
export const productMachine = defineMachine<SampleStatus, ProductCtx>(
  'product',
  {
    belum: {
      start_development: { to: 'pengembangan', permission: perm },
      cancel: { to: 'batal', permission: perm },
    },
    pengembangan: {
      mark_ready: { to: 'siap', permission: perm },
      cancel: { to: 'batal', permission: perm },
    },
    siap: {
      send_to_client: { to: 'menunggu', permission: perm },
      cancel: { to: 'batal', permission: perm },
    },
    menunggu: {
      request_revision: {
        to: 'revisi',
        permission: perm,
        guard: revisionGuard,
        blockedCode: 'SAMPLE_REVISION_BLOCKED',
        blockedMessage: 'Revisi sampel belum dapat diproses.',
      },
      approve: {
        to: 'disetujui',
        permission: perm,
        guard: approvalGuard,
        blockedCode: 'SAMPLE_APPROVAL_BLOCKED',
        blockedMessage: 'Sampel belum dapat ditandai disetujui.',
      },
      cancel: { to: 'batal', permission: perm },
    },
    revisi: {
      restart_development: { to: 'pengembangan', permission: perm },
      cancel: { to: 'batal', permission: perm },
    },
  },
);
