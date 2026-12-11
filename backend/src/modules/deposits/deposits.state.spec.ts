import { DepositCtx, depositMachine } from './deposits.state';

const base: DepositCtx = {
  depositId: BigInt(1),
  amount: '3000000',
  masterPoStatus: 'aktif',
  runningStageCount: 1,
  commitmentCompletedDate: null,
  unpaidInvoiceCount: 0,
  openRequestCount: 0,
  approvalStatus: null,
  hasTransfer: false,
};
const reasons = async (
  state: Parameters<typeof depositMachine.available>[0],
  action: string,
  ctx: Partial<DepositCtx>,
) =>
  (await depositMachine.available(state, { ...base, ...ctx }))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code)
    .sort();

describe('depositMachine', () => {
  it('BR-13: tidak ada transisi dari ditahan ke hak_perusahaan atau penyelesaian_lain', async () => {
    expect(depositMachine.actionsFor('ditahan').sort()).toEqual([
      'mark_ready',
      'start_review',
    ]);
    const targets = async (st: 'diterima' | 'ditahan' | 'siap_kembali') =>
      (await depositMachine.available(st, base)).map((t) => t.to);
    for (const st of ['diterima', 'ditahan', 'siap_kembali'] as const)
      expect(await targets(st)).not.toEqual(
        expect.arrayContaining(['hak_perusahaan']),
      );
  });

  it('BR-12: siap kembali butuh komitmen selesai, semua invoice lunas, dan tak ada permintaan terbuka', async () => {
    expect(await reasons('ditahan', 'mark_ready', {})).toEqual([
      'COMMITMENT_NOT_COMPLETED',
    ]);
    expect(
      await reasons('ditahan', 'mark_ready', {
        commitmentCompletedDate: '2026-12-01',
        unpaidInvoiceCount: 2,
        openRequestCount: 1,
      }),
    ).toEqual(['INVOICES_NOT_PAID', 'INVOICE_REQUESTS_OPEN']);
    expect(
      await reasons('ditahan', 'mark_ready', {
        commitmentCompletedDate: '2026-12-01',
      }),
    ).toEqual([]);
  });

  it('refund butuh persetujuan dan bukti transfer', async () => {
    expect(await reasons('siap_kembali', 'refund', {})).toEqual([
      'REFUND_NOT_APPROVED',
      'REFUND_PROOF_REQUIRED',
    ]);
    expect(
      await reasons('siap_kembali', 'refund', {
        approvalStatus: 'disetujui',
        hasTransfer: true,
      }),
    ).toEqual([]);
  });

  it('hold butuh PO Induk aktif dan PO Parsial berjalan; pemeriksaan hanya untuk PO batal', async () => {
    expect(
      await reasons('diterima', 'hold', {
        masterPoStatus: 'dalam_pembatalan',
        runningStageCount: 0,
      }),
    ).toEqual(['DEPOSIT_NO_RUNNING_STAGE', 'DEPOSIT_PO_NOT_ACTIVE']);
    expect(await reasons('ditahan', 'start_review', {})).toEqual([
      'DEPOSIT_PO_NOT_CANCELLED',
    ]);
    expect(
      await reasons('ditahan', 'start_review', {
        masterPoStatus: 'dalam_pembatalan',
      }),
    ).toEqual([]);
  });

  it('keputusan Direktur menunggu pemeriksaan Legal', async () => {
    expect(
      await reasons('dalam_pemeriksaan', 'decide_forfeit', {
        approvalStatus: 'menunggu_periksa',
      }),
    ).toEqual(['DIRECTOR_DECISION_NOT_READY']);
    expect(
      await reasons('dalam_pemeriksaan', 'decide_forfeit', {
        approvalStatus: 'menunggu_setuju',
      }),
    ).toEqual([]);
  });
});
