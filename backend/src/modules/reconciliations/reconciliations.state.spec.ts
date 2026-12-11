import {
  ReconciliationCtx,
  reconciliationMachine,
} from './reconciliations.state';

const base: ReconciliationCtx = {
  reconId: BigInt(1),
  reconType: 'kurang',
  calculationBasis: 'Qty aktual 4.600 dari 5.000',
  qtyInitial: '5000',
  qtyActual: '4600',
  qtyDiff: '-400',
  adjustmentValue: '400000',
  depositId: null,
  approvalStatus: null,
  settledDate: null,
  hasTransaction: false,
};
const reasons = async (
  state: Parameters<typeof reconciliationMachine.available>[0],
  action: string,
  ctx: Partial<ReconciliationCtx>,
) =>
  (await reconciliationMachine.available(state, { ...base, ...ctx }))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code)
    .sort();

describe('reconciliationMachine', () => {
  it('draft lengkap boleh diajukan', async () => {
    expect(await reasons('draft', 'submit', {})).toEqual([]);
  });

  it('FR-FN-05: dasar hitung dan nilai penyesuaian wajib sebelum diajukan', async () => {
    expect(
      await reasons('draft', 'submit', {
        calculationBasis: null,
        adjustmentValue: null,
      }),
    ).toEqual(['RECON_ADJUSTMENT_REQUIRED', 'RECON_BASIS_REQUIRED']);
    expect(await reasons('draft', 'submit', { adjustmentValue: '0' })).toEqual([
      'RECON_ADJUSTMENT_REQUIRED',
    ]);
  });

  it('arah selisih qty harus cocok dengan jenis', async () => {
    expect(
      await reasons('draft', 'submit', { qtyActual: '5400', qtyDiff: '400' }),
    ).toEqual(['RECON_QTY_NOT_SHORT']);
    expect(await reasons('draft', 'submit', { reconType: 'lebih' })).toEqual([
      'RECON_QTY_NOT_EXCESS',
    ]);
    expect(
      await reasons('draft', 'submit', { qtyInitial: null, qtyDiff: null }),
    ).toEqual(['RECON_QTY_REQUIRED']);
  });

  it('jenis deposit harus menunjuk Deposit', async () => {
    expect(await reasons('draft', 'submit', { reconType: 'deposit' })).toEqual([
      'RECON_DEPOSIT_REQUIRED',
    ]);
  });

  it('approve/reject hanya saat approval menunggu', async () => {
    expect(await reasons('menunggu_approval', 'approve', {})).toEqual([
      'RECON_APPROVAL_NOT_PENDING',
    ]);
    expect(
      await reasons('menunggu_approval', 'approve', {
        approvalStatus: 'menunggu_setuju',
      }),
    ).toEqual([]);
  });

  it('tidak ada jalan dari draft langsung ke selesai', () => {
    expect(reconciliationMachine.actionsFor('draft')).toEqual(['submit']);
    expect(reconciliationMachine.actionsFor('disetujui')).toEqual(['settle']);
  });

  it('selesai butuh approval, tanggal selesai, dan (jenis uang) transaksi berbukti', async () => {
    expect(await reasons('disetujui', 'settle', {})).toEqual([
      'RECON_NOT_APPROVED',
      'RECON_SETTLEMENT_NOT_RECORDED',
    ]);
    expect(
      await reasons('disetujui', 'settle', {
        reconType: 'refund',
        approvalStatus: 'disetujui',
        settledDate: '2026-12-01',
      }),
    ).toEqual(['RECON_PROOF_REQUIRED']);
    expect(
      await reasons('disetujui', 'settle', {
        reconType: 'refund',
        approvalStatus: 'disetujui',
        settledDate: '2026-12-01',
        hasTransaction: true,
      }),
    ).toEqual([]);
  });
});
