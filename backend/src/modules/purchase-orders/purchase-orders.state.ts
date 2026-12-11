import { defineMachine, GuardResult } from '../../common/state-machine';

export type PoStatus =
  | 'draft'
  | 'verifikasi'
  | 'menunggu_approval'
  | 'menunggu_ttd_klien'
  | 'aktif'
  | 'dalam_pembatalan'
  | 'selesai'
  | 'batal';

export type PoType =
  'sekaligus' | 'induk' | 'parsial' | 'bpom' | 'desain' | 'tambahan';

/** Jenis PO yang memuat item produk untuk diproduksi (butuh item sebelum diajukan). */
export const ITEM_PO_TYPES: PoType[] = [
  'sekaligus',
  'induk',
  'parsial',
  'tambahan',
];

export interface PoCtx {
  poId: bigint;
  poType: PoType;
  parentPoId: bigint | null;
  totalValue: string;
  itemCount: number;
  /** Item tanpa harga satuan. */
  unpricedItems: number;
  /** Untuk PO Parsial: induknya masih aktif dan tidak dibekukan. */
  parentUsable: boolean;
  /** Verifikasi yang diwajibkan (konfigurasi `po.required_verifications`), mis. ['legal','ops']. */
  requiredVerifications: string[];
  legalVerified: boolean;
  opsVerified: boolean;
  clientSignedDate: Date | null;
  /** Dokumen aktif yang tertaut ke PO (PO bertanda tangan klien). */
  documentCount: number;
  /** Item yang belum berstatus `diserahkan`. */
  undeliveredItems: number;
  /** Khusus PO Induk: sisa komitmen > 0, dan jumlah PO Parsial yang belum selesai. */
  commitmentRemaining: string;
  openPartials: number;
  partialCount: number;
}

const update = { action: 'update', subject: 'PurchaseOrder' };
const verify = { action: 'verify', subject: 'PurchaseOrder' };
const approve = { action: 'approve', subject: 'PurchaseOrder' };
const ref = (c: PoCtx) => ({ type: 'purchase_orders', id: String(c.poId) });
const reason = (c: PoCtx, code: string, message: string) => ({
  code,
  message,
  ref: ref(c),
});

function submitGuard(c: PoCtx): GuardResult {
  const r = [];
  if (ITEM_PO_TYPES.includes(c.poType)) {
    if (c.itemCount === 0)
      r.push(
        reason(
          c,
          'PO_ITEMS_REQUIRED',
          'PO produksi harus berisi minimal satu item produk (qty, harga, jadwal).',
        ),
      );
    else if (c.unpricedItems > 0)
      r.push(
        reason(
          c,
          'PO_ITEM_PRICE_REQUIRED',
          `${c.unpricedItems} item belum punya harga satuan.`,
        ),
      );
  }
  if (Number(c.totalValue) <= 0)
    r.push(reason(c, 'PO_TOTAL_REQUIRED', 'Nilai total PO belum diisi.'));
  if (c.poType === 'parsial') {
    if (!c.parentPoId)
      r.push(
        reason(c, 'PARENT_PO_REQUIRED', 'PO Parsial harus menunjuk PO Induk.'),
      );
    else if (!c.parentUsable)
      r.push(
        reason(
          c,
          'PARENT_PO_NOT_USABLE',
          'PO Induk tidak lagi aktif atau sedang dibekukan, PO Parsial tidak dapat diajukan.',
        ),
      );
  }
  return r.length ? r : true;
}

/** FR-PO-05: PO tidak bisa ke approval sebelum verifikasi yang diwajibkan selesai. */
function allVerifiedGuard(c: PoCtx): GuardResult {
  const r = [];
  if (c.requiredVerifications.includes('legal') && !c.legalVerified)
    r.push(
      reason(
        c,
        'LEGAL_VERIFICATION_PENDING',
        'Legal belum memverifikasi kesesuaian PO dengan perjanjian.',
      ),
    );
  if (c.requiredVerifications.includes('ops') && !c.opsVerified)
    r.push(
      reason(
        c,
        'OPS_VERIFICATION_PENDING',
        'Manager Operasional belum memverifikasi kapasitas produksi.',
      ),
    );
  return r.length ? r : true;
}

