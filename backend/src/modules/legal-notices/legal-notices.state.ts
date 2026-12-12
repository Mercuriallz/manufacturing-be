import { defineMachine, GuardResult } from '../../common/state-machine';
import type { LegalNoticesStatus } from '../../common/enums/db-enums';

export type LegalNoticeStatus = LegalNoticesStatus;
export type NoticeType = 'teguran' | 'force_majeure' | 'pengakhiran';

/** Deadline yang dibuka saat peristiwa dicatat (BR-05: hanya dari tanggal peristiwa). Pengakhiran memakai DL-07 sebagai batas masa pemberitahuan, bukan deadline. */
export const EVENT_RULE: Partial<Record<NoticeType, string>> = {
  teguran: 'DL-10',
  force_majeure: 'DL-08',
};
export const NOTICE_PERIOD_RULE = 'DL-07';
export const INVENTORY_RULE = 'DL-06';
/** DL-09: Force Majeure yang berlangsung lebih dari N hari memicu hak pengakhiran (pemicu, bukan tenggat). */
export const FM_TRIGGER_RULE = 'DL-09';
/** Transaksi approval per jenis surat (BE spec §10). */
export const APPROVAL_TYPE: Record<NoticeType, string> = {
  teguran: 'warning_letter',
  force_majeure: 'force_majeure',
  pengakhiran: 'termination',
};

export interface LegalNoticeCtx {
  noticeId: bigint;
  type: NoticeType;
  description: string;
  eventDate: Date | null;
  effectiveDate: Date | null;
  inventoryDate: Date | null;
  resolution: string | null;
  /** Dokumen surat yang tertaut ke entri ini. */
  documentCount: number;
  /** Masa pemberitahuan pengakhiran (hari kalender) dari rule DL-07; null bila rule tidak ada. */
  noticeDays: number | null;
}

const ref = (c: LegalNoticeCtx) => ({
  type: 'legal_notices',
  id: String(c.noticeId),
});
const fail = (c: LegalNoticeCtx, code: string, message: string) => ({
  code,
  message,
  ref: ref(c),
});

function submitGuard(c: LegalNoticeCtx): GuardResult {
  const r = [];
  if (!c.description.trim())
    r.push(fail(c, 'NOTICE_DESCRIPTION_REQUIRED', 'Uraian surat belum diisi.'));
  if (c.documentCount === 0)
    r.push(
      fail(
        c,
        'NOTICE_DOCUMENT_REQUIRED',
        'Unggah draf surat dan tautkan ke entri ini sebelum diajukan ke Direktur.',
      ),
    );
  return r.length ? r : true;
}

/** Tanggal peristiwa wajib ada; pengakhiran juga wajib memenuhi masa pemberitahuan (DL-07). */
function recordGuard(c: LegalNoticeCtx): GuardResult {
  const r = [];
  if (!c.eventDate)
    r.push(
      fail(
        c,
        'NOTICE_EVENT_DATE_REQUIRED',
        c.type === 'teguran'
          ? 'Tanggal teguran diterima belum diisi.'
          : c.type === 'force_majeure'
            ? 'Tanggal Force Majeure terjadi belum diisi.'
            : 'Tanggal pemberitahuan pengakhiran belum diisi.',
      ),
    );
  if (
    c.type === 'pengakhiran' &&
    c.eventDate &&
    c.effectiveDate &&
    c.noticeDays
  ) {
    const earliest = new Date(
      c.eventDate.getTime() + c.noticeDays * 86_400_000,
    );
    if (c.effectiveDate < earliest)
      r.push(
        fail(
          c,
          'NOTICE_PERIOD_SHORT',
          `Tanggal efektif kurang dari ${c.noticeDays} Hari Kalender sejak tanggal pemberitahuan (paling cepat ${earliest.toISOString().slice(0, 10)}).`,
        ),
      );
  }
  return r.length ? r : true;
}

function inventoryGuard(c: LegalNoticeCtx): GuardResult {
  if (!c.inventoryDate)
    return [
      fail(
        c,
        'INVENTORY_DATE_REQUIRED',
        'Tanggal inventarisasi produk dan kemasan belum diisi.',
      ),
    ];
  return true;
}

function completeGuard(c: LegalNoticeCtx): GuardResult {
  const r = [];
  if (!c.resolution?.trim())
    r.push(
      fail(c, 'NOTICE_RESOLUTION_REQUIRED', 'Hasil penyelesaian belum diisi.'),
    );
  if (c.type === 'pengakhiran' && !c.inventoryDate)
    r.push(
      fail(
        c,
        'INVENTORY_DATE_REQUIRED',
        'Pengakhiran baru dapat diselesaikan setelah inventarisasi tercatat.',
      ),
    );
  return r.length ? r : true;
}

const update = { action: 'update', subject: 'LegalNotice' };
const approve = { action: 'approve', subject: 'LegalNotice' };
const cancel = { to: 'batal' as const, permission: update };

/**
 * State machine surat/peristiwa hukum: draft → menunggu_approval (Direktur) → disetujui → berjalan (tanggal peristiwa
 * dicatat, deadline dibuka) → [inventarisasi, khusus pengakhiran] → selesai; batal dengan catatan.
 */
export const legalNoticeMachine = defineMachine<
  LegalNoticeStatus,
  LegalNoticeCtx
>('legal_notice', {
  draft: {
    submit: {
      to: 'menunggu_approval',
      permission: update,
      guard: submitGuard,
      blockedCode: 'NOTICE_SUBMIT_BLOCKED',
      blockedMessage: 'Surat belum dapat diajukan ke Direktur.',
    },
    cancel,
  },
  menunggu_approval: {
    approve: { to: 'disetujui', permission: approve },
    reject: { to: 'draft', permission: approve },
  },
  disetujui: {
    record: {
      to: 'berjalan',
      permission: update,
      guard: recordGuard,
      blockedCode: 'NOTICE_RECORD_BLOCKED',
      blockedMessage: 'Peristiwa belum dapat dicatat.',
    },
    cancel,
  },
  berjalan: {
    record_inventory: {
      to: 'inventarisasi',
      permission: update,
      guard: (c) =>
        c.type !== 'pengakhiran'
          ? [
              fail(
                c,
                'NOTICE_NOT_TERMINATION',
                'Inventarisasi hanya untuk pengakhiran kerja sama.',
              ),
            ]
          : inventoryGuard(c),
      blockedCode: 'NOTICE_INVENTORY_BLOCKED',
      blockedMessage: 'Inventarisasi belum dapat dicatat.',
    },
    complete: {
      to: 'selesai',
      permission: update,
      guard: completeGuard,
      blockedCode: 'NOTICE_COMPLETE_BLOCKED',
      blockedMessage: 'Entri belum dapat diselesaikan.',
    },
    cancel,
  },
  inventarisasi: {
    complete: {
      to: 'selesai',
      permission: update,
      guard: completeGuard,
      blockedCode: 'NOTICE_COMPLETE_BLOCKED',
      blockedMessage: 'Entri belum dapat diselesaikan.',
    },
    cancel,
  },
});
