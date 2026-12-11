import { LotCtx, lotMachine } from './lot.state';

const base: LotCtx = {
  lotId: 1n,
  expiryDate: '2027-12-01',
  today: '2026-12-11',
  qtyAllocated: '0',
};
const reasons = async (
  state: Parameters<typeof lotMachine.available>[0],
  action: string,
  ctx: Partial<LotCtx>,
) =>
  (await lotMachine.available(state, { ...base, ...ctx }))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code);

describe('lotMachine', () => {
  it('rilis ditolak untuk lot yang sudah kedaluwarsa', async () => {
    expect(await reasons('karantina', 'release', {})).toEqual([]);
    expect(
      await reasons('karantina', 'release', { expiryDate: '2026-06-01' }),
    ).toEqual(['LOT_EXPIRED']);
  });

  it('tolak dan kedaluwarsa menuntut alokasi dilepas dulu; kedaluwarsa butuh tanggal lewat', async () => {
    expect(await reasons('lulus', 'reject', { qtyAllocated: '5' })).toEqual([
      'LOT_HAS_ALLOCATION',
    ]);
    expect(await reasons('lulus', 'mark_expired', {})).toEqual([
      'LOT_NOT_EXPIRED',
    ]);
    expect(
      await reasons('lulus', 'mark_expired', {
        expiryDate: '2026-12-11',
        qtyAllocated: '1',
      }),
    ).toEqual(['LOT_HAS_ALLOCATION']);
  });

  it('lot yang ditolak atau kedaluwarsa tidak punya transisi lagi', () => {
    expect(lotMachine.actionsFor('ditolak')).toEqual([]);
    expect(lotMachine.actionsFor('kedaluwarsa')).toEqual([]);
  });
});