const legalOnce = (c: PoCtx): GuardResult =>
  c.legalVerified
    ? [reason(c, 'LEGAL_ALREADY_VERIFIED', 'Legal sudah memverifikasi PO ini.')]
    : true;
const opsOnce = (c: PoCtx): GuardResult =>
  c.opsVerified
    ? [reason(c, 'OPS_ALREADY_VERIFIED', 'Ops sudah memverifikasi PO ini.')]
    : true;

/** FR-PO-06: status Aktif butuh PO yang ditandatangani klien (dokumen terunggah + tanggal TTD). */
function signedGuard(c: PoCtx): GuardResult {
  const r = [];
  if (!c.clientSignedDate)
    r.push(
      reason(
        c,
        'CLIENT_SIGNED_DATE_REQUIRED',
        'Tanggal TTD klien belum diisi.',
      ),
    );
  if (c.documentCount === 0)
    r.push(
      reason(
        c,
        'SIGNED_PO_DOCUMENT_REQUIRED',
        'Dokumen PO yang ditandatangani klien belum terunggah.',
      ),
    );
  return r.length ? r : true;
}

/** PO Induk selesai bila sisa komitmen = 0 dan semua PO Parsial selesai; PO lain bila semua item diserahkan. */
function completeGuard(c: PoCtx): GuardResult {
  if (c.poType === 'induk') {
    const r = [];
    if (Number(c.commitmentRemaining) > 0)
      r.push(
        reason(
          c,
          'COMMITMENT_REMAINING',
          `Sisa komitmen ${c.commitmentRemaining} belum dibuatkan PO Parsial.`,
        ),
      );
    if (c.openPartials > 0)
      r.push(
        reason(
          c,
          'PARTIAL_PO_OPEN',
          `${c.openPartials} PO Parsial belum selesai.`,
        ),
      );
    return r.length ? r : true;
  }
  if (c.undeliveredItems > 0)
    return [
      reason(
        c,
        'ITEMS_NOT_DELIVERED',
        `${c.undeliveredItems} item belum diserahkan.`,
      ),
    ];
  return true;
}

/**
 * Status PO (state diagram "Purchase Order"). Verifikasi Legal dan Ops dicatat lewat aksi `verify_legal` / `verify_ops`
 * (tinggal di status verifikasi). Persetujuan lewat Approval Workflow (BR-16); aktif hanya dengan PO bertanda tangan klien.
 * Tambahan di luar diagram: `cancel` dari draft (PO yang tidak jadi diajukan).
 */
export const poMachine = defineMachine<PoStatus, PoCtx>('purchase_order', {
  draft: {
    submit: {
      to: 'verifikasi',
      permission: update,
      guard: submitGuard,
      blockedCode: 'PO_SUBMIT_BLOCKED',
      blockedMessage: 'PO belum dapat diajukan.',
    },
    cancel: { to: 'batal', permission: update },
  },
  verifikasi: {
    verify_legal: { to: 'verifikasi', permission: verify, guard: legalOnce },
    verify_ops: { to: 'verifikasi', permission: verify, guard: opsOnce },
    request_revision: { to: 'draft', permission: verify },
    verify_ok: {
      to: 'menunggu_approval',
      permission: update,
      guard: allVerifiedGuard,
      blockedCode: 'PO_VERIFICATION_INCOMPLETE',
      blockedMessage: 'Verifikasi PO belum lengkap.',
    },
  },
  menunggu_approval: {
    approve: { to: 'menunggu_ttd_klien', permission: approve },
    request_revision: { to: 'draft', permission: approve },
    reject: { to: 'batal', permission: approve },
  },
  menunggu_ttd_klien: {
    client_signed: {
      to: 'aktif',
      permission: update,
      guard: signedGuard,
      blockedCode: 'PO_ACTIVATION_BLOCKED',
      blockedMessage: 'PO belum dapat diaktifkan.',
    },
  },
  aktif: {
    complete: {
      to: 'selesai',
      permission: update,
      guard: completeGuard,
      blockedCode: 'PO_COMPLETE_BLOCKED',
      blockedMessage: 'PO belum dapat diselesaikan.',
    },
    request_cancel: { to: 'dalam_pembatalan', permission: update },
  },
  dalam_pembatalan: {
    director_decided: { to: 'batal', permission: approve },
  },
});
