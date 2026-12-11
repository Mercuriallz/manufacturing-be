import { defineMachine, GuardResult } from '../../common/state-machine';
import { Prisma } from '../../generated/prisma/client';

export type InvoiceRequestStatus =
  'diajukan' | 'diperiksa' | 'dikembalikan' | 'diterbitkan';
export type InvoiceStatus =
  'draft' | 'terbit' | 'menunggu' | 'sebagian' | 'lunas' | 'batal';
export type PaymentStatus = 'menunggu_verifikasi' | 'terverifikasi' | 'ditolak';

/** Status invoice yang masih boleh menerima pembayaran. */
export const PAYABLE_INVOICE_STATUSES: InvoiceStatus[] = [
  'terbit',
  'menunggu',
  'sebagian',
];

/** Jenis invoice tagihan produksi (uang muka dan pelunasan). Deposit dan biaya lain dihitung terpisah (BR-11). */
export const PRODUCTION_INVOICE_TYPES = ['uang_muka', 'pelunasan'] as const;

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);

/**
 * BR-19 / FR-FN-03: status invoice dihitung dari total pembayaran terverifikasi, tidak pernah dipilih manual.
 * Invoice batal tidak berubah. Selain itu: sisa 0 → lunas, ada pembayaran tapi belum penuh → sebagian,
 * belum ada pembayaran → status semula (terbit atau menunggu).
 */
export function invoiceStatusAfterPayments(
  current: InvoiceStatus,
  amount: string | number | Prisma.Decimal,
  verifiedPaid: string | number | Prisma.Decimal,
): InvoiceStatus {
  if (current === 'batal') return current;
  const paid = D(verifiedPaid);
  if (paid.gte(D(amount))) return 'lunas';
  if (paid.gt(0)) return 'sebagian';
  return current;
}

// ── Permintaan invoice ──────────────────────────────────────────────────────

export interface InvoiceRequestCtx {
  requestId: bigint;
  billingBasis: string | null;
  poStatus: string;
  poFrozen: boolean;
  /** Sudah ada invoice (bukan batal) dari permintaan ini. */
  hasInvoice: boolean;
}

const reqRef = (c: InvoiceRequestCtx) => ({
  type: 'invoice_requests',
  id: String(c.requestId),
});

/** FR-FN-02: invoice hanya terbit bila dasar tagihan jelas dan PO masih aktif dan tidak dibekukan. */
function issueGuard(c: InvoiceRequestCtx): GuardResult {
  const r = [];
  if (!c.billingBasis?.trim())
    r.push({
      code: 'BILLING_BASIS_REQUIRED',
      message:
        'Dasar tagihan belum diisi. Finance harus memastikan dasar tagihan sebelum menerbitkan invoice.',
      ref: reqRef(c),
    });
  if (c.poStatus !== 'aktif' || c.poFrozen)
    r.push({
      code: 'INVOICE_PO_NOT_ACTIVE',
      message:
        'PO sudah tidak aktif atau sedang dibekukan, invoice tidak dapat diterbitkan.',
      ref: reqRef(c),
    });
  if (c.hasInvoice)
    r.push({
      code: 'INVOICE_ALREADY_ISSUED',
      message: 'Permintaan ini sudah punya invoice.',
      ref: reqRef(c),
    });
  return r.length ? r : true;
}

const reqFinance = { action: 'update', subject: 'InvoiceRequest' };
const reqCs = { action: 'submit', subject: 'InvoiceRequest' };

/**
 * Alur permintaan invoice (CS → Finance). `issue` tidak berjalan lewat endpoint transisi umum karena membuat invoice:
 * gunakan `POST /invoices` (service memvalidasi dengan mesin ini).
 */
export const invoiceRequestMachine = defineMachine<
  InvoiceRequestStatus,
  InvoiceRequestCtx
>('invoice_request', {
  diajukan: {
    start_review: { to: 'diperiksa', permission: reqFinance },
    return: { to: 'dikembalikan', permission: reqFinance },
    issue: {
      to: 'diterbitkan',
      permission: reqFinance,
      guard: issueGuard,
      blockedCode: 'INVOICE_ISSUE_BLOCKED',
      blockedMessage: 'Invoice belum dapat diterbitkan.',
    },
  },
  diperiksa: {
    return: { to: 'dikembalikan', permission: reqFinance },
    issue: {
      to: 'diterbitkan',
      permission: reqFinance,
      guard: issueGuard,
      blockedCode: 'INVOICE_ISSUE_BLOCKED',
      blockedMessage: 'Invoice belum dapat diterbitkan.',
    },
  },
  dikembalikan: { resubmit: { to: 'diajukan', permission: reqCs } },
});

