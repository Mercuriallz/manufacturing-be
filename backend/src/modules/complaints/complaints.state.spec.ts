import { ComplaintCtx, complaintMachine } from './complaints.state';

const base: ComplaintCtx = {
  complaintId: BigInt(1),
  type: 'kurang_qty',
  evidenceCount: 0,
  resolution: null,
};
const reasons = async (
  state: Parameters<typeof complaintMachine.available>[0],
  action: string,
  ctx: Partial<ComplaintCtx>,
) =>
  (await complaintMachine.available(state, { ...base, ...ctx }))
    .find((t) => t.action === action)
    ?.reasons.map((r) => r.code)
    .sort();

describe('complaintMachine', () => {
  it('komplain biasa boleh langsung diinvestigasi tanpa bukti', async () => {
    expect(await reasons('baru', 'start', {})).toEqual([]);
  });

  it('BRD §16: cacat tersembunyi butuh bukti sebelum diinvestigasi', async () => {
    expect(
      await reasons('baru', 'start', { type: 'cacat_tersembunyi' }),
    ).toEqual(['COMPLAINT_EVIDENCE_REQUIRED']);
    expect(
      await reasons('baru', 'start', {
        type: 'cacat_tersembunyi',
        evidenceCount: 1,
      }),
    ).toEqual([]);
  });

  it('penyelesaian butuh resolusi', async () => {
    expect(await reasons('investigasi', 'resolve', {})).toEqual([
      'COMPLAINT_RESOLUTION_REQUIRED',
    ]);
    expect(
      await reasons('investigasi', 'resolve', { resolution: '  ' }),
    ).toEqual(['COMPLAINT_RESOLUTION_REQUIRED']);
    expect(
      await reasons('investigasi', 'resolve', { resolution: 'Diganti' }),
    ).toEqual([]);
  });

  it('alur menunggu klien kembali ke investigasi; tidak bisa selesai langsung dari baru', () => {
    expect(complaintMachine.actionsFor('menunggu_klien')).toEqual([
      'client_replied',
      'reject',
    ]);
    expect(complaintMachine.actionsFor('baru')).not.toContain('resolve');
  });

  it('selesai dan ditolak final', () => {
    expect(complaintMachine.actionsFor('selesai')).toEqual([]);
    expect(complaintMachine.actionsFor('ditolak')).toEqual([]);
  });
});
