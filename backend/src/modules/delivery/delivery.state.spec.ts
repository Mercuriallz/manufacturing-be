import { DeliveryCtx, deliveryMachine } from './delivery.state';

const base: DeliveryCtx = {
  deliveryId: BigInt(1),
  method: 'diambil_klien',
  hasItems: true,
  readinessBlockers: [],
  hasHandover: true,
};
const reasons = async (
  state: Parameters<typeof deliveryMachine.available>[0],
  action: string,
  ctx: Partial<DeliveryCtx>,
) =>
  (await deliveryMachine.available(state, { ...base, ...ctx }))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code)
    .sort();

describe('deliveryMachine', () => {
  it('diambil klien lengkap dengan BA boleh diterima langsung', async () => {
    expect(await reasons('disiapkan', 'receive', {})).toEqual([]);
  });

  it('FR-DL-02: tanpa BA Serah Terima tidak bisa diterima', async () => {
    expect(
      await reasons('disiapkan', 'receive', { hasHandover: false }),
    ).toEqual(['HANDOVER_NOT_RECORDED']);
  });

  it('BR-09/BR-10: alasan blokir kesiapan ikut ditampilkan', async () => {
    const blockers = [
      { code: 'BATCH_QC_NOT_PASSED', message: 'x' },
      { code: 'PAYMENT_NOT_VERIFIED', message: 'y' },
    ];
    expect(
      await reasons('disiapkan', 'receive', { readinessBlockers: blockers }),
    ).toEqual(['BATCH_QC_NOT_PASSED', 'PAYMENT_NOT_VERIFIED']);
    expect(
      await reasons('dikirim', 'receive', {
        method: 'dikirim',
        readinessBlockers: blockers,
      }),
    ).toEqual(['BATCH_QC_NOT_PASSED', 'PAYMENT_NOT_VERIFIED']);
  });

  it('penyerahan tanpa item ditolak', async () => {
    expect(await reasons('disiapkan', 'receive', { hasItems: false })).toEqual([
      'DELIVERY_NO_ITEMS',
    ]);
  });

  it('dikirim harus lewat status dikirim; diambil klien tidak bisa dikirim', async () => {
    expect(
      await reasons('disiapkan', 'receive', { method: 'dikirim' }),
    ).toEqual(['DELIVERY_NOT_SHIPPED']);
    expect(await reasons('disiapkan', 'ship', { method: 'dikirim' })).toEqual(
      [],
    );
    expect(await reasons('disiapkan', 'ship', {})).toEqual([
      'DELIVERY_NOT_SHIPPED_METHOD',
    ]);
  });

  it('status diterima final: tidak ada aksi lagi', () => {
    expect(deliveryMachine.actionsFor('diterima')).toEqual([]);
  });
});
