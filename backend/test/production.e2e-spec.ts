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
  (b.reasons ?? []).map((r) => r.code);
interface Check {
  id: string;
  code: string;
  isMet: boolean;
  source: string;
  canSetManually: boolean;
  metAt: string | null;
}

/** Kesiapan produksi per item PO (FR-OP-01/02, BR-04, BR-07). */
describe('Kesiapan produksi (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let prisma: PrismaService;
  let cs: Sess, legal: Sess, ops: Sess, dir: Sess, fin: Sess;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    prisma = app.get(PrismaService);
    cs = (await loginAs(app, 'CS')).session;
    legal = (await loginAs(app, 'LEGAL')).session;
    ops = (await loginAs(app, 'OPS')).session;
    dir = (await loginAs(app, 'DIR')).session;
    fin = (await loginAs(app, 'FINANCE')).session;
  });
  afterAll(() => app.close());

  const poTr = (s: Sess, id: string, action: string) =>
    as(app, s).post(`${V}/purchase-orders/${id}/transitions`).send({ action });
  const prTr = (s: Sess, id: string, action: string, note?: string) =>
    as(app, s)
      .post(`${V}/production-records/${id}/transitions`)
      .send({ action, note });
  const getRec = async (id: string, s: Sess = ops) =>
    (await as(app, s).get(`${V}/production-records/${id}`).expect(200)).body;
  const check = (rec: { checks: Check[] }, code: string) =>
    rec.checks.find((c) => c.code === code)!;

  async function activate(poId: string) {
    await poTr(cs, poId, 'submit').expect(200);
    await poTr(legal, poId, 'verify_legal').expect(200);
    await poTr(ops, poId, 'verify_ops').expect(200);
    await poTr(cs, poId, 'verify_ok').expect(200);
    await poTr(dir, poId, 'approve').expect(200);
    await as(app, cs)
      .patch(`${V}/purchase-orders/${poId}`)
      .send({ clientSignedDate: '2026-11-02' })
      .expect(200);
    await f.document(cs, [{ entityType: 'purchase_orders', entityId: poId }]);
    await poTr(cs, poId, 'client_signed').expect(200);
  }

  /** PO Sekaligus aktif dengan satu item (10 pcs × Rp1.000.000). */
  async function activePo(poType: 'sekaligus' | 'induk' = 'sekaligus') {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, 'Produk Produksi');
    const po = (
      await as(app, cs)
        .post(`${V}/purchase-orders`)
        .send({
          poType,
          clientId: client.id,
          items: [
            {
              productId: product.id,
              qtyOrdered: '10',
              uom: 'pcs',
              unitPrice: '1000000',
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    await activate(po.id);
    const item = await prisma.raw.purchaseOrderItem.findFirstOrThrow({
      where: { poId: BigInt(po.id) },
    });
    return { po, product, itemId: String(item.id) };
  }

  async function open(itemId: string) {
    const res = await as(app, ops)
      .post(`${V}/production-records`)
      .send({ poItemId: itemId })
      .expect(201);
    return res.body[0] as { id: string };
  }

  /** Uang muka terbit lalu dibayar penuh dan diverifikasi Finance. */
  async function payDownPayment(poId: string, amount: string, date: string) {
    const req = (
      await as(app, cs)
        .post(`${V}/invoice-requests`)
        .send({ poId, invoiceType: 'uang_muka', amount, billingBasis: 'DP' })
        .expect(201)
    ).body;
    const inv = (
      await as(app, fin)
        .post(`${V}/invoices`)
        .send({ invoiceRequestId: req.id, dueDate: '2027-03-01' })
        .expect(201)
    ).body;
    await as(app, fin)
      .post(`${V}/invoices/${inv.id}/transitions`)
      .send({ action: 'send' })
      .expect(200);
    const proof = await f.document(fin, [], { docType: 'bukti_transfer' });
    const p = (
      await as(app, fin)
        .post(`${V}/payments`)
        .send({
          invoiceId: inv.id,
          amount,
          paymentDate: date,
          proofDocId: proof,
        })
        .expect(201)
    ).body;
    await as(app, fin)
      .post(`${V}/payments/${p.id}/transitions`)
      .send({ action: 'verify' })
      .expect(200);
  }

  const setMet = (
    s: Sess,
    recId: string,
    checkId: string,
    body: Record<string, unknown>,
  ) =>
    as(app, s)
      .put(`${V}/production-records/${recId}/readiness/${checkId}`)
      .send(body);

  it('alur penuh: checklist otomatis + manual → Siap Produksi → deadline 30 HK dari prasyarat terakhir', async () => {
    const { po, product, itemId } = await activePo();
    const rec = await open(itemId);
    let g = await getRec(rec.id);
    conforms(R.productionRecord, g);
    expect(g.status).toBe('menunggu');
    expect(g.checks).toHaveLength(9);
    expect(check(g, 'po_signed')).toMatchObject({
      isMet: true,
      source: 'otomatis',
    });
    expect(check(g, 'bpom_issued').isMet).toBe(false);

    // BR-07: ditolak dengan alasan per prasyarat
    const blocked = await prTr(ops, rec.id, 'mark_ready').expect(422);
    expect(codes(blocked.body).every((c) => c === 'READINESS_ITEM_UNMET')).toBe(
      true,
    );
    expect(codes(blocked.body)).toHaveLength(8);
    expect(JSON.stringify(blocked.body)).toContain('Sampel telah disetujui');

    // prasyarat yang dihitung sistem tidak bisa dicentang manual
    const auto = await setMet(ops, rec.id, check(g, 'bpom_issued').id, {
      met: true,
      metDate: '2026-11-05',
    }).expect(422);
    expect(codes(auto.body)).toEqual(['READINESS_AUTO_ONLY']);

    // fakta modul lain: BPOM terbit, sampel disetujui, uang muka lunas
    const bp = await prisma.raw.bpomNotification.create({
      data: {
        productId: BigInt(product.id),
        status: 'terbit',
        issuedDate: new Date('2026-11-05T00:00:00Z'),
      },
    });
    await prisma.raw.product.update({
      where: { id: BigInt(product.id) },
      data: { sampleStatus: 'disetujui', activeBpomId: bp.id },
    });
    await prisma.raw.sampleIteration.create({
      data: {
        productId: BigInt(product.id),
        iterationNo: 1,
        result: 'disetujui',
        clientResponseDate: new Date('2026-11-03T00:00:00Z'),
      },
    });
    await payDownPayment(po.id, '5000000', '2026-11-10');
    // Kesiapan Kemasan: belum dipilih → belum terpenuhi; setelah Ops unggah gambar dan CS memilih → terpenuhi otomatis
    expect(check(g, 'packaging_selected')).toMatchObject({
      isMet: false,
      source: 'otomatis',
      canSetManually: false,
    });
    await f.packaging(ops, cs, product.id);
    g = (
      await as(app, ops)
        .post(`${V}/production-records/${rec.id}/refresh`)
        .expect(200)
    ).body;
    expect(check(g, 'bpom_issued').isMet).toBe(true);
    expect(check(g, 'packaging_selected').isMet).toBe(true);
    expect(check(g, 'sample_approved').isMet).toBe(true);
    expect(check(g, 'down_payment_received')).toMatchObject({
      isMet: true,
      source: 'otomatis',
    });
    expect(check(g, 'down_payment_received').metAt).toMatch(/^2026-11-10/);

    // manual: bukti wajib, tanggal tidak boleh masa depan
    const docs = check(g, 'production_docs_complete');
    expect(
      codes(
        (
          await setMet(ops, rec.id, docs.id, {
            met: true,
            metDate: '2026-11-12',
          }).expect(422)
        ).body,
      ),
    ).toEqual(['EVIDENCE_REQUIRED']);
    const ev = await f.document(ops, [
      { entityType: 'production_records', entityId: rec.id },
    ]);
    expect(
      codes(
        (
          await setMet(ops, rec.id, docs.id, {
            met: true,
            metDate: '2999-01-01',
            evidenceDocId: ev,
          }).expect(422)
        ).body,
      ),
    ).toEqual(['MET_DATE_IN_FUTURE']);
    expect(
      codes(
        (
          await setMet(ops, rec.id, docs.id, {
            met: true,
            evidenceDocId: ev,
          }).expect(422)
        ).body,
      ),
    ).toEqual(['MET_DATE_REQUIRED']);
    await setMet(ops, rec.id, docs.id, {
      met: true,
      metDate: '2026-11-12',
      evidenceDocId: ev,
    }).expect(200);
    // stok belum ada modulnya: boleh manual
    for (const [code, date] of [
      ['raw_materials_available', '2026-11-20'],
      ['packaging_available', '2026-11-18'],
      ['schedule_set', '2026-11-16'],
    ] as const)
      await setMet(ops, rec.id, check(g, code).id, {
        met: true,
        metDate: date,
      }).expect(200);

    await prTr(ops, rec.id, 'mark_ready').expect(200);
    g = await getRec(rec.id);
    expect(g.status).toBe('siap');
    expect(g.readiness).toBe('siap');
    // ready_at = prasyarat terakhir terpenuhi (20 Nov 2026), bukan waktu klik
    expect(g.readyAt).toMatch(/^2026-11-20/);
    // 30 Hari Kerja setelah 20 Nov 2026 (Jumat), tanpa akhir pekan dan libur: bukan 30 hari kalender
    expect(g.deadline.ruleCode).toBe('DL-02');
    expect(g.deadline.dueDate).toMatch(/^2027-01-0\d/);
    expect(g.targetFinish).toMatch(/^2027-01-0\d/);
    const item = await prisma.raw.purchaseOrderItem.findFirstOrThrow({
      where: { id: BigInt(itemId) },
    });
    expect(item.status).toBe('siap');

    // terkunci setelah siap; kembali ke menunggu wajib bercatatan dan membatalkan deadline
    await setMet(ops, rec.id, docs.id, { met: false }).expect(422);
    await prTr(ops, rec.id, 'revert').expect(422);
    await prTr(ops, rec.id, 'revert', 'Bahan ditolak QC masuk').expect(200);
    g = await getRec(rec.id);
    expect(g.status).toBe('menunggu');
    expect(g.readyAt).toBeNull();
    expect(g.deadline).toBeNull();
    const dls = await prisma.raw.deadline.findMany({
      where: { entityType: 'production_records', entityId: BigInt(rec.id) },
    });
    expect(dls.map((d) => d.status)).toEqual(['dibatalkan']);
    const item2 = await prisma.raw.purchaseOrderItem.findFirstOrThrow({
      where: { id: BigInt(itemId) },
    });
    expect(item2.status).toBe('menunggu');
  });

  it('BR-04: kemasan khusus yang desain/biayanya belum disetujui menghalangi Siap Produksi', async () => {
    const { product, itemId } = await activePo();
    const rec = await open(itemId);
    await prisma.raw.packagingDesign.create({
      data: {
        productId: BigInt(product.id),
        versionNo: 1,
        isCustom: true,
        status: 'disetujui',
        costApproved: false,
      },
    });
    const b = await prTr(ops, rec.id, 'mark_ready').expect(422);
    expect(codes(b.body)).toContain('PACKAGING_NOT_APPROVED');
    const av = (
      await as(app, ops)
        .get(`${V}/production-records/${rec.id}/available-transitions`)
        .expect(200)
    ).body;
    expect(JSON.stringify(av)).toContain('PACKAGING_NOT_APPROVED');
  });

  it('negatif: PO Induk, PO belum aktif, dan duplikat ditolak', async () => {
    const induk = await activePo('induk');
    expect(
      codes(
        (
          await as(app, ops)
            .post(`${V}/production-records`)
            .send({ poItemId: induk.itemId })
            .expect(422)
        ).body,
      ),
    ).toEqual(['PRODUCTION_NOT_FOR_MASTER_PO']);

    const client = await f.client(cs);
    const product = await f.product(cs, client.id, 'Draft');
    const draft = (
      await as(app, cs)
        .post(`${V}/purchase-orders`)
        .send({
          poType: 'sekaligus',
          clientId: client.id,
          items: [
            {
              productId: product.id,
              qtyOrdered: '1',
              uom: 'pcs',
              unitPrice: '1',
            },
          ],
        })
        .expect(201)
    ).body;
    expect(
      codes(
        (
          await as(app, ops)
            .post(`${V}/production-records`)
            .send({ poId: draft.id })
            .expect(422)
        ).body,
      ),
    ).toEqual(['PO_NOT_ACTIVE']);

    const ok = await activePo();
    await open(ok.itemId);
    expect(
      codes(
        (
          await as(app, ops)
            .post(`${V}/production-records`)
            .send({ poItemId: ok.itemId })
            .expect(422)
        ).body,
      ),
    ).toEqual(['PRODUCTION_RECORD_EXISTS']);
    // tepat salah satu dari poItemId / poId
    await as(app, ops).post(`${V}/production-records`).send({}).expect(400);
    await as(app, ops)
      .post(`${V}/production-records`)
      .send({ poItemId: ok.itemId, status: 'siap' })
      .expect(400);
  });

  it('hak akses: Direktur hanya melihat; CS, Legal, Finance ditolak, status tidak bisa dikirim klien', async () => {
    const x = await activePo();
    await as(app, cs)
      .post(`${V}/production-records`)
      .send({ poItemId: x.itemId })
      .expect(403);
    await as(app, fin).get(`${V}/production-records`).expect(403);
    const rec = await open(x.itemId);
    await as(app, dir).get(`${V}/production-records/${rec.id}`).expect(200);
    for (const s of [cs, legal])
      // tanpa aksi pada produksi: modul tidak diberikan
      await as(app, s)
        .get(`${V}/production-records/${rec.id}`)
        .then((r) => expect([403, 404]).toContain(r.status));
    await prTr(cs, rec.id, 'mark_ready').then((r) =>
      expect([403, 404]).toContain(r.status),
    );
    await as(app, cs)
      .put(`${V}/production-records/${rec.id}/readiness/1`)
      .send({ met: true, metDate: '2026-11-01' })
      .then((r) => expect([403, 404]).toContain(r.status));
    const list = (
      await as(app, dir)
        .get(`${V}/production-records?poId=${x.po.id}`)
        .expect(200)
    ).body;
    conforms(R.paginated(R.productionRecord), list);
    expect(list.data).toHaveLength(1);
    const log = (
      await as(app, dir)
        .get(`${V}/activity-logs/entity/production_records/${rec.id}`)
        .expect(200)
    ).body;
    expect(JSON.stringify(log)).toContain('production.created');
  });
});
