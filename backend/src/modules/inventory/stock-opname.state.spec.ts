import { StockOpnameCtx, stockOpnameMachine as m } from './stock-opname.state';

const ctx = (o: Partial<StockOpnameCtx> = {}): StockOpnameCtx => ({
  opnameId: 1n,
  lineCount: 2,
  uncounted: 0,
  staleLines: 0,
  belowAllocated: [],
  approvalStatus: 'menunggu_setuju',
  ...o,
});
const reasons = async (
  state: Parameters<typeof m.available>[0],
  action: string,
  c: Partial<StockOpnameCtx>,
) =>
  (await m.available(state, ctx(c)))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code);

describe('stockOpnameMachine', () => {
  it('selesai hitung menolak bila ada lot belum dihitung atau tanpa baris', async () => {
    expect(await reasons('draft', 'complete_count', {})).toEqual([]);
    expect(await reasons('draft', 'complete_count', { uncounted: 1 })).toEqual([
      'OPNAME_UNCOUNTED',
    ]);
    expect(await reasons('draft', 'complete_count', { lineCount: 0 })).toEqual([
      'OPNAME_NO_LINES',
    ]);
  });

  it('setuju menolak saldo yang berubah dan hasil hitung di bawah alokasi', async () => {
    expect(await reasons('dihitung', 'approve', {})).toEqual([]);
    expect(await reasons('dihitung', 'approve', { staleLines: 1 })).toEqual([
      'OPNAME_STALE',
    ]);
    expect(
      await reasons('dihitung', 'approve', { belowAllocated: ['7'] }),
    ).toEqual(['OPNAME_BELOW_ALLOCATED']);
    expect(
      await reasons('dihitung', 'approve', { approvalStatus: null }),
    ).toEqual(['OPNAME_APPROVAL_NOT_PENDING']);
  });

  it('opname yang disetujui tidak punya transisi lagi', () => {
    expect(m.actionsFor('disetujui')).toEqual([]);
  });
});