// ── Invoice ─────────────────────────────────────────────────────────────────

export interface InvoiceCtx {
  invoiceId: bigint;
  /** Pembayaran yang belum ditolak (menunggu verifikasi atau terverifikasi). */
  livePayments: number;
}

/** Invoice yang sudah punya pembayaran tidak boleh dibatalkan; koreksinya lewat rekonsiliasi atau refund. */
function cancelGuard(c: InvoiceCtx): GuardResult {
  if (c.livePayments === 0) return true;
  return [
    {
      code: 'INVOICE_HAS_PAYMENTS',
      message:
        'Invoice sudah punya pembayaran. Tolak atau selesaikan pembayarannya lebih dulu; invoice berbayar tidak dapat dibatalkan.',
      ref: { type: 'invoices', id: String(c.invoiceId) },
    },
  ];
}

const invFinance = { action: 'update', subject: 'Invoice' };
const invCancel = { action: 'approve', subject: 'Invoice' };

export const invoiceMachine = defineMachine<InvoiceStatus, InvoiceCtx>(
  'invoice',
  {
    terbit: {
      send: { to: 'menunggu', permission: invFinance },
      cancel: {
        to: 'batal',
        permission: invCancel,
        guard: cancelGuard,
        blockedCode: 'INVOICE_CANCEL_BLOCKED',
        blockedMessage: 'Invoice belum dapat dibatalkan.',
      },
    },
    menunggu: {
      cancel: {
        to: 'batal',
        permission: invCancel,
        guard: cancelGuard,
        blockedCode: 'INVOICE_CANCEL_BLOCKED',
        blockedMessage: 'Invoice belum dapat dibatalkan.',
      },
    },
  },
);

// ── Pembayaran ──────────────────────────────────────────────────────────────

export interface PaymentCtx {
  paymentId: bigint;
  amount: string;
  proofDocId: bigint | null;
  invoiceStatus: InvoiceStatus;
  invoiceAmount: string;
  /** Total pembayaran terverifikasi invoice saat ini. */
  invoicePaid: string;
}

const payRef = (c: PaymentCtx) => ({
  type: 'payments',
  id: String(c.paymentId),
});

/** FR-FN-03: verifikasi butuh bukti, invoice masih dapat dibayar, dan total terverifikasi tidak melebihi tagihan. */
function verifyGuard(c: PaymentCtx): GuardResult {
  const r = [];
  if (!c.proofDocId)
    r.push({
      code: 'PAYMENT_PROOF_REQUIRED',
      message: 'Bukti pembayaran belum dilampirkan.',
      ref: payRef(c),
    });
  if (!PAYABLE_INVOICE_STATUSES.includes(c.invoiceStatus))
    r.push({
      code: 'INVOICE_NOT_PAYABLE',
      message: `Invoice berstatus "${c.invoiceStatus}" dan tidak dapat menerima pembayaran.`,
      ref: payRef(c),
    });
  else if (D(c.invoicePaid).plus(D(c.amount)).gt(D(c.invoiceAmount)))
    r.push({
      code: 'PAYMENT_EXCEEDS_INVOICE',
      message: `Total pembayaran terverifikasi akan melebihi nilai invoice (sisa tagihan ${D(c.invoiceAmount).minus(D(c.invoicePaid)).toFixed(2)}).`,
      ref: payRef(c),
    });
  return r.length ? r : true;
}

/** Finance memverifikasi pembayaran (FR-FN-03). Izin `update Payment` hanya dimiliki Finance; `verify` pada matriks milik Ops tidak dipakai di sini. */
const payVerify = { action: 'update', subject: 'Payment' };

export const paymentMachine = defineMachine<PaymentStatus, PaymentCtx>(
  'payment',
  {
    menunggu_verifikasi: {
      verify: {
        to: 'terverifikasi',
        permission: payVerify,
        guard: verifyGuard,
        blockedCode: 'PAYMENT_VERIFY_BLOCKED',
        blockedMessage: 'Pembayaran belum dapat diverifikasi.',
      },
      reject: { to: 'ditolak', permission: payVerify },
    },
  },
);
