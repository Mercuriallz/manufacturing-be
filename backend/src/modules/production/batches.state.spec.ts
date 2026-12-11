import { BatchCtx, batchMachine } from './batches.state';
import { QcCtx, qcMachine } from './qc.state';

const bctx = (o: Partial<BatchCtx> = {}): BatchCtx => ({
  batchId: 1n,
  recordStatus: 'siap',
  poStatus: 'aktif',
  productionDate: '2026-12-01',
  qtyActual: null,
  delayReasonId: null,
  delayRequiresNote: false,
  delayNote: null,
  materialShortages: [],
  ...o,
});
const qctx = (o: Partial<QcCtx> = {}): QcCtx => ({
  qcId: 1n,
  qcDate: '2026-12-02',
  result: 'sesuai spesifikasi',
  hasResultDoc: true,
  ...o,
});
const bReasons = async (
  state: Parameters<typeof batchMachine.available>[0],
  action: string,
  ctx: Partial<BatchCtx>,
) =>
  (await batchMachine.available(state, bctx(ctx)))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code);
const qReasons = async (
  state: Parameters<typeof qcMachine.available>[0],
  action: string,
  ctx: Partial<QcCtx>,
) =>
  (await qcMachine.available(state, qctx(ctx)))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code);

describe('batchMachine', () => {
  it('start ditolak bila item belum siap, PO tidak aktif, atau tanpa tanggal produksi', async () => {
    expect(await bReasons('menunggu', 'start', {})).toEqual([]);
    expect(
      await bReasons('menunggu', 'start', {
        recordStatus: 'menunggu',
        poStatus: 'draft',
        productionDate: null,
      }),
    ).toEqual([
      'PRODUCTION_NOT_READY',
      'PO_NOT_ACTIVE',
      'PRODUCTION_DATE_REQUIRED',
    ]);
  });

  it('start dan resume ditolak selama bahan BOM kurang; boleh lagi setelah terisi', async () => {
    const short = ['Bahan RM-1 kurang 5 kg'];
    expect(
      await bReasons('menunggu', 'start', { materialShortages: short }),
    ).toEqual(['MATERIAL_SHORTAGE']);
    expect(
      await bReasons('tertunda', 'resume', { materialShortages: short }),
    ).toEqual(['MATERIAL_SHORTAGE']);
    expect(await bReasons('menunggu', 'start', {})).toEqual([]);
    expect(await bReasons('tertunda', 'resume', {})).toEqual([]);
  });

  it('delay butuh penyebab; "Lainnya" butuh catatan', async () => {
    expect(await bReasons('produksi', 'delay', {})).toEqual([
      'DELAY_REASON_REQUIRED',
    ]);
    expect(
      await bReasons('produksi', 'delay', {
        delayReasonId: 1n,
        delayRequiresNote: true,
      }),
    ).toEqual(['DELAY_NOTE_REQUIRED']);
    expect(await bReasons('produksi', 'delay', { delayReasonId: 1n })).toEqual(
      [],
    );
  });

  it('finish dan submit_qc butuh qty aktual', async () => {
    expect(await bReasons('produksi', 'finish', {})).toEqual([
      'QTY_ACTUAL_REQUIRED',
    ]);
    expect(await bReasons('produksi', 'finish', { qtyActual: '9' })).toEqual(
      [],
    );
    expect(await bReasons('selesai', 'submit_qc', {})).toEqual([
      'QTY_ACTUAL_REQUIRED',
    ]);
  });
});

describe('qcMachine', () => {
  it('lulus butuh tanggal, hasil, dan dokumen; tidak lulus butuh tanggal dan hasil saja', async () => {
    expect(await qReasons('pemeriksaan', 'pass', {})).toEqual([]);
    expect(
      await qReasons('pemeriksaan', 'pass', {
        qcDate: null,
        result: ' ',
        hasResultDoc: false,
      }),
    ).toEqual(['QC_DATE_REQUIRED', 'QC_RESULT_REQUIRED', 'QC_DOC_REQUIRED']);
    expect(
      await qReasons('pemeriksaan', 'fail', { hasResultDoc: false }),
    ).toEqual([]);
    expect(await qReasons('pemeriksaan', 'fail', { result: null })).toEqual([
      'QC_RESULT_REQUIRED',
    ]);
  });
});
