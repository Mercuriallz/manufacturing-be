import { defineMachine, GuardResult } from '../../common/state-machine';
import type { DeliveriesStatus } from '../../common/enums/db-enums';

export type DeliveryStatus = DeliveriesStatus;

export interface DeliveryBlocker {
  code: string;
  message: string;
  ref?: { type: string; id: string };
}

export interface DeliveryCtx {
  deliveryId: bigint;
  method: 'diambil_klien' | 'dikirim';
  hasItems: boolean;
  /** BR-09/BR-10: QC lulus, pelunasan terverifikasi, qty aktual tercatat, PO aktif. Dihitung service dari data nyata. */
  readinessBlockers: DeliveryBlocker[];
  /** Serah terima tercatat lengkap (tanggal terima, penerima, BA terunggah). */
  hasHandover: boolean;
}

const ref = (c: DeliveryCtx) => ({
  type: 'deliveries',
  id: String(c.deliveryId),
});

function ready(c: DeliveryCtx): GuardResult {
  const r: DeliveryBlocker[] = [];
  if (!c.hasItems)
    r.push({
      code: 'DELIVERY_NO_ITEMS',
      message: 'Penyerahan belum memuat item Batch.',
      ref: ref(c),
    });
  r.push(...c.readinessBlockers);
  return r.length ? r : true;
}

function ship(c: DeliveryCtx): GuardResult {
  if (c.method !== 'dikirim')
    return [
      {
        code: 'DELIVERY_NOT_SHIPPED_METHOD',
        message: 'Penyerahan diambil klien tidak melewati status dikirim.',
        ref: ref(c),
      },
    ];
  return ready(c);
}

/** BR-10 + FR-DL-02: BA Serah Terima (tanggal terima, penerima, dokumen) wajib sebelum "diterima". */
function receive(c: DeliveryCtx): GuardResult {
  const base = ready(c);
  const r = base === true ? [] : [...base];
  if (!c.hasHandover)
    r.push({
      code: 'HANDOVER_NOT_RECORDED',
      message:
        'Berita Acara Serah Terima belum dicatat (tanggal terima, penerima, dan dokumen).',
      ref: ref(c),
    });
  return r.length ? r : true;
}

/** Penerimaan langsung dari "disiapkan" hanya untuk diambil klien; pengiriman harus lewat "dikirim". */
function receiveFromPrepared(c: DeliveryCtx): GuardResult {
  if (c.method === 'dikirim')
    return [
      {
        code: 'DELIVERY_NOT_SHIPPED',
        message: 'Penyerahan dikirim harus ditandai dikirim lebih dulu.',
        ref: ref(c),
      },
    ];
  return receive(c);
}

const update = { action: 'update', subject: 'Delivery' };

/** State machine penyerahan: disiapkan → (dikirim) → diterima. */
export const deliveryMachine = defineMachine<DeliveryStatus, DeliveryCtx>(
  'delivery',
  {
    disiapkan: {
      ship: {
        to: 'dikirim',
        permission: update,
        guard: ship,
        blockedCode: 'DELIVERY_SHIP_BLOCKED',
        blockedMessage: 'Penyerahan belum dapat dikirim.',
      },
      receive: {
        to: 'diterima',
        permission: update,
        guard: receiveFromPrepared,
        blockedCode: 'DELIVERY_RECEIVE_BLOCKED',
        blockedMessage: 'Penerimaan belum dapat dicatat.',
      },
    },
    dikirim: {
      receive: {
        to: 'diterima',
        permission: update,
        guard: receive,
        blockedCode: 'DELIVERY_RECEIVE_BLOCKED',
        blockedMessage: 'Penerimaan belum dapat dicatat.',
      },
    },
  },
);
