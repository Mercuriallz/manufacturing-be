import { INestApplication } from '@nestjs/common';
import { z } from 'zod';
import * as R from '../src/contracts/responses';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
function conforms(schema: z.ZodType, body: unknown) {
  expect(JSON.parse(JSON.stringify(schema.parse(body)))).toEqual(body);
}
const codes = (b: { reasons?: { code: string }[] }) =>
  (b.reasons ?? []).map((r) => r.code).sort();

/** Rekonsiliasi operasional (FR-FN-05, BR-16). */
describe('Rekonsiliasi (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let prisma: PrismaService;
  let cs: Sess, ops: Sess, dir: Sess, fin: Sess, pic: Sess, legal: Sess;
  let poId: string;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    prisma = app.get(PrismaService);
    cs = (await loginAs(app, 'CS')).session;
    ops = (await loginAs(app, 'OPS')).session;
    dir = (await loginAs(app, 'DIR')).session;
    fin = (await loginAs(app, 'FINANCE')).session;
    pic = (await loginAs(app, 'PIC_TEKNIS')).session;
    legal = (await loginAs(app, 'LEGAL')).session;
    const client = await f.client(cs);
    const prod = await f.product(cs, client.id, 'Produk Rekon');
    poId = (
      await as(app, cs)
        .post(`${V}/purchase-orders`)
        .send({
          poType: 'induk',
          clientId: client.id,
          items: [
            {
              productId: prod.id,
              qtyOrdered: '5000',
              uom: 'pcs',
              unitPrice: '1000',
            },
          ],
        })
        .expect(201)
    ).body.id;
  });
  afterAll(() => app.close());

  const tr = (s: Sess, id: string, action: string, note?: string) =>
    as(app, s)
      .post(`${V}/reconciliations/${id}/transitions`)
      .send({ action, note });
  const mk = async (body: object = {}, s: Sess = cs) =>
    (
      await as(app, s)
        .post(`${V}/reconciliations`)
        .send({
          poId,
          reconType: 'kurang',
          calculationBasis: 'Qty aktual 4.600 dari 5.000',
          qtyInitial: '5000',
          qtyActual: '4600',
          adjustmentValue: '400000.00',
          ...body,
        })
        .expect(201)
    ).body;
  const proof = () => f.document(fin, [], { docType: 'bukti_transfer' });
  async function approved(body: object = {}) {
    const r = await mk(body);
    await tr(cs, r.id, 'submit').expect(200);
    await tr(dir, r.id, 'approve').expect(200);
    return r as { id: string };
  }

  it('alur penuh: draft → diajukan → disetujui Direktur → penyelesaian → selesai', async () => {
    const r = await mk();
    conforms(R.reconciliation, r);
    expect(r.status).toBe('draft');
    expect(r.qtyDiff).toBe('-400'); // dihitung sistem
    const av = (
      await as(app, cs)
        .get(`${V}/reconciliations/${r.id}/available-transitions`)
        .expect(200)
    ).body;
    expect(JSON.stringify(av)).toContain('submit');

    await tr(cs, r.id, 'submit').expect(200);
    // pengusul (CS) tidak punya izin setuju; Ops tidak sesuai peran langkah approval
    await tr(cs, r.id, 'approve').expect(403);
    await tr(ops, r.id, 'approve').expect((res) =>
      expect(res.status).toBeGreaterThanOrEqual(400),
    );
    // selesai langsung dari menunggu_approval tidak ada
    await tr(fin, r.id, 'settle').expect((res) =>
      expect(res.status).toBeGreaterThanOrEqual(400),
    );
    await tr(dir, r.id, 'approve').expect(200);

    // belum ada penyelesaian tercatat
    const blocked = await tr(fin, r.id, 'settle').expect(422);
    expect(codes(blocked.body)).toEqual(['RECON_SETTLEMENT_NOT_RECORDED']);

    await as(app, fin)
      .post(`${V}/reconciliations/${r.id}/settlement`)
      .send({ settledDate: '2026-12-01' })
      .expect(200);
    await as(app, fin)
      .post(`${V}/reconciliations/${r.id}/settlement`)
      .send({ settledDate: '2026-12-01' })
      .expect(422);
    await tr(fin, r.id, 'settle').expect(200);
    const done = (
      await as(app, dir).get(`${V}/reconciliations/${r.id}`).expect(200)
    ).body;
    expect(done.status).toBe('selesai');
    expect(done.settledDate).toMatch(/^2026-12-01/);
    expect(done.transactions).toEqual([]); // jenis "kurang" tidak menggerakkan uang
    const log = await prisma.raw.activityLog.count({
      where: {
        entityType: 'reconciliations',
        entityId: BigInt(r.id),
        action: 'reconciliation.settlement_recorded',
      },
    });
    expect(log).toBe(1);
  });

  it('refund: penyelesaian butuh bukti, membuat transaksi keuangan sebesar nilai penyesuaian', async () => {
    const r = await approved({
      reconType: 'refund',
      qtyInitial: null,
      qtyActual: null,
      adjustmentValue: '250000.00',
    });
    await as(app, fin)
      .post(`${V}/reconciliations/${r.id}/settlement`)
      .send({ settledDate: '2026-12-01' })
      .expect(422);
    await as(app, fin)
      .post(`${V}/reconciliations/${r.id}/settlement`)
      .send({ settledDate: '2999-01-01', proofDocId: await proof() })
      .expect(422); // masa depan
    await as(app, fin)
      .post(`${V}/reconciliations/${r.id}/settlement`)
      .send({ settledDate: '2026-12-01', proofDocId: await proof() })
      .expect(200);
    await tr(fin, r.id, 'settle').expect(200);
    const got = (
      await as(app, fin).get(`${V}/reconciliations/${r.id}`).expect(200)
    ).body;
    expect(got.status).toBe('selesai');
    expect(got.transactions).toHaveLength(1);
    expect(got.transactions[0]).toMatchObject({
      txnType: 'refund',
      amount: '250000',
    });
  });

  it('ditolak: tidak bisa diajukan bila data kurang, dan tidak bisa diubah setelah diajukan', async () => {
    const empty = await mk({
      calculationBasis: undefined,
      adjustmentValue: undefined,
    });
    const b = await tr(cs, empty.id, 'submit').expect(422);
    expect(codes(b.body)).toEqual([
      'RECON_ADJUSTMENT_REQUIRED',
      'RECON_BASIS_REQUIRED',
    ]);
    const wrongWay = await mk({ qtyActual: '5400' });
    expect(wrongWay.qtyDiff).toBe('400');
    expect(
      codes((await tr(cs, wrongWay.id, 'submit').expect(422)).body),
    ).toEqual(['RECON_QTY_NOT_SHORT']);

    const r = await mk();
    await tr(cs, r.id, 'submit').expect(200);
    const patch = await as(app, cs)
      .patch(`${V}/reconciliations/${r.id}`)
      .send({ adjustmentValue: '1.00' })
      .expect(422);
    expect(patch.body.code ?? codes(patch.body)[0]).toBeDefined();
  });

  it('penolakan Direktur wajib bercatatan dan mengembalikan ke draft', async () => {
    const r = await mk();
    await tr(cs, r.id, 'submit').expect(200);
    await tr(dir, r.id, 'reject').expect(422); // tanpa catatan
    await tr(dir, r.id, 'reject', 'Hitung ulang').expect(200);
    const got = (
      await as(app, cs).get(`${V}/reconciliations/${r.id}`).expect(200)
    ).body;
    expect(got.status).toBe('draft');
    await as(app, cs)
      .patch(`${V}/reconciliations/${r.id}`)
      .send({ adjustmentValue: '300000.00' })
      .expect(200);
  });

  it('penyelesaian ditolak sebelum disetujui; klien tidak bisa mengirim status/qtyDiff', async () => {
    const r = await mk();
    await as(app, fin)
      .post(`${V}/reconciliations/${r.id}/settlement`)
      .send({ settledDate: '2026-12-01' })
      .expect(422);
    for (const extra of [
      { status: 'selesai' },
      { qtyDiff: '1' },
      { settledDate: '2026-12-01' },
      { approvalRequestId: '1' },
    ])
      await as(app, cs)
        .post(`${V}/reconciliations`)
        .send({
          poId,
          reconType: 'kurang',
          adjustmentValue: '1.00',
          ...extra,
        })
        .expect((res) => expect(res.status).toBe(400));
    // uang bukan angka desimal valid
    await as(app, cs)
      .post(`${V}/reconciliations`)
      .send({ poId, reconType: 'refund', adjustmentValue: 'abc' })
      .expect(400);
  });

  it('Deposit/Batch harus berasal dari PO yang sama', async () => {
    const other = await f.client(cs);
    const prod = await f.product(cs, other.id, 'Produk Lain');
    const otherPo = (
      await as(app, cs)
        .post(`${V}/purchase-orders`)
        .send({
          poType: 'induk',
          clientId: other.id,
          items: [
            { productId: prod.id, qtyOrdered: '1', uom: 'pcs', unitPrice: '1' },
          ],
        })
        .expect(201)
    ).body.id;
    const client = await prisma.raw.purchaseOrder.findFirstOrThrow({
      where: { id: BigInt(otherPo) },
    });
    const dep = await prisma.raw.deposit.create({
      data: { masterPoId: client.id, amount: '100.00', status: 'diterima' },
    });
    const b = await as(app, cs)
      .post(`${V}/reconciliations`)
      .send({
        poId,
        reconType: 'deposit',
        depositId: String(dep.id),
        adjustmentValue: '1.00',
        calculationBasis: 'x',
      })
      .expect(422);
    expect(codes(b.body)).toEqual(['RECON_DEPOSIT_MISMATCH']);
    // deposit milik PO-nya sendiri diterima
    await as(app, cs)
      .post(`${V}/reconciliations`)
      .send({
        poId: otherPo,
        reconType: 'deposit',
        depositId: String(dep.id),
        adjustmentValue: '1.00',
        calculationBasis: 'x',
      })
      .expect(201);
  });

  it('hak akses: PIC Teknis ditolak, Direktur tidak membuat, Legal hanya melihat', async () => {
    await as(app, pic).get(`${V}/reconciliations`).expect(403);
    await as(app, dir)
      .post(`${V}/reconciliations`)
      .send({
        poId,
        reconType: 'kurang',
        adjustmentValue: '1.00',
      })
      .expect(403);
    const r = await mk();
    await as(app, legal).get(`${V}/reconciliations/${r.id}`).expect(200);
    await as(app, legal)
      .patch(`${V}/reconciliations/${r.id}`)
      .send({ adjustmentValue: '2.00' })
      .expect(403);
    const list = (
      await as(app, fin).get(`${V}/reconciliations?poId=${poId}`).expect(200)
    ).body;
    conforms(R.paginated(R.reconciliation), list);
    expect(list.data.length).toBeGreaterThan(0);
  });
});
