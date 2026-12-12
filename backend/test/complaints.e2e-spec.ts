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

/** Komplain klien (FR-CP-01, FR-DL-02, DL-05, BRD §16). */
describe('Komplain (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let prisma: PrismaService;
  let cs: Sess, legal: Sess, ops: Sess, dir: Sess, fin: Sess, pic: Sess;
  let csUserId: bigint;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    prisma = app.get(PrismaService);
    const csLogin = await loginAs(app, 'CS');
    cs = csLogin.session;
    csUserId = csLogin.user.id;
    legal = (await loginAs(app, 'LEGAL')).session;
    ops = (await loginAs(app, 'OPS')).session;
    dir = (await loginAs(app, 'DIR')).session;
    fin = (await loginAs(app, 'FINANCE')).session;
    pic = (await loginAs(app, 'PIC_TEKNIS')).session;
  });
  afterAll(() => app.close());

  const poTr = (s: Sess, id: string, action: string) =>
    as(app, s).post(`${V}/purchase-orders/${id}/transitions`).send({ action });
  const tr = (id: string, action: string, s: Sess = ops, note?: string) =>
    as(app, s).post(`${V}/complaints/${id}/transitions`).send({ action, note });
  const create = (body: object, s: Sess = cs) =>
    as(app, s).post(`${V}/complaints`).send(body);
  const tag = () => String(Date.now() + Math.random()).replace(/\D/g, '');

  /**
   * PO aktif + Batch lulus + pelunasan lunas + penyerahan. Bila `receivedDaysAgo` diisi, penyerahan diterima klien pada
   * tanggal itu (DL-05 dihitung dari tanggal terima); bila tidak, penyerahan masih `disiapkan`.
   */
  async function setup(receivedDaysAgo?: number) {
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
        batchNo: `CMP-${tag()}`,
        productionRecordId: BigInt(rec.id),
        productId: BigInt(product.id),
        qtyPlanned: '100',
        qtyActual: '96',
        status: 'lulus',
      },
    });
    await prisma.raw.invoice.create({
      data: {
        invoiceNo: `INV-CMP-${tag()}`,
        poId: BigInt(po.id),
        clientId: BigInt(client.id),
        invoiceType: 'pelunasan',
        amount: '100000',
        status: 'lunas',
      },
    });
    const delivery = (
      await as(app, ops)
        .post(`${V}/deliveries`)
        .send({
          poId: po.id,
          method: 'diambil_klien',
          items: [{ batchId: String(batch.id), qty: '96' }],
        })
        .expect(201)
    ).body as { id: string };
    if (receivedDaysAgo !== undefined) {
      const ba = await f.document(cs, []);
      await as(app, cs)
        .post(`${V}/deliveries/${delivery.id}/handover`)
        .send({
          receivedDate: isoDay(-receivedDaysAgo),
          receiverName: 'Budi',
          baDocId: ba,
        })
        .expect(200);
      await as(app, ops)
        .post(`${V}/deliveries/${delivery.id}/transitions`)
        .send({ action: 'receive' })
        .expect(200);
    }
    return {
      poId: po.id,
      clientId: client.id,
      batchId: String(batch.id),
      deliveryId: delivery.id,
    };
  }
  const body = (
    s: { poId: string; batchId: string; deliveryId: string },
    over: object = {},
  ) => ({
    type: 'kurang_qty',
    reportedDate: isoDay(-1),
    description: 'Isi karton kurang 4 pcs',
    deliveryId: s.deliveryId,
    batchId: s.batchId,
    ...over,
  });

  it('alur penuh: baru → investigasi → menunggu klien → investigasi → selesai; tampil di riwayat Batch', async () => {
    const s = await setup(3);
    const c = (await create(body(s)).expect(201)).body;
    conforms(R.complaint, c);
    expect(c.status).toBe('baru');
    expect(c.ticketNo).toMatch(/^KMP-\d{4}-\d{5}$/);
    expect(c.clientId).toBe(s.clientId); // diturunkan dari PO
    expect(c.poId).toBe(s.poId);
    expect(c.withinClaimWindow).toBe(true);
    expect(c.claimDueDate.slice(0, 10)).toBe(isoDay(4)); // terima -3 hari + 7 hari kalender
    expect(c.isOpen).toBe(true);

    await tr(c.id, 'start').expect(200);
    await tr(c.id, 'ask_client').expect(200);
    await tr(c.id, 'client_replied').expect(200);
    // resolusi wajib sebelum selesai
    expect(codes((await tr(c.id, 'resolve').expect(422)).body)).toEqual([
      'COMPLAINT_RESOLUTION_REQUIRED',
    ]);
    await as(app, ops)
      .patch(`${V}/complaints/${c.id}`)
      .send({ resolution: 'Kekurangan 4 pcs dikirim ulang' })
      .expect(200);
    await tr(c.id, 'resolve').expect(200);
    const done = (await as(app, dir).get(`${V}/complaints/${c.id}`).expect(200))
      .body;
    conforms(R.complaint, done);
    expect(done.status).toBe('selesai');
    expect(done.resolvedDate).not.toBeNull();
    expect(done.isOpen).toBe(false);
    // final: tidak bisa diubah atau dilanjutkan
    await as(app, ops)
      .patch(`${V}/complaints/${c.id}`)
      .send({ description: 'x' })
      .expect(422);
    await tr(c.id, 'start').expect(422);
    // pembuat tiket diberi tahu
    expect(
      await prisma.raw.notification.count({
        where: {
          userId: csUserId,
          entityType: 'complaints',
          entityId: BigInt(c.id),
        },
      }),
    ).toBe(1);
    // FR-CP-01: komplain tampil di riwayat Batch
    const batch = (
      await as(app, ops).get(`${V}/production-batches/${s.batchId}`).expect(200)
    ).body;
    conforms(R.productionBatch, batch);
    expect(batch.complaints.map((x: { id: string }) => x.id)).toEqual([c.id]);
  });

  it('DL-05: dilaporkan setelah batas klaim 7 hari kalender → ditandai di luar batas, tidak ditolak', async () => {
    const s = await setup(10); // terima 10 hari lalu → batas klaim 3 hari lalu
    const late = (
      await create(body(s, { reportedDate: isoDay(-1) })).expect(201)
    ).body;
    expect(late.withinClaimWindow).toBe(false);
    const inTime = (
      await create(body(s, { reportedDate: isoDay(-4) })).expect(201)
    ).body;
    expect(inTime.withinClaimWindow).toBe(true);
    // cacat tersembunyi tidak tunduk pada batas klaim
    const hidden = (
      await create(
        body(s, { type: 'cacat_tersembunyi', reportedDate: isoDay(-1) }),
      ).expect(201)
    ).body;
    expect(hidden.withinClaimWindow).toBe(true);

    const out = (
      await as(app, ops).get(`${V}/complaints?outsideWindow=1&poId=${s.poId}`)
    ).body;
    expect(out.data.map((x: { id: string }) => x.id)).toEqual([late.id]);
    const all = (await as(app, ops).get(`${V}/complaints?poId=${s.poId}`)).body;
    conforms(R.paginated(R.complaint), all);
    expect(all.data).toHaveLength(3);
  });

  it('jenis terlihat ditolak tanpa penyerahan diterima, tanggal tidak masuk akal, atau tautan tidak berkaitan', async () => {
    const s = await setup(3);
    const noDelivery = { ...body(s), deliveryId: undefined };
    expect(codes((await create(noDelivery).expect(422)).body)).toEqual([
      'COMPLAINT_DELIVERY_REQUIRED',
    ]);
    const pending = await setup(); // penyerahan belum diterima
    expect(codes((await create(body(pending)).expect(422)).body)).toEqual([
      'COMPLAINT_DELIVERY_NOT_RECEIVED',
    ]);
    expect(
      codes(
        (await create(body(s, { reportedDate: isoDay(2) })).expect(422)).body,
      ),
    ).toEqual(['REPORTED_DATE_IN_FUTURE']);
    expect(
      codes(
        (await create(body(s, { reportedDate: isoDay(-9) })).expect(422)).body,
      ),
    ).toEqual(['COMPLAINT_BEFORE_RECEIVED']);

    const other = await setup(3);
    expect(
      codes(
        (await create(body(s, { batchId: other.batchId })).expect(422)).body,
      ),
    ).toEqual(['COMPLAINT_LINK_MISMATCH']);
    expect(
      codes((await create(body(s, { poId: other.poId })).expect(422)).body),
    ).toEqual(['COMPLAINT_LINK_MISMATCH']);
  });

  it('tanpa PO hanya jenis "lainnya" dan wajib menyebut klien; status mentah ditolak', async () => {
    const s = await setup(3);
    const base = {
      reportedDate: isoDay(-1),
      description: 'Permintaan tambahan label',
    };
    expect(
      codes(
        (await create({ ...base, type: 'cacat_tersembunyi' }).expect(422)).body,
      ),
    ).toEqual(['COMPLAINT_PO_REQUIRED']);
    expect(
      codes((await create({ ...base, type: 'lainnya' }).expect(422)).body),
    ).toEqual(['COMPLAINT_CLIENT_REQUIRED']);
    const ok = (
      await create({ ...base, type: 'lainnya', clientId: s.clientId }).expect(
        201,
      )
    ).body;
    expect(ok.poId).toBeNull();
    expect(ok.withinClaimWindow).toBe(true);
    await create({ ...body(s), status: 'selesai' }).expect(400);
    await create({ ...body(s), withinClaimWindow: false }).expect(400);
    await create({ ...body(s), description: '' }).expect(400);
  });

  it('cacat tersembunyi butuh bukti sebelum diinvestigasi; penolakan butuh alasan', async () => {
    const s = await setup(3);
    const c = (await create(body(s, { type: 'cacat_tersembunyi' })).expect(201))
      .body;
    expect(codes((await tr(c.id, 'start').expect(422)).body)).toEqual([
      'COMPLAINT_EVIDENCE_REQUIRED',
    ]);
    await f.document(cs, [{ entityType: 'complaints', entityId: c.id }]);
    await tr(c.id, 'start').expect(200);

    // selesai langsung dari baru tidak ada; ditolak butuh alasan
    const d = (await create(body(s)).expect(201)).body;
    await tr(d.id, 'resolve').expect(422);
    expect(codes((await tr(d.id, 'reject').expect(422)).body)).toEqual([
      'NOTE_REQUIRED',
    ]);
    await tr(d.id, 'reject', ops, 'Di luar cakupan perjanjian').expect(200);
    const rejected = (await as(app, ops).get(`${V}/complaints/${d.id}`)).body;
    expect(rejected.status).toBe('ditolak');
    expect(rejected.resolution).toBe('Di luar cakupan perjanjian');
    expect(rejected.resolvedDate).not.toBeNull();
    await tr(d.id, 'start').expect(422);
  });

  it('nomor tiket berurutan dan unik; Ops diberi tahu saat komplain baru', async () => {
    const s = await setup(3);
    const a = (await create(body(s)).expect(201)).body;
    const b = (await create(body(s)).expect(201)).body;
    expect(a.ticketNo).not.toBe(b.ticketNo);
    expect(Number(b.ticketNo.slice(-5))).toBe(Number(a.ticketNo.slice(-5)) + 1);
    expect(
      await prisma.raw.notification.count({
        where: { entityType: 'complaints', entityId: BigInt(a.id) },
      }),
    ).toBeGreaterThan(0);
    expect(
      await prisma.raw.activityLog.count({
        where: {
          entityType: 'complaints',
          entityId: BigInt(a.id),
          action: 'complaint.created',
        },
      }),
    ).toBe(1);
  });

  it('hak akses: CS dan Ops mengelola; Direktur hanya melihat; Legal, Finance, dan PIC Teknis tanpa akses', async () => {
    const s = await setup(3);
    const c = (await create(body(s), ops).expect(201)).body;
    await as(app, dir).get(`${V}/complaints/${c.id}`).expect(200);
    await as(app, legal)
      .get(`${V}/complaints/${c.id}`)
      .then((r) => expect([403, 404]).toContain(r.status)); // Legal tanpa aksi pada komplain: modul tidak diberikan
    for (const sess of [dir, legal]) {
      await create(body(s), sess).expect(403);
      await tr(c.id, 'start', sess).then((r) =>
        expect([403, 404]).toContain(r.status),
      );
      await as(app, sess)
        .patch(`${V}/complaints/${c.id}`)
        .send({ description: 'x' })
        .then((r) => expect([403, 404]).toContain(r.status));
    }
    await as(app, fin).get(`${V}/complaints`).expect(403);
    await create(body(s), fin).expect(403);
    // PIC Teknis tidak punya aksi pada komplain: modul tidak diberikan
    await as(app, pic).get(`${V}/complaints`).expect(403);
    await create(body(s), pic).expect(403);
    await as(app, pic).get(`${V}/complaints/${c.id}`).expect(403);
  });
});
