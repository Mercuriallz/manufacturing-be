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
const isoDay = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Penyerahan dan BA Serah Terima (FR-DL-01/02, BR-08/09/10, DL-05). */
describe('Penyerahan (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let prisma: PrismaService;
  let cs: Sess, legal: Sess, ops: Sess, dir: Sess, fin: Sess, pic: Sess;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    prisma = app.get(PrismaService);
    cs = (await loginAs(app, 'CS')).session;
    legal = (await loginAs(app, 'LEGAL')).session;
    ops = (await loginAs(app, 'OPS')).session;
    dir = (await loginAs(app, 'DIR')).session;
    fin = (await loginAs(app, 'FINANCE')).session;
    pic = (await loginAs(app, 'PIC_TEKNIS')).session;
  });
  afterAll(() => app.close());

  const poTr = (s: Sess, id: string, action: string) =>
    as(app, s).post(`${V}/purchase-orders/${id}/transitions`).send({ action });
  const dTr = (id: string, action: string, s: Sess = ops) =>
    as(app, s).post(`${V}/deliveries/${id}/transitions`).send({ action });
  const create = (body: object, s: Sess = ops) =>
    as(app, s).post(`${V}/deliveries`).send(body);
  const handover = (id: string, body: object = {}, s: Sess = cs) =>
    as(app, s)
      .post(`${V}/deliveries/${id}/handover`)
      .send({ receiverName: 'Budi', ...body });
  const tag = () => String(Date.now() + Math.random()).replace(/\D/g, '');

  /** PO aktif 100 pcs + satu Batch lulus QC (qty aktual 96) + invoice pelunasan lunas; bagian hulu diuji di spec lain. */
  async function setup(
    over: { paid?: boolean; actual?: string | null; qcPassed?: boolean } = {},
  ) {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, `Produk ${tag()}`);
    const po = (
      await as(app, cs)
        .post(`${V}/purchase-orders`)
        .send({
          poType: 'sekaligus',
          clientId: client.id,
          items: [
            {
              productId: product.id,
              qtyOrdered: '100',
              uom: 'pcs',
              unitPrice: '1000',
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    await poTr(cs, po.id, 'submit').expect(200);
    await poTr(legal, po.id, 'verify_legal').expect(200);
    await poTr(ops, po.id, 'verify_ops').expect(200);
    await poTr(cs, po.id, 'verify_ok').expect(200);
    await poTr(dir, po.id, 'approve').expect(200);
    await as(app, cs)
      .patch(`${V}/purchase-orders/${po.id}`)
      .send({ clientSignedDate: '2026-11-02' })
      .expect(200);
    await f.document(cs, [{ entityType: 'purchase_orders', entityId: po.id }]);
    await poTr(cs, po.id, 'client_signed').expect(200);
    const item = await prisma.raw.purchaseOrderItem.findFirstOrThrow({
      where: { poId: BigInt(po.id) },
    });
    const rec = (
      await as(app, ops)
        .post(`${V}/production-records`)
        .send({ poItemId: String(item.id) })
        .expect(201)
    ).body[0] as { id: string };
    await prisma.raw.productionRecord.update({
      where: { id: BigInt(rec.id) },
      data: { status: 'lulus', readiness: 'siap' },
    });
    await prisma.raw.purchaseOrderItem.update({
      where: { id: item.id },
      data: { status: 'siap_serah' },
    });
    const batch = await prisma.raw.productionBatch.create({
      data: {
        batchNo: `DLV-${tag()}`,
        productionRecordId: BigInt(rec.id),
        productId: BigInt(product.id),
        qtyPlanned: '100',
        qtyActual: over.actual === undefined ? '96' : over.actual,
        status: over.qcPassed === false ? 'menunggu_qc' : 'lulus',
      },
    });
    const invoice = await prisma.raw.invoice.create({
      data: {
        invoiceNo: `INV-DLV-${tag()}`,
        poId: BigInt(po.id),
        clientId: BigInt(client.id),
        invoiceType: 'pelunasan',
        amount: '100000',
        status: over.paid === false ? 'menunggu' : 'lunas',
      },
    });
    return {
      po,
      clientId: client.id,
      itemId: item.id,
      batchId: String(batch.id),
      invoiceId: invoice.id,
    };
  }
  const body = (s: { po: { id: string }; batchId: string }, qty = '96') => ({
    poId: s.po.id,
    method: 'diambil_klien',
    location: 'Gudang A',
    items: [{ batchId: s.batchId, qty }],
  });

  it('alur penuh diambil klien: disiapkan → BA → diterima; item PO diserahkan dan DL-05 dihitung dari tanggal terima', async () => {
    const s = await setup();
    const d = (await create(body(s)).expect(201)).body;
    conforms(R.delivery, d);
    expect(d.status).toBe('disiapkan');
    expect(d.items[0].poItemId).toBe(String(s.itemId)); // item PO diturunkan dari Batch
    expect(d.claimDeadline).toBeNull();

    // tanpa BA tidak bisa diterima
    expect(codes((await dTr(d.id, 'receive').expect(422)).body)).toEqual([
      'HANDOVER_NOT_RECORDED',
    ]);
    // tanggal terima tidak boleh di masa depan; BA wajib
    expect(
      codes(
        (
          await handover(d.id, {
            receivedDate: isoDay(3),
            baDocId: '1',
          }).expect(422)
        ).body,
      ),
    ).toEqual(['RECEIVED_DATE_IN_FUTURE']);
    await handover(d.id, { receivedDate: isoDay(-2) }).expect(400);
    const ba = await f.document(cs, [
      { entityType: 'deliveries', entityId: d.id },
    ]);
    const withBa = (
      await handover(d.id, {
        receivedDate: isoDay(-2),
        baDocId: ba,
      }).expect(200)
    ).body;
    conforms(R.delivery, withBa);
    expect(withBa.handover.receiverName).toBe('Budi');
    expect(withBa.status).toBe('disiapkan'); // status hanya lewat transisi

    await dTr(d.id, 'receive').expect(200);
    const done = (await as(app, ops).get(`${V}/deliveries/${d.id}`)).body;
    conforms(R.delivery, done);
    expect(done.status).toBe('diterima');
    // DL-05: 7 Hari Kalender sejak tanggal terima (bukan tanggal input)
    expect(done.claimDeadline.dueDate.slice(0, 10)).toBe(isoDay(5));

    const item = await prisma.raw.purchaseOrderItem.findFirstOrThrow({
      where: { id: s.itemId },
    });
    expect(item.qtyDelivered.toString()).toBe('96');
    expect(item.status).toBe('diserahkan');
    expect(
      await prisma.raw.notification.count({
        where: { entityType: 'deliveries', entityId: BigInt(d.id) },
      }),
    ).toBeGreaterThan(0);
    // sudah diterima: tidak bisa diubah atau diterima lagi
    await as(app, ops)
      .patch(`${V}/deliveries/${d.id}`)
      .send({ location: 'Lain' })
      .expect(422);
    await dTr(d.id, 'receive').expect(422);
    expect(
      await prisma.raw.activityLog.count({
        where: {
          entityType: 'deliveries',
          entityId: BigInt(d.id),
          action: 'delivery.handover_recorded',
        },
      }),
    ).toBe(1);
  });

  it('dikirim: harus ditandai dikirim lebih dulu sebelum diterima; diambil klien tidak punya status dikirim', async () => {
    const s = await setup();
    const d = (await create({ ...body(s), method: 'dikirim' }).expect(201))
      .body;
    const ba = await f.document(cs, []);
    // BA belum bisa dicatat sebelum dikirim
    expect(
      codes(
        (
          await handover(d.id, {
            receivedDate: isoDay(-1),
            baDocId: ba,
          }).expect(422)
        ).body,
      ),
    ).toEqual(['DELIVERY_NOT_SHIPPED']);
    expect(codes((await dTr(d.id, 'receive').expect(422)).body)).toContain(
      'DELIVERY_NOT_SHIPPED',
    );
    await dTr(d.id, 'ship').expect(200);
    await handover(d.id, { receivedDate: isoDay(-1), baDocId: ba }).expect(200);
    await dTr(d.id, 'receive').expect(200);

    const s2 = await setup();
    const pickup = (await create(body(s2)).expect(201)).body;
    expect(codes((await dTr(pickup.id, 'ship').expect(422)).body)).toEqual([
      'DELIVERY_NOT_SHIPPED_METHOD',
    ]);
  });

  it('BR-09/BR-10: ditolak bila QC belum lulus, qty aktual kosong, atau pelunasan belum terverifikasi', async () => {
    const noQc = await setup({ qcPassed: false });
    expect(codes((await create(body(noQc)).expect(422)).body)).toEqual([
      'BATCH_QC_NOT_PASSED',
    ]);

    const noActual = await setup({ actual: null });
    expect(codes((await create(body(noActual)).expect(422)).body)).toEqual([
      'BATCH_ACTUAL_QTY_MISSING',
    ]);

    const unpaid = await setup({ paid: false });
    expect(codes((await create(body(unpaid)).expect(422)).body)).toEqual([
      'PAYMENT_NOT_VERIFIED',
    ]);

    // tanpa invoice pelunasan sama sekali juga ditolak
    const none = await setup();
    await prisma.raw.invoice.update({
      where: { id: none.invoiceId },
      data: { status: 'batal' },
    });
    expect(codes((await create(body(none)).expect(422)).body)).toEqual([
      'PAYMENT_NOT_VERIFIED',
    ]);

    // semua alasan dikembalikan sekaligus
    const all = await setup({ paid: false, qcPassed: false });
    expect(codes((await create(body(all)).expect(422)).body)).toEqual([
      'BATCH_QC_NOT_PASSED',
      'PAYMENT_NOT_VERIFIED',
    ]);
  });

  it('pelunasan yang berubah setelah disiapkan memblokir penerimaan (guard dicek ulang di transisi)', async () => {
    const s = await setup();
    const d = (await create(body(s)).expect(201)).body;
    const ba = await f.document(cs, []);
    await handover(d.id, { receivedDate: isoDay(-1), baDocId: ba }).expect(200);
    await prisma.raw.invoice.update({
      where: { id: s.invoiceId },
      data: { status: 'sebagian' },
    });
    const av = (
      await as(app, ops).get(`${V}/deliveries/${d.id}/available-transitions`)
    ).body;
    expect(JSON.stringify(av)).toContain('PAYMENT_NOT_VERIFIED');
    expect(codes((await dTr(d.id, 'receive').expect(422)).body)).toEqual([
      'PAYMENT_NOT_VERIFIED',
    ]);
  });

  it('qty: tidak boleh melebihi qty aktual Batch atau qty PO; kelebihan butuh persetujuan klien (BR-08)', async () => {
    const s = await setup({ actual: '120' });
    // 120 > qty aktual? tidak; tetapi 101 > qty PO 100 tanpa persetujuan
    expect(codes((await create(body(s, '101')).expect(422)).body)).toEqual([
      'DELIVERY_EXCEEDS_ORDER_QTY',
    ]);
    expect(codes((await create(body(s, '0')).expect(422)).body)).toEqual([
      'DELIVERY_QTY_INVALID',
    ]);
    expect(codes((await create(body(s, '121')).expect(422)).body)).toEqual([
      'DELIVERY_EXCEEDS_BATCH_QTY',
    ]);

    // persetujuan klien atas kelebihan (BR-08) membuka batas qty PO
    await prisma.raw.productionBatch.update({
      where: { id: BigInt(s.batchId) },
      data: { excessClientApproved: true },
    });
    const ok = (await create(body(s, '110')).expect(201)).body;
    // sisa qty Batch dihitung dari penyerahan yang sudah ada (110 + 11 > 120)
    expect(codes((await create(body(s, '11')).expect(422)).body)).toEqual([
      'DELIVERY_EXCEEDS_BATCH_QTY',
    ]);
    await create(body(s, '10')).expect(201);
    expect(ok.items[0].qty).toBe('110');

    // satu Batch hanya sekali per penyerahan; Batch dari PO lain ditolak
    const dup = await setup();
    expect(
      codes(
        (
          await create({
            ...body(dup),
            items: [
              { batchId: dup.batchId, qty: '1' },
              { batchId: dup.batchId, qty: '2' },
            ],
          }).expect(422)
        ).body,
      ),
    ).toEqual(['DELIVERY_DUPLICATE_BATCH']);
    const other = await setup();
    expect(
      codes(
        (
          await create({
            ...body(dup),
            items: [{ batchId: other.batchId, qty: '1' }],
          }).expect(422)
        ).body,
      ),
    ).toEqual(['DELIVERY_BATCH_MISMATCH']);
  });

  it('penyerahan sebagian: item PO baru "diserahkan" setelah seluruh qty aktual Batch lulus diterima', async () => {
    const s = await setup();
    const ba = await f.document(cs, []);
    const first = (await create(body(s, '40')).expect(201)).body;
    await handover(first.id, {
      receivedDate: isoDay(-1),
      baDocId: ba,
    }).expect(200);
    await dTr(first.id, 'receive').expect(200);
    let item = await prisma.raw.purchaseOrderItem.findFirstOrThrow({
      where: { id: s.itemId },
    });
    expect(item.qtyDelivered.toString()).toBe('40');
    expect(item.status).toBe('siap_serah');

    const second = (await create(body(s, '56')).expect(201)).body;
    await handover(second.id, {
      receivedDate: isoDay(-1),
      baDocId: ba,
    }).expect(200);
    await dTr(second.id, 'receive').expect(200);
    item = await prisma.raw.purchaseOrderItem.findFirstOrThrow({
      where: { id: s.itemId },
    });
    expect(item.qtyDelivered.toString()).toBe('96');
    expect(item.status).toBe('diserahkan');
  });

  it('isi penyerahan hanya bisa diubah saat disiapkan; status mentah tidak diterima', async () => {
    const s = await setup();
    const d = (await create(body(s, '50')).expect(201)).body;
    const upd = (
      await as(app, ops)
        .patch(`${V}/deliveries/${d.id}`)
        .send({
          location: 'Gudang B',
          items: [{ batchId: s.batchId, qty: '60' }],
        })
        .expect(200)
    ).body;
    expect(upd.location).toBe('Gudang B');
    expect(upd.items).toHaveLength(1);
    expect(upd.items[0].qty).toBe('60');
    await as(app, ops)
      .patch(`${V}/deliveries/${d.id}`)
      .send({ status: 'diterima' })
      .expect(400);
    await create({ ...body(s), status: 'diterima' }).expect(400);
    await dTr(d.id, 'selesai').expect(422);
    await dTr(d.id, 'ship').expect(422); // diambil klien

    const s2 = await setup();
    const sent = (await create({ ...body(s2), method: 'dikirim' }).expect(201))
      .body;
    await dTr(sent.id, 'ship').expect(200);
    await as(app, ops)
      .patch(`${V}/deliveries/${sent.id}`)
      .send({ location: 'Lain' })
      .expect(422);
  });

  it('hak akses: Ops dan CS mengelola; Direktur hanya melihat; Legal dan Finance tanpa akses; PIC Teknis tidak punya akses', async () => {
    const s = await setup();
    const d = (await create(body(s), cs).expect(201)).body;
    // Direktur hanya melihat; Legal dan Finance tanpa aksi pada penyerahan sehingga modulnya tidak diberikan
    await as(app, dir).get(`${V}/deliveries/${d.id}`).expect(200);
    for (const sess of [dir, legal, fin]) {
      await create(body(await setup()), sess).expect(403);
      await dTr(d.id, 'receive', sess).then((r) =>
        expect([403, 404]).toContain(r.status),
      );
      await handover(d.id, {}, sess).then((r) =>
        expect([403, 404]).toContain(r.status),
      );
    }
    for (const sess of [legal, fin]) {
      await as(app, sess)
        .get(`${V}/deliveries/${d.id}`)
        .then((r) => expect([403, 404]).toContain(r.status));
      await as(app, sess).get(`${V}/deliveries`).expect(403);
    }
    await as(app, pic).get(`${V}/deliveries`).expect(403);
    await create(body(s), pic).expect(403);
    const list = (await as(app, ops).get(`${V}/deliveries?poId=${s.po.id}`))
      .body;
    conforms(R.paginated(R.delivery), list);
    expect(list.data.map((x: { id: string }) => x.id)).toContain(d.id);
  });
});
