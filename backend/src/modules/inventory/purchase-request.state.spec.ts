import {
  PurchaseRequestCtx,
  purchaseRequestMachine as m,
} from './purchase-request.state';

const ctx = (o: Partial<PurchaseRequestCtx> = {}): PurchaseRequestCtx => ({
  prId: 1n,
  itemCount: 1,
  approvalStatus: null,
  ...o,
});
const reasons = async (
  state: Parameters<typeof m.available>[0],
  action: string,
  c: Partial<PurchaseRequestCtx>,
) =>
  (await m.available(state, ctx(c)))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code);

describe('purchaseRequestMachine', () => {
  it('menolak pengajuan tanpa item, mengizinkan bila ada item', async () => {
    expect(await reasons('draft', 'submit', { itemCount: 0 })).toEqual([
      'PR_NO_ITEMS',
    ]);
    expect(await reasons('draft', 'submit', {})).toEqual([]);
  });

  it('menolak setuju bila tidak ada approval menunggu', async () => {
    expect(await reasons('diajukan', 'approve', {})).toEqual([
      'PR_APPROVAL_NOT_PENDING',
    ]);
    expect(
      await reasons('diajukan', 'approve', {
        approvalStatus: 'menunggu_setuju',
      }),
    ).toEqual([]);
  });

  it('tidak ada transisi dari diterima atau batal', () => {
    expect(m.actionsFor('diterima')).toEqual([]);
    expect(m.actionsFor('batal')).toEqual([]);
  });
});
