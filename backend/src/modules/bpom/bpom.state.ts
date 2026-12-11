import { defineMachine, GuardResult } from '../../common/state-machine';

export type BpomStatus =
  | 'persiapan'
  | 'siap'
  | 'diajukan'
  | 'perbaikan'
  | 'menunggu_dok'
  | 'terbit'
  | 'tidak_lanjut'
  | 'khusus';

/** Status yang masih berjalan: pengajuan baru untuk produk yang sama ditolak selama ada yang terbuka. */
export const OPEN_BPOM_STATUSES: BpomStatus[] = [
  'persiapan',
  'siap',
  'diajukan',
  'perbaikan',
  'menunggu_dok',
  'khusus',
];

export interface BpomCtx {
  bpomId: bigint;
  productId: bigint;
  picUserId: bigint | null;
  notificationNo: string | null;
  submittedDate: Date | null;
  noticeDate: Date | null;
  issuedDate: Date | null;
  /** Status sampel produk saat ini. */
  sampleStatus: string;
  /** Konfigurasi `bpom.require_sample_approval` (default true, BR-03). */
  sampleApprovalRequired: boolean;
}

const perm = { action: 'update', subject: 'BpomNotification' };
const ref = (ctx: BpomCtx) => ({
  type: 'bpom_notifications',
  id: String(ctx.bpomId),
});

/** BR-03 / FR-BP-03: tidak "Siap Diajukan" sebelum persetujuan sampel yang diwajibkan tersedia. Setiap pekerjaan wajib punya PIC. */
function readyGuard(ctx: BpomCtx): GuardResult {
  const reasons = [];
  if (ctx.sampleApprovalRequired && ctx.sampleStatus !== 'disetujui')
    reasons.push({
      code: 'SAMPLE_APPROVAL_REQUIRED',
      message: `Persetujuan sampel produk belum ada (status sampel saat ini: ${ctx.sampleStatus}). Sampel harus disetujui klien dengan Berita Acara sebelum pengajuan BPOM disiapkan.`,
      ref: { type: 'products', id: String(ctx.productId) },
    });
  if (!ctx.picUserId)
    reasons.push({
      code: 'BPOM_PIC_REQUIRED',
      message: 'PIC pengurusan BPOM belum ditunjuk.',
      ref: ref(ctx),
    });
  return reasons.length ? reasons : true;
}

function submitGuard(ctx: BpomCtx): GuardResult {
  if (ctx.submittedDate) return true;
  return [
    {
      code: 'SUBMITTED_DATE_REQUIRED',
      message: 'Tanggal pengajuan ke BPOM belum dicatat.',
      ref: ref(ctx),
    },
  ];
}

/**
 * FR-BP-02: "Diterbitkan" butuh nomor notifikasi, tanggal pemberitahuan, dan tanggal terbit. Tanggal pemberitahuan
 * (dasar deadline produksi pertama, BR-05) dibedakan dari tanggal terbit pada dokumen.
 */
function issueGuard(ctx: BpomCtx): GuardResult {
  const reasons = [];
  if (!ctx.notificationNo)
    reasons.push({
      code: 'NOTIFICATION_NO_REQUIRED',
      message: 'Nomor Notifikasi BPOM belum diisi.',
      ref: ref(ctx),
    });
  if (!ctx.noticeDate)
    reasons.push({
      code: 'NOTICE_DATE_REQUIRED',
      message:
        'Tanggal pemberitahuan Notifikasi BPOM belum diisi. Tanggal ini berbeda dari tanggal terbit pada dokumen dan menjadi dasar deadline produksi pertama.',
      ref: ref(ctx),
    });
  if (!ctx.issuedDate)
    reasons.push({
      code: 'ISSUED_DATE_REQUIRED',
      message: 'Tanggal terbit pada dokumen Notifikasi BPOM belum diisi.',
      ref: ref(ctx),
    });
  return reasons.length ? reasons : true;
}

/**
 * Status Notifikasi BPOM (BRD §10, state diagram "Notifikasi BPOM"). Perbaikan atau dokumen tambahan dari
 * regulator membuat tugas tindak lanjut otomatis (FR-BP-04). Penerbitan memicu deadline DL-01 dari tanggal pemberitahuan.
 */
export const bpomMachine = defineMachine<BpomStatus, BpomCtx>('bpom', {
  persiapan: {
    mark_ready: {
      to: 'siap',
      permission: perm,
      guard: readyGuard,
      blockedCode: 'BPOM_READY_BLOCKED',
      blockedMessage: 'Pengajuan BPOM belum dapat ditandai siap.',
    },
    cancel: { to: 'tidak_lanjut', permission: perm },
  },
  siap: {
    submit: {
      to: 'diajukan',
      permission: perm,
      guard: submitGuard,
      blockedCode: 'BPOM_SUBMIT_BLOCKED',
      blockedMessage: 'Pengajuan BPOM belum dapat dicatat sebagai diajukan.',
    },
    cancel: { to: 'tidak_lanjut', permission: perm },
  },
  diajukan: {
    request_revision: { to: 'perbaikan', permission: perm },
    request_documents: { to: 'menunggu_dok', permission: perm },
    mark_special: { to: 'khusus', permission: perm },
    issue: {
      to: 'terbit',
      permission: perm,
      guard: issueGuard,
      blockedCode: 'BPOM_ISSUE_BLOCKED',
      blockedMessage: 'Notifikasi BPOM belum dapat ditandai terbit.',
    },
    cancel: { to: 'tidak_lanjut', permission: perm },
  },
  perbaikan: { resubmit: { to: 'diajukan', permission: perm } },
  menunggu_dok: { resubmit: { to: 'diajukan', permission: perm } },
  khusus: { resume: { to: 'diajukan', permission: perm } },
});
