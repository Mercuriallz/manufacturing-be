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

/** Batch, QC, dan retained sample (FR-OP-03/04, FR-QC-01/02, BR-07, BR-09). */
describe('Batch dan QC (e2e)', () => {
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
  const bTr = (id: string, action: string, s: Sess = ops, note?: string) =>
    as(app, s)
      .post(`${V}/production-batches/${id}/transitions`)
      .send({ action, note });
  const qTr = (id: string, action: string, note?: string) =>
    as(app, ops)
      .post(`${V}/qc-records/${id}/transitions`)
      .send({ action, note });
  const getBatch = async (id: string) =>
    (await as(app, ops).get(`${V}/production-batches/${id}`).expect(200)).body;
  const patchBatch = (id: string, body: Record<string, unknown>) =>
    as(app, ops).patch(`${V}/production-batches/${id}`).send(body);

  async function activePo() {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, 'Produk Batch');
    const po = (
      await as(app, cs)
        .post(`${V}/purchase-orders`)
        .send({
          poType: 'sekaligus',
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
    return { po, product, itemId: item.id, recId: rec.id };
  }

  const newBatch = (
    recId: string,
    batchNo: string,
    qty: string,
    date?: string,
  ) =>
    as(app, ops)
      .post(`${V}/production-batches`)
      .send({
        productionRecordId: recId,
        batchNo,
        qtyPlanned: qty,
        ...(date && { productionDate: date }),
      });

  it('alur penuh: Batch → produksi → QC (gagal, ulang, lulus) → item lulus; kekurangan qty membuat draft rekonsiliasi', async () => {
    const { product, itemId, recId } = await activePo();
    const tag = String(Date.now()).slice(-6);

    // BR-07: belum siap produksi → Batch tidak bisa dibuat
    const early = await newBatch(recId, `X-${tag}`, '5').expect(422);
    expect(codes(early.body)).toEqual(['PRODUCTION_NOT_READY']);

    // item dinyatakan siap (checklist diuji di production.e2e-spec)
    await prisma.raw.productionRecord.update({
      where: { id: BigInt(recId) },
      data: { status: 'siap', readiness: 'siap' },
    });
    await prisma.raw.purchaseOrderItem.update({
      where: { id: itemId },
      data: { status: 'siap' },
    });
    const rule = await prisma.raw.deadlineRule.findFirstOrThrow({
      where: { code: 'DL-01' },
    });
    const dl1 = await prisma.raw.deadline.create({
      data: {
        ruleId: rule.id,
        entityType: 'products',
        entityId: BigInt(product.id),
        eventDate: new Date('2026-11-01T00:00:00Z'),
        dueDate: new Date('2027-05-01T00:00:00Z'),
      },
    });

    const b1 = (await newBatch(recId, `B1-${tag}`, '6').expect(201)).body;
    conforms(R.productionBatch, b1);
    expect(b1.status).toBe('menunggu');
    // nomor Batch unik
    expect(
      codes((await newBatch(recId, `B1-${tag}`, '2').expect(422)).body),
    ).toEqual(['BATCH_NO_DUPLICATE']);

    // tanggal produksi wajib (BR-05); tidak boleh masa depan
    expect(codes((await bTr(b1.id, 'start').expect(422)).body)).toEqual([
      'PRODUCTION_DATE_REQUIRED',
    ]);
    expect(
      codes(
        (await patchBatch(b1.id, { productionDate: '2999-01-01' }).expect(422))
          .body,
      ),
    ).toEqual(['PRODUCTION_DATE_IN_FUTURE']);
    // qty aktual belum boleh sebelum produksi berjalan
    expect(
      codes((await patchBatch(b1.id, { qtyActual: '5' }).expect(422)).body),
    ).toEqual(['BATCH_RESULT_LOCKED']);
    await patchBatch(b1.id, { productionDate: '2026-12-01' }).expect(200);

    await bTr(b1.id, 'start').expect(200);
    expect((await getBatch(b1.id)).status).toBe('produksi');
    const rec = (
      await as(app, ops).get(`${V}/production-records/${recId}`).expect(200)
    ).body;
    expect(rec.status).toBe('produksi');
    conforms(R.productionRecord, rec);
    expect(
      (
        await prisma.raw.purchaseOrderItem.findFirstOrThrow({
          where: { id: itemId },
        })
      ).status,
    ).toBe('produksi');
    expect(
      (await prisma.raw.deadline.findFirstOrThrow({ where: { id: dl1.id } }))
        .status,
    ).toBe('terpenuhi');
    // rencana terkunci setelah dimulai
    expect(
      codes((await patchBatch(b1.id, { batchNo: 'BARU' }).expect(422)).body),
    ).toEqual(['BATCH_PLAN_LOCKED']);

    // kendala: penyebab wajib, "Lainnya" butuh catatan
    expect(codes((await bTr(b1.id, 'delay').expect(422)).body)).toEqual([
      'DELAY_REASON_REQUIRED',
    ]);
    const reasons = await prisma.raw.delayReason.findMany();
    const plain = reasons.find((r) => !r.requiresNote)!;
    const other = reasons.find((r) => r.requiresNote)!;
    expect(
      codes(
        (
          await as(app, ops)
            .put(`${V}/production-batches/${b1.id}/delay-reason`)
            .send({ delayReasonId: String(other.id) })
            .expect(422)
        ).body,
      ),
    ).toEqual(['DELAY_NOTE_REQUIRED']);
    await as(app, ops)
      .put(`${V}/production-batches/${b1.id}/delay-reason`)
      .send({ delayReasonId: String(plain.id) })
      .expect(200);
    await bTr(b1.id, 'delay').expect(200);
    expect((await getBatch(b1.id)).status).toBe('tertunda');
    await bTr(b1.id, 'resume').expect(200);
    const resumed = await getBatch(b1.id);
    expect(resumed.status).toBe('produksi');
    expect(resumed.delayReasonId).toBeNull();

    // selesai butuh qty aktual
    expect(codes((await bTr(b1.id, 'finish').expect(422)).body)).toEqual([
      'QTY_ACTUAL_REQUIRED',
    ]);
    await patchBatch(b1.id, { qtyActual: '6' }).expect(200);
    await bTr(b1.id, 'finish').expect(200);

    // Batch kedua masih berjalan → produksi belum bisa dinyatakan selesai
    const b2 = (
      await newBatch(recId, `B2-${tag}`, '4', '2026-12-02').expect(201)
    ).body;
    await bTr(b2.id, 'start').expect(200);
    const blocked = await as(app, ops)
      .post(`${V}/production-records/${recId}/transitions`)
      .send({ action: 'finish_production' })
      .expect(422);
    expect(codes(blocked.body)).toEqual(['BATCH_IN_PROGRESS']);
    await patchBatch(b2.id, { qtyActual: '3' }).expect(200);
    await bTr(b2.id, 'finish').expect(200);
    await bTr(b1.id, 'submit_qc').expect(200);
    await bTr(b2.id, 'submit_qc').expect(200);

    // tidak ada kelebihan → persetujuan klien ditolak
    expect(
      codes(
        (
          await as(app, ops)
            .post(`${V}/production-batches/${b1.id}/excess-approval`)
            .send({ evidenceDocId: '1' })
            .expect(422)
        ).body,
      ),
    ).toEqual(['NO_EXCESS']);

    // produksi selesai: aktual 9 < 10 → draft rekonsiliasi kurang (FR-OP-04)
    await as(app, ops)
      .post(`${V}/production-records/${recId}/transitions`)
      .send({ action: 'finish_production' })
      .expect(200);
    const done = (
      await as(app, ops).get(`${V}/production-records/${recId}`).expect(200)
    ).body;
    expect(done.status).toBe('selesai');
    expect(done.quantities).toMatchObject({
      ordered: '10',
      actual: '9',
      shortage: '1',
      excess: '0',
    });
    const recon = await prisma.raw.reconciliation.findMany({
      where: { reconType: 'kurang', batchId: BigInt(b2.id) },
    });
    expect(recon).toHaveLength(1);
    expect(recon[0].status).toBe('draft');
    expect(recon[0].qtyActual?.toString()).toBe('9');

    // QC: Batch 1 lulus hanya dengan tanggal, hasil, dan dokumen
    const qc1 = (await getBatch(b1.id)).qcRecords[0];
    expect(qc1).toMatchObject({ attemptNo: 1, status: 'menunggu' });
    await qTr(qc1.id, 'start').expect(200);
    expect(codes((await qTr(qc1.id, 'pass').expect(422)).body)).toEqual([
      'QC_DATE_REQUIRED',
      'QC_RESULT_REQUIRED',
      'QC_DOC_REQUIRED',
    ]);
    const doc1 = await f.document(ops, [
      { entityType: 'production_batches', entityId: b1.id },
    ]);
    const upd = await as(app, ops)
      .patch(`${V}/qc-records/${qc1.id}`)
      .send({
        qcDate: '2026-12-05',
        result: 'Sesuai spesifikasi',
        resultDocId: doc1,
      })
      .expect(200);
    conforms(R.qcRecord, upd.body);
    await qTr(qc1.id, 'pass').expect(200);
    expect((await getBatch(b1.id)).status).toBe('lulus');
    // terkunci setelah diputuskan
    await as(app, ops)
      .patch(`${V}/qc-records/${qc1.id}`)
      .send({ result: 'ubah' })
      .expect(422);
    expect(
      (await as(app, ops).get(`${V}/production-records/${recId}`).expect(200))
        .body.status,
    ).toBe('selesai');

    // Batch 2 gagal → pemeriksaan ulang (catatan wajib) → percobaan 2 lulus
    const qc2 = (await getBatch(b2.id)).qcRecords[0];
    await qTr(qc2.id, 'start').expect(200);
    await as(app, ops)
      .patch(`${V}/qc-records/${qc2.id}`)
      .send({ qcDate: '2026-12-06', result: 'Viskositas di luar batas' })
      .expect(200);
    await qTr(qc2.id, 'fail').expect(200);
    expect((await getBatch(b2.id)).status).toBe('gagal');
    expect(codes((await qTr(qc2.id, 'recheck').expect(422)).body)).toEqual([
      'QC_RECHECK_NOTE_REQUIRED',
    ]);
    await qTr(qc2.id, 'recheck', 'Reformulasi ringan').expect(200);
    const b2b = await getBatch(b2.id);
    expect(b2b.status).toBe('menunggu_qc');
    expect(
      b2b.qcRecords.map((q: { attemptNo: number }) => q.attemptNo),
    ).toEqual([1, 2]);
    const qc2b = b2b.qcRecords[1];
    await qTr(qc2b.id, 'start').expect(200);
    const doc2 = await f.document(ops, [
      { entityType: 'production_batches', entityId: b2.id },
    ]);
    await as(app, ops)
      .patch(`${V}/qc-records/${qc2b.id}`)
      .send({
        qcDate: '2026-12-09',
        result: 'Lulus uji ulang',
        resultDocId: doc2,
      })
      .expect(200);
    await qTr(qc2b.id, 'pass').expect(200);

    // semua Batch lulus → item PO siap diserahkan (BR-09)
    expect(
      (await as(app, ops).get(`${V}/production-records/${recId}`).expect(200))
        .body.status,
    ).toBe('lulus');
    expect(
      (
        await prisma.raw.purchaseOrderItem.findFirstOrThrow({
          where: { id: itemId },
        })
      ).status,
    ).toBe('siap_serah');

    // retained sample
    const rs = await as(app, ops)
      .post(`${V}/retained-samples`)
      .send({ batchId: b1.id, qty: '0.5', retainUntil: '2999-06-30' })
      .expect(201);
    conforms(R.retainedSample, rs.body);
    expect(
      codes(
        (
          await as(app, ops)
            .post(`${V}/retained-samples`)
            .send({ batchId: b1.id, qty: '1', retainUntil: '2020-01-01' })
            .expect(422)
        ).body,
      ),
    ).toEqual(['RETAIN_UNTIL_PAST']);
    expect(
      codes(
        (
          await as(app, ops)
            .post(`${V}/retained-samples`)
            .send({
              batchId: b1.id,
              qty: '1',
              retainUntil: '2999-06-30',
              locationId: '99999999',
            })
            .expect(422)
        ).body,
      ),
    ).toEqual(['LOCATION_NOT_FOUND']);
    await as(app, ops)
      .patch(`${V}/retained-samples/${rs.body.id}`)
      .send({ qty: '1' })
      .expect(200);

    // daftar + riwayat
    const list = await as(app, ops)
      .get(`${V}/production-batches?productionRecordId=${recId}`)
      .expect(200);
    conforms(R.ProductionBatchPageDto.schema, list.body);
    expect(list.body.data).toHaveLength(2);
    const hist = await as(app, dir)
      .get(`${V}/activity-logs/entity/production_batches/${b1.id}`)
      .expect(200);
    expect(JSON.stringify(hist.body)).toContain('production_batches.start');
  });

  it('Batch tidak dimulai selama bahan BOM kurang; bisa setelah stok diisi, diluluskan, dan dialokasikan', async () => {
    const { product, itemId, recId } = await activePo();
    const tag = String(Date.now()).slice(-6);
    await prisma.raw.productionRecord.update({
      where: { id: BigInt(recId) },
      data: { status: 'siap', readiness: 'siap' },
    });
    const rm = (
      await as(app, ops)
        .post(`${V}/raw-materials`)
        .send({ code: `RM-B${tag}`, name: 'Bahan Batch', uom: 'kg' })
        .expect(201)
    ).body as { id: string };
    await as(app, ops)
      .put(`${V}/products/${product.id}/bom`)
      .send({
        lines: [
          {
            itemType: 'raw_material',
            itemId: rm.id,
            qtyPerUnit: '0.5',
            uom: 'kg',
          },
        ],
      })
      .expect(200);
    const b = (
      await newBatch(recId, `BM-${tag}`, '10', '2026-12-01').expect(201)
    ).body;

    // stok habis: ditolak, pesan menyebut bahan dan kekurangannya; tombol terblokir di available-transitions
    const blocked = await bTr(b.id, 'start').expect(422);
    expect(codes(blocked.body)).toEqual(['MATERIAL_SHORTAGE']);
    expect(JSON.stringify(blocked.body)).toContain(
      `RM-B${tag} Bahan Batch kurang 5 kg`,
    );
    const av = (
      await as(app, ops)
        .get(`${V}/production-batches/${b.id}/available-transitions`)
        .expect(200)
    ).body;
    expect(
      av.transitions.find((t: { action: string }) => t.action === 'start'),
    ).toMatchObject({ allowed: false });

    // stok diisi tetapi belum lulus mutu / belum dialokasikan: tetap ditolak
    const lot = (
      await as(app, ops)
        .post(`${V}/inventory/lots`)
        .send({
          itemType: 'raw_material',
          itemId: rm.id,
          supplierLotNo: `L-${tag}`,
          receivedDate: '2026-12-01',
          qty: '8',
        })
        .expect(201)
    ).body as { id: string };
    expect(codes((await bTr(b.id, 'start').expect(422)).body)).toEqual([
      'MATERIAL_SHORTAGE',
    ]);
    await as(app, ops)
      .post(`${V}/inventory/lots/${lot.id}/transitions`)
      .send({ action: 'release' })
      .expect(200);
    // alokasi sebagian (3 dari 5 kg) → masih kurang 2
    await as(app, ops)
      .post(`${V}/inventory/allocations`)
      .send({ inventoryBatchId: lot.id, poItemId: String(itemId), qty: '3' })
      .expect(201);
    expect(
      JSON.stringify((await bTr(b.id, 'start').expect(422)).body),
    ).toContain('kurang 2 kg');
    // alokasi penuh → boleh mulai
    await as(app, ops)
      .post(`${V}/inventory/allocations`)
      .send({ inventoryBatchId: lot.id, poItemId: String(itemId), qty: '2' })
      .expect(201);
    await bTr(b.id, 'start').expect(200);
  });

  it('retained sample ditolak untuk Batch yang belum selesai diproduksi', async () => {
    const { recId } = await activePo();
    await prisma.raw.productionRecord.update({
      where: { id: BigInt(recId) },
      data: { status: 'siap', readiness: 'siap' },
    });
    const b = (
      await newBatch(recId, `R-${String(Date.now()).slice(-6)}`, '5').expect(
        201,
      )
    ).body;
    expect(
      codes(
        (
          await as(app, ops)
            .post(`${V}/retained-samples`)
            .send({ batchId: b.id, qty: '1', retainUntil: '2999-06-30' })
            .expect(422)
        ).body,
      ),
    ).toEqual(['BATCH_NOT_PRODUCED']);
  });

  it('hak akses: Direktur hanya melihat; CS, Legal, dan Finance tanpa akses', async () => {
    const { recId } = await activePo();
    await prisma.raw.productionRecord.update({
      where: { id: BigInt(recId) },
      data: { status: 'siap', readiness: 'siap' },
    });
    const b = (
      await newBatch(
        recId,
        `P-${String(Date.now()).slice(-6)}`,
        '5',
        '2026-12-01',
      ).expect(201)
    ).body;
    await as(app, dir).get(`${V}/production-batches/${b.id}`).expect(200);
    for (const s of [cs, legal])
      // tanpa aksi pada produksi: modul tidak diberikan
      await as(app, s)
        .get(`${V}/production-batches/${b.id}`)
        .then((r) => expect([403, 404]).toContain(r.status));
    for (const s of [cs, legal, dir]) {
      await as(app, s)
        .post(`${V}/production-batches`)
        .send({ productionRecordId: recId, batchNo: 'ZZ-1', qtyPlanned: '1' })
        .expect(403);
      await bTr(b.id, 'start', s).then((r) =>
        expect([403, 404]).toContain(r.status),
      );
    }
    await as(app, fin).get(`${V}/production-batches`).expect(403);
    await as(app, fin).get(`${V}/qc-records`).expect(403);
    // status mentah tidak diterima
    await patchBatch(b.id, { status: 'lulus' }).expect(400);
  });
});
