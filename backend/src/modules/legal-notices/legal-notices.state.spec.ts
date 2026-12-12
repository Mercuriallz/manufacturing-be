import { LegalNoticeCtx, legalNoticeMachine } from './legal-notices.state';

const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const base: LegalNoticeCtx = {
  noticeId: BigInt(1),
  type: 'teguran',
  description: 'Surat',
  eventDate: null,
  effectiveDate: null,
  inventoryDate: null,
  resolution: null,
  documentCount: 0,
  noticeDays: 180,
};
const reasons = async (
  state: Parameters<typeof legalNoticeMachine.available>[0],
  action: string,
  ctx: Partial<LegalNoticeCtx>,
) =>
  (await legalNoticeMachine.available(state, { ...base, ...ctx }))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code)
    .sort();

describe('legalNoticeMachine', () => {
  it('surat tanpa dokumen tidak dapat diajukan ke Direktur', async () => {
    expect(await reasons('draft', 'submit', {})).toEqual([
      'NOTICE_DOCUMENT_REQUIRED',
    ]);
    expect(await reasons('draft', 'submit', { documentCount: 1 })).toEqual([]);
  });

  it('BR-05: peristiwa tidak dapat dicatat tanpa tanggal', async () => {
    expect(await reasons('disetujui', 'record', {})).toEqual([
      'NOTICE_EVENT_DATE_REQUIRED',
    ]);
    expect(
      await reasons('disetujui', 'record', { eventDate: D('2026-12-01') }),
    ).toEqual([]);
  });

  it('DL-07: tanggal efektif harus minimal masa pemberitahuan setelah pemberitahuan', async () => {
    const type = 'pengakhiran' as const;
    const eventDate = D('2026-12-01');
    expect(
      await reasons('disetujui', 'record', {
        type,
        eventDate,
        effectiveDate: D('2027-05-29'),
      }),
    ).toEqual(['NOTICE_PERIOD_SHORT']);
    expect(
      await reasons('disetujui', 'record', {
        type,
        eventDate,
        effectiveDate: D('2027-05-30'),
      }),
    ).toEqual([]);
  });

  it('inventarisasi hanya untuk pengakhiran; pengakhiran selesai hanya setelah inventarisasi', async () => {
    expect(
      await reasons('berjalan', 'record_inventory', {
        inventoryDate: D('2026-12-02'),
      }),
    ).toEqual(['NOTICE_NOT_TERMINATION']);
    const t = { type: 'pengakhiran' as const, resolution: 'ok' };
    expect(await reasons('berjalan', 'complete', t)).toEqual([
      'INVENTORY_DATE_REQUIRED',
    ]);
    expect(
      await reasons('inventarisasi', 'complete', {
        ...t,
        inventoryDate: D('2026-12-02'),
      }),
    ).toEqual([]);
  });

  it('selesai wajib berisi hasil; Direktur yang memutuskan persetujuan', async () => {
    expect(await reasons('berjalan', 'complete', {})).toEqual([
      'NOTICE_RESOLUTION_REQUIRED',
    ]);
    const t = await legalNoticeMachine.available('menunggu_approval', base);
    expect(t.map((x) => x.action).sort()).toEqual(['approve', 'reject']);
  });
});
