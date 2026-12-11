import { ProductionCtx, productionMachine } from './production.state';

const base: ProductionCtx = {
  recordId: BigInt(1),
  poStatus: 'aktif',
  poType: 'sekaligus',
  unmetLabels: [],
  materialShortages: [],
  packagingIssue: null,
  batchCount: 0,
  batchesInProgress: 0,
};
const reasons = async (
  state: Parameters<typeof productionMachine.available>[0],
  action: string,
  ctx: Partial<ProductionCtx>,
) =>
  (await productionMachine.available(state, { ...base, ...ctx }))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code);

describe('productionMachine', () => {
  it('BR-07: semua prasyarat wajib terpenuhi → boleh Siap Produksi', async () => {
    expect(await reasons('menunggu', 'mark_ready', {})).toEqual([]);
  });

  it('tiap prasyarat yang kurang disebut sebagai alasan tersendiri', async () => {
    expect(
      await reasons('menunggu', 'mark_ready', {
        unmetLabels: [
          'Sampel telah disetujui',
          'Jadwal produksi telah ditetapkan',
        ],
      }),
    ).toEqual(['READINESS_ITEM_UNMET', 'READINESS_ITEM_UNMET']);
  });

  it('bahan BOM yang kurang menghalangi Siap Produksi, satu alasan per bahan', async () => {
    expect(
      await reasons('menunggu', 'mark_ready', {
        materialShortages: [
          'Bahan RM-1 kurang 5 kg',
          'Kemasan PK-1 kurang 10 pcs',
        ],
      }),
    ).toEqual(['MATERIAL_SHORTAGE', 'MATERIAL_SHORTAGE']);
  });

  it('BR-04: kemasan khusus yang belum disetujui menghalangi', async () => {
    expect(
      await reasons('menunggu', 'mark_ready', {
        packagingIssue: 'Desain kemasan khusus belum disetujui klien.',
      }),
    ).toEqual(['PACKAGING_NOT_APPROVED']);
  });

  it('PO yang tidak aktif menghalangi', async () => {
    expect(
      await reasons('menunggu', 'mark_ready', { poStatus: 'dalam_pembatalan' }),
    ).toEqual(['PO_NOT_ACTIVE']);
  });

  it('tidak ada jalan lain dari menunggu; siap hanya bisa dikembalikan', () => {
    expect(productionMachine.actionsFor('menunggu')).toEqual(['mark_ready']);
    expect(productionMachine.actionsFor('siap')).toEqual(['revert']);
  });

  it('produksi selesai butuh Batch dan tidak ada Batch yang masih berjalan', async () => {
    expect(await reasons('produksi', 'finish_production', {})).toEqual([
      'NO_BATCH',
    ]);
    expect(
      await reasons('produksi', 'finish_production', {
        batchCount: 2,
        batchesInProgress: 1,
      }),
    ).toEqual(['BATCH_IN_PROGRESS']);
    expect(
      await reasons('produksi', 'finish_production', { batchCount: 2 }),
    ).toEqual([]);
  });
});
