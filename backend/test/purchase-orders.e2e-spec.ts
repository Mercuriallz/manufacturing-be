import { INestApplication } from '@nestjs/common';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, http, loginAs } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
interface Po {
  id: string;
  poNo: string;
  status: string;
  totalValue: string;
  dpPct: string | null;
  depositPct: string | null;
  frozen: boolean;
  purchaseOrderItemsByPo: {
    id: string;
    status: string;
    productId: string;
    subtotal: string | null;
  }[];
  productionStagesByMasterPo: {
    id: string;
    stageNo: number;
    status: string;
    partialPoId: string | null;
  }[];
}
const codes = (body: { reasons?: { code: string }[] }) =>
  (body.reasons ?? []).map((r) => r.code).sort();

/** Purchase Order (FR-PO-01..06, BR-06, BR-14, BR-16): jenis, item, Induk/Parsial, verifikasi, approval, TTD klien. */
describe('Purchase Order (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let cs: Sess, legal: Sess, ops: Sess, dir: Sess, fin: Sess, pic: Sess;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    cs = (await loginAs(app, 'CS')).session;
    legal = (await loginAs(app, 'LEGAL')).session;
    ops = (await loginAs(app, 'OPS')).session;
    dir = (await loginAs(app, 'DIR')).session;
    fin = (await loginAs(app, 'FINANCE')).session;
    pic = (await loginAs(app, 'PIC_TEKNIS')).session;
  });
  afterAll(() => app.close());

  const tr = (s: Sess, id: string, action: string, note?: string) =>
    as(app, s)
      .post(`${V}/purchase-orders/${id}/transitions`)
      .send({ action, note });
  const getPo = async (id: string) =>
    (await as(app, dir).get(`${V}/purchase-orders/${id}`).expect(200))
      .body as Po;
  const mkPo = (body: object) =>
    as(app, cs).post(`${V}/purchase-orders`).send(body);

  async function setup() {
    const client = await f.client(cs);
    const a = await f.product(cs, client.id, 'Produk A');
    const b = await f.product(cs, client.id, 'Produk B');
    return { client, a, b };
  }
  const item = (productId: string, qty: string, price = '10000.00') => ({
    productId,
    qtyOrdered: qty,
    uom: 'pcs',
    unitPrice: price,
  });

  /** Dorong PO draft sampai aktif lewat seluruh jalur resmi. */
  async function activate(id: string, clientId: string) {
    await tr(cs, id, 'submit').expect(200);
    await tr(legal, id, 'verify_legal').expect(200);
    await tr(ops, id, 'verify_ops').expect(200);
    await tr(cs, id, 'verify_ok').expect(200);
    await tr(dir, id, 'approve').expect(200);
    await as(app, cs)
      .patch(`${V}/purchase-orders/${id}`)
      .send({ clientSignedDate: '2027-02-01' })
      .expect(200);
    await f.document(cs, [{ entityType: 'purchase_orders', entityId: id }]);
    await tr(cs, id, 'client_signed').expect(200);
    void clientId;
  }

  it('FR-PO-02: satu PO banyak item, total dihitung sistem sebagai desimal, default DP dari konfigurasi', async () => {
    const { client, a, b } = await setup();
    const po = (
      await mkPo({
        poType: 'sekaligus',
        clientId: client.id,
        items: [item(a.id, '5000', '10000.50'), item(b.id, '3000', '20000')],
      }).expect(201)
    ).body as Po;
    expect(po.status).toBe('draft');
    expect(po.poNo).toMatch(/^PO-\d{5}$/);
    expect(po.dpPct).toBe('50');
    expect(po.depositPct).toBeNull();
    expect(po.totalValue).toBe('110002500'); // 5000 × 10000.50 + 3000 × 20000
    expect(po.purchaseOrderItemsByPo).toHaveLength(2);
    expect(po.purchaseOrderItemsByPo.map((i) => i.status)).toEqual([
      'menunggu',
      'menunggu',
    ]);
    // item ditambah/diubah/dihapus selama draft, total mengikuti
    const added = (
      await as(app, cs)
        .post(`${V}/purchase-orders/${po.id}/items`)
        .send(item(a.id, '10', '1.5'))
        .expect(201)
    ).body;
    expect((await getPo(po.id)).totalValue).toBe('110002515');
    await as(app, cs)
      .patch(`${V}/purchase-orders/${po.id}/items/${added.id}`)
      .send({ qtyOrdered: '20' })
      .expect(200);
    expect((await getPo(po.id)).totalValue).toBe('110002530');
    await as(app, cs)
      .delete(`${V}/purchase-orders/${po.id}/items/${added.id}`)
      .expect(204);
    expect((await getPo(po.id)).totalValue).toBe('110002500');
    // Induk membawa Deposit default
    const induk = (
      await mkPo({
        poType: 'induk',
        clientId: client.id,
        items: [item(a.id, '1000')],
      }).expect(201)
    ).body as Po;
    expect(induk.depositPct).toBe('30');
    expect(induk.dpPct).toBeNull();
  });

  it('NEGATIF pembuatan: Parsial tanpa Induk, qty bukan string, jenis tanpa item, produk klien lain', async () => {
    const { client, a } = await setup();
    const other = await setup();
    const noParent = await mkPo({
      poType: 'parsial',
      clientId: client.id,
      items: [item(a.id, '1')],
    });
    expect(noParent.status).toBe(422);
    expect(noParent.body.code).toBe('PARENT_PO_REQUIRED');
    expect(
      (
        await mkPo({
          poType: 'sekaligus',
          clientId: client.id,
          parentPoId: '1',
          items: [item(a.id, '1')],
        })
      ).body.code,
    ).toBe('PARENT_PO_NOT_ALLOWED');
    expect(
      (
        await mkPo({
          poType: 'bpom',
          clientId: client.id,
          items: [item(a.id, '1')],
        })
      ).body.code,
    ).toBe('PO_ITEMS_NOT_ALLOWED');
    expect(
      (await mkPo({ poType: 'desain', clientId: client.id })).body.code,
    ).toBe('PO_TOTAL_REQUIRED');
    expect(
      (
        await mkPo({
          poType: 'sekaligus',
          clientId: client.id,
          items: [item(other.a.id, '1')],
        })
      ).body.code,
    ).toBe('PRODUCT_INVALID');
    // aturan emas #9: angka bukan string ditolak
    expect(
      (
        await mkPo({
          poType: 'sekaligus',
          clientId: client.id,
          items: [{ productId: a.id, qtyOrdered: 5000, uom: 'pcs' }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await mkPo({
          poType: 'sekaligus',
          clientId: client.id,
          items: [item(a.id, '0')],
        })
      ).status,
    ).toBe(400); // qty harus > 0
  });

  it('PO bpom/desain berisi nilai total saja', async () => {
    const { client } = await setup();
    const po = (
      await mkPo({
        poType: 'bpom',
        clientId: client.id,
        totalValue: '15000000',
      }).expect(201)
    ).body as Po;
    expect(po.totalValue).toBe('15000000');
    const bad = await as(app, cs)
      .patch(`${V}/purchase-orders/${po.id}`)
      .send({ totalValue: '20000000.50' })
      .expect(200);
    expect(bad.body.totalValue).toBe('20000000.5');
  });

  it('jalur lengkap: ajukan → verifikasi Legal & Ops → approval Direktur → TTD klien → aktif, dengan semua penolakan di tengahnya', async () => {
    const { client, a } = await setup();
    const po = (
      await mkPo({
        poType: 'sekaligus',
        clientId: client.id,
        items: [item(a.id, '5000')],
      }).expect(201)
    ).body as Po;

    // draft: ajukan butuh item berharga
    const empty = (
      await mkPo({ poType: 'sekaligus', clientId: client.id }).expect(201)
    ).body as Po;
    expect(codes((await tr(cs, empty.id, 'submit')).body)).toEqual([
      'PO_ITEMS_REQUIRED',
      'PO_TOTAL_REQUIRED',
    ]);
    const unpriced = (
      await mkPo({
        poType: 'sekaligus',
        clientId: client.id,
        items: [{ productId: a.id, qtyOrdered: '10', uom: 'pcs' }],
      }).expect(201)
    ).body as Po;
    expect(codes((await tr(cs, unpriced.id, 'submit')).body)).toContain(
      'PO_ITEM_PRICE_REQUIRED',
    );
    // aksi yang bukan miliknya
    expect((await tr(legal, po.id, 'submit')).status).toBe(403);
    await tr(cs, po.id, 'submit').expect(200);
    expect((await getPo(po.id)).status).toBe('verifikasi');

    // terkunci selama verifikasi
    const locked = await as(app, cs)
      .patch(`${V}/purchase-orders/${po.id}`)
      .send({ paymentTerms: 'x' });
    expect(locked.status).toBe(422);
    expect(locked.body.code).toBe('PO_LOCKED');
    expect(
      (
        await as(app, cs)
          .post(`${V}/purchase-orders/${po.id}/items`)
          .send(item(a.id, '1'))
      ).body.code,
    ).toBe('PO_LOCKED');

    // FR-PO-05: belum ke approval sebelum verifikasi yang diwajibkan selesai
    const early = await tr(cs, po.id, 'verify_ok');
    expect(early.status).toBe(422);
    expect(codes(early.body)).toEqual([
      'LEGAL_VERIFICATION_PENDING',
      'OPS_VERIFICATION_PENDING',
    ]);
    // hanya pemilik perannya yang memverifikasi
    expect((await tr(cs, po.id, 'verify_legal')).status).toBe(403);
    expect((await tr(ops, po.id, 'verify_legal')).status).toBe(403);
    expect((await tr(legal, po.id, 'verify_ops')).status).toBe(403);
    await tr(legal, po.id, 'verify_legal').expect(200);
    expect(codes((await tr(legal, po.id, 'verify_legal')).body)).toEqual([
      'LEGAL_ALREADY_VERIFIED',
    ]);
    expect(codes((await tr(cs, po.id, 'verify_ok')).body)).toEqual([
      'OPS_VERIFICATION_PENDING',
    ]);
    await tr(ops, po.id, 'verify_ops').expect(200);
    const v = (await getPo(po.id)) as Po & {
      verifications: { legal: { byName: string }; ops: { byName: string } };
    };
    expect(v.verifications.legal.byName).toBeTruthy();
    expect(v.verifications.ops.byName).toBeTruthy();

    // ke approval: hanya CS (pengusul) yang mengirim
    expect((await tr(dir, po.id, 'verify_ok')).status).toBe(403);
    await tr(cs, po.id, 'verify_ok').expect(200);
    expect((await getPo(po.id)).status).toBe('menunggu_approval');

    // muncul di Approval Inbox Direktur
    const inbox = (
      await as(app, dir)
        .get(
          `${V}/approvals?scope=actionable&entityType=purchase_orders&entityId=${po.id}`,
        )
        .expect(200)
    ).body.data;
    expect(inbox).toHaveLength(1);
    expect(inbox[0].entityLabel).toContain(po.poNo);
    expect(inbox[0].transactionType).toBe('po');

    // BR-16 / FR-AP-02: pengusul, pemeriksa, dan peran tanpa wewenang tidak bisa menyetujui
    expect((await tr(cs, po.id, 'approve')).status).toBe(403);
    expect((await tr(legal, po.id, 'approve')).status).toBe(403);
    const checker = await tr(ops, po.id, 'approve'); // Ops berhak approve secara matriks, tetapi ia pemeriksa PO ini
    expect(checker.status).toBe(422);
    expect(checker.body.code).toBe('CHECKER_CANNOT_APPROVE');
    expect([403, 404]).toContain((await tr(fin, po.id, 'approve')).status); // Finance tanpa modul PO
    expect((await getPo(po.id)).status).toBe('menunggu_approval');
    await tr(dir, po.id, 'approve').expect(200);
    const approved = await getPo(po.id);
    expect(approved.status).toBe('menunggu_ttd_klien');

    // FR-PO-06: aktif butuh TTD klien (tanggal + dokumen)
    const blocked = await tr(cs, po.id, 'client_signed');
    expect(blocked.status).toBe(422);
    expect(codes(blocked.body)).toEqual([
      'CLIENT_SIGNED_DATE_REQUIRED',
      'SIGNED_PO_DOCUMENT_REQUIRED',
    ]);
    // setelah disetujui hanya tanggal TTD yang boleh diisi
    expect(
      (
        await as(app, cs)
          .patch(`${V}/purchase-orders/${po.id}`)
          .send({ paymentTerms: 'x' })
      ).body.code,
    ).toBe('PO_LOCKED');
    await as(app, cs)
      .patch(`${V}/purchase-orders/${po.id}`)
      .send({ clientSignedDate: '2027-02-01' })
      .expect(200);
    expect(codes((await tr(cs, po.id, 'client_signed')).body)).toEqual([
      'SIGNED_PO_DOCUMENT_REQUIRED',
    ]);
    await f.document(cs, [{ entityType: 'purchase_orders', entityId: po.id }]);
    await tr(cs, po.id, 'client_signed').expect(200);
    expect((await getPo(po.id)).status).toBe('aktif');

    // semua langkah tercatat di riwayat
    const hist = await as(app, cs)
      .get(`${V}/activity-logs/entity/purchase_orders/${po.id}`)
      .expect(200);
    const actions = (hist.body.data as { action: string }[]).map(
      (h) => h.action,
    );
    for (const x of [
      'purchase_orders.submit',
      'purchase_orders.verify_legal',
      'purchase_orders.verify_ops',
      'purchase_orders.verify_ok',
      'purchase_orders.approve',
      'purchase_orders.client_signed',
    ])
      expect(actions).toContain(x);
    // item belum diserahkan → belum bisa selesai
    expect(codes((await tr(cs, po.id, 'complete')).body)).toEqual([
      'ITEMS_NOT_DELIVERED',
    ]);
  });

  it('revisi: permintaan revisi wajib beralasan, PO kembali draft dan verifikasi lama gugur; penolakan membatalkan PO', async () => {
    const { client, a } = await setup();
    const po = (
      await mkPo({
        poType: 'sekaligus',
        clientId: client.id,
        items: [item(a.id, '100')],
      }).expect(201)
    ).body as Po;
    await tr(cs, po.id, 'submit').expect(200);
    await tr(legal, po.id, 'verify_legal').expect(200);
    expect(codes((await tr(legal, po.id, 'request_revision')).body)).toEqual([
      'NOTE_REQUIRED',
    ]);
    await tr(
      legal,
      po.id,
      'request_revision',
      'Harga tidak sesuai pasal 4',
    ).expect(200);
    const back = (await getPo(po.id)) as Po & {
      verifications: { legal: unknown };
    };
    expect(back.status).toBe('draft');
    expect(back.verifications.legal).toBeNull();
    // bisa diedit lagi, diajukan ulang, lalu direvisi oleh Direktur saat approval
    await as(app, cs)
      .patch(`${V}/purchase-orders/${po.id}`)
      .send({ paymentTerms: 'Net 14' })
      .expect(200);
    await tr(cs, po.id, 'submit').expect(200);
    await tr(legal, po.id, 'verify_legal').expect(200);
    await tr(ops, po.id, 'verify_ops').expect(200);
    await tr(cs, po.id, 'verify_ok').expect(200);
    expect(codes((await tr(dir, po.id, 'request_revision')).body)).toEqual([
      'NOTE_REQUIRED',
    ]);
    await tr(
      dir,
      po.id,
      'request_revision',
      'Tambah jaminan pembayaran',
    ).expect(200);
    expect((await getPo(po.id)).status).toBe('draft');
    // ajukan lagi → approval baru; ditolak → batal
    await tr(cs, po.id, 'submit').expect(200);
    await tr(legal, po.id, 'verify_legal').expect(200);
    await tr(ops, po.id, 'verify_ops').expect(200);
    await tr(cs, po.id, 'verify_ok').expect(200);
    expect(codes((await tr(dir, po.id, 'reject')).body)).toEqual([
      'NOTE_REQUIRED',
    ]);
    await tr(dir, po.id, 'reject', 'Klien tidak lolos penilaian kredit').expect(
      200,
    );
    expect((await getPo(po.id)).status).toBe('batal');
    // status akhir tidak punya transisi lagi
    expect((await tr(cs, po.id, 'submit')).status).toBe(422);
    // draft yang tidak jadi diajukan dapat dibatalkan
    const d2 = (
      await mkPo({
        poType: 'sekaligus',
        clientId: client.id,
        items: [item(a.id, '1')],
      }).expect(201)
    ).body as Po;
    await tr(cs, d2.id, 'cancel').expect(200);
    expect((await getPo(d2.id)).status).toBe('batal');
  });

  it('FR-PO-03/04, BR-06: PO Induk, rencana 4 tahap × 5.000 pcs, PO Parsial mengurangi sisa komitmen dan tidak boleh melebihinya', async () => {
    const { client, a, b } = await setup();
    const induk = (
      await mkPo({
        poType: 'induk',
        clientId: client.id,
        items: [item(a.id, '20000')],
      }).expect(201)
    ).body as Po;
    // Induk belum aktif: Parsial ditolak
    const early = await mkPo({
      poType: 'parsial',
      clientId: client.id,
      parentPoId: induk.id,
      items: [item(a.id, '5000')],
    });
    expect(early.status).toBe(422);
    expect(early.body.code).toBe('PARENT_NOT_ACTIVE');
    // rencana tahap: 4 × 5.000, tahap ke-5 melebihi komitmen, nomor tahap unik
    for (const n of [1, 2, 3, 4])
      await as(app, cs)
        .post(`${V}/purchase-orders/${induk.id}/stages`)
        .send({
          stageNo: n,
          plannedQty: '5000',
          plannedDate: `2027-0${n + 2}-01`,
        })
        .expect(201);
    const over = await as(app, cs)
      .post(`${V}/purchase-orders/${induk.id}/stages`)
      .send({ stageNo: 5, plannedQty: '1' });
    expect(over.status).toBe(422);
    expect(over.body.code).toBe('STAGE_PLAN_EXCEEDS_COMMITMENT');
    expect(
      (
        await as(app, cs)
          .post(`${V}/purchase-orders/${induk.id}/stages`)
          .send({ stageNo: 1, plannedQty: '1' })
      ).body.code,
    ).toBe('STAGE_EXISTS');
    // hanya Induk yang punya tahap
    const sek = (
      await mkPo({
        poType: 'sekaligus',
        clientId: client.id,
        items: [item(a.id, '1')],
      }).expect(201)
    ).body as Po;
    expect(
      (
        await as(app, cs)
          .post(`${V}/purchase-orders/${sek.id}/stages`)
          .send({ stageNo: 1, plannedQty: '1' })
      ).body.code,
    ).toBe('NOT_MASTER_PO');

    await activate(induk.id, client.id);
    const commit = async () =>
      (
        await as(app, cs)
          .get(`${V}/purchase-orders/${induk.id}/commitment`)
          .expect(200)
      ).body;
    expect((await commit()).totals).toEqual({
      ordered: '20000',
      allocated: '0',
      remaining: '20000',
    });

    // tahap 1: 5.000 → sisa 15.000
    const p1 = (
      await mkPo({
        poType: 'parsial',
        clientId: client.id,
        parentPoId: induk.id,
        stageNo: 1,
        items: [item(a.id, '5000')],
      }).expect(201)
    ).body as Po;
    expect(p1.status).toBe('draft');
    expect((await commit()).totals.remaining).toBe('15000');
    const full = await getPo(induk.id);
    expect(
      full.productionStagesByMasterPo.find((s) => s.stageNo === 1),
    ).toMatchObject({ status: 'po_dibuat', partialPoId: p1.id });
    // tahap yang sama tidak bisa dipakai dua kali
    expect(
      (
        await mkPo({
          poType: 'parsial',
          clientId: client.id,
          parentPoId: induk.id,
          stageNo: 1,
          items: [item(a.id, '1')],
        })
      ).body.code,
    ).toBe('STAGE_NOT_AVAILABLE');
    expect(
      (
        await mkPo({
          poType: 'parsial',
          clientId: client.id,
          parentPoId: induk.id,
          stageNo: 9,
          items: [item(a.id, '1')],
        })
      ).body.code,
    ).toBe('STAGE_NOT_FOUND');
    // melebihi sisa komitmen / produk di luar komitmen / Induk yang salah
    const exceed = await mkPo({
      poType: 'parsial',
      clientId: client.id,
      parentPoId: induk.id,
      items: [item(a.id, '15001')],
    });
    expect(exceed.status).toBe(422);
    expect(exceed.body.code).toBe('COMMITMENT_EXCEEDED');
    expect(
      (
        await mkPo({
          poType: 'parsial',
          clientId: client.id,
          parentPoId: induk.id,
          items: [item(b.id, '1')],
        })
      ).body.code,
    ).toBe('PARENT_ITEM_REQUIRED');
    expect(
      (
        await mkPo({
          poType: 'parsial',
          clientId: client.id,
          parentPoId: sek.id,
          items: [item(a.id, '1')],
        })
      ).body.code,
    ).toBe('PARENT_NOT_MASTER');
    const alien = await setup();
    expect(
      (
        await mkPo({
          poType: 'parsial',
          clientId: alien.client.id,
          parentPoId: induk.id,
          items: [item(alien.a.id, '1')],
        })
      ).body.code,
    ).toBe('PARENT_CLIENT_MISMATCH');
    // mengubah qty item Parsial juga diperiksa terhadap komitmen
    const itemId = p1.purchaseOrderItemsByPo[0].id;
    expect(
      (
        await as(app, cs)
          .patch(`${V}/purchase-orders/${p1.id}/items/${itemId}`)
          .send({ qtyOrdered: '20001' })
      ).body.code,
    ).toBe('COMMITMENT_EXCEEDED');
    await as(app, cs)
      .patch(`${V}/purchase-orders/${p1.id}/items/${itemId}`)
      .send({ qtyOrdered: '20000' })
      .expect(200);
    expect((await commit()).totals.remaining).toBe('0');
    await as(app, cs)
      .patch(`${V}/purchase-orders/${p1.id}/items/${itemId}`)
      .send({ qtyOrdered: '5000' })
      .expect(200);

    // Parsial yang dibatalkan mengembalikan komitmen dan tahapnya
    const p2 = (
      await mkPo({
        poType: 'parsial',
        clientId: client.id,
        parentPoId: induk.id,
        stageNo: 2,
        items: [item(a.id, '5000')],
      }).expect(201)
    ).body as Po;
    expect((await commit()).totals.remaining).toBe('10000');
    await tr(cs, p2.id, 'cancel').expect(200);
    expect((await commit()).totals.remaining).toBe('15000');
    expect(
      (await getPo(induk.id)).productionStagesByMasterPo.find(
        (s) => s.stageNo === 2,
      ),
    ).toMatchObject({ status: 'rencana', partialPoId: null });

    // Induk selesai hanya bila sisa komitmen 0 dan semua Parsial selesai
    expect(codes((await tr(cs, induk.id, 'complete')).body)).toEqual([
      'COMMITMENT_REMAINING',
      'PARTIAL_PO_OPEN',
    ]);
    // sisa komitmen terlihat di detail Induk
    const detail = (await getPo(induk.id)) as Po & {
      commitment: { remaining: string };
      purchaseOrdersByParentPo: { id: string }[];
    };
    expect(detail.commitment.remaining).toBe('15000');
    expect(detail.purchaseOrdersByParentPo.map((x) => x.id)).toContain(p1.id);
  });

  it('BR-14: pembatalan Induk membekukan tahap dan PO Parsial baru; keputusan batal hanya oleh Direktur dengan alasan', async () => {
    const { client, a } = await setup();
    const induk = (
      await mkPo({
        poType: 'induk',
        clientId: client.id,
        items: [item(a.id, '10000')],
      }).expect(201)
    ).body as Po;
    await as(app, cs)
      .post(`${V}/purchase-orders/${induk.id}/stages`)
      .send({ stageNo: 1, plannedQty: '5000' })
      .expect(201);
    await activate(induk.id, client.id);
    await tr(cs, induk.id, 'request_cancel').expect(200);
    const frozen = await getPo(induk.id);
    expect(frozen.status).toBe('dalam_pembatalan');
    expect(frozen.frozen).toBe(true);
    expect(frozen.productionStagesByMasterPo[0].status).toBe('dibekukan');
    const p = await mkPo({
      poType: 'parsial',
      clientId: client.id,
      parentPoId: induk.id,
      items: [item(a.id, '1')],
    });
    expect(p.status).toBe(422);
    expect(p.body.code).toBe('PO_FROZEN');
    expect(
      (
        await as(app, cs)
          .post(`${V}/purchase-orders/${induk.id}/stages`)
          .send({ stageNo: 2, plannedQty: '1' })
      ).body.code,
    ).toBe('PO_FROZEN');
    // keputusan: CS dan Ops tidak berwenang; Direktur wajib beralasan
    expect((await tr(cs, induk.id, 'director_decided', 'x')).status).toBe(403);
    expect((await tr(ops, induk.id, 'director_decided', 'x')).status).toBe(403);
    expect(codes((await tr(dir, induk.id, 'director_decided')).body)).toEqual([
      'NOTE_REQUIRED',
    ]);
    await tr(
      dir,
      induk.id,
      'director_decided',
      'Klien membatalkan; Deposit diputuskan terpisah',
    ).expect(200);
    const done = await getPo(induk.id);
    expect(done.status).toBe('batal');
    expect(done.productionStagesByMasterPo[0].status).toBe('batal');
  });

  it('hak akses: Finance hanya melihat, Legal/Ops/Direktur tidak membuat, PIC Teknis tanpa akses, anonim 401', async () => {
    const { client, a } = await setup();
    const po = (
      await mkPo({
        poType: 'sekaligus',
        clientId: client.id,
        items: [item(a.id, '10')],
      }).expect(201)
    ).body as Po;
    // Finance tanpa aksi pada PO: modul tidak diberikan
    await as(app, fin).get(`${V}/purchase-orders`).expect(403);
    for (const s of [legal, ops, dir]) {
      await as(app, s).get(`${V}/purchase-orders/${po.id}`).expect(200);
      expect(
        (await as(app, s).get(`${V}/purchase-orders?pageSize=5`)).status,
      ).toBe(200);
    }
    for (const s of [fin, legal, ops, dir])
      expect(
        (
          await as(app, s)
            .post(`${V}/purchase-orders`)
            .send({
              poType: 'sekaligus',
              clientId: client.id,
              items: [item(a.id, '1')],
            })
        ).status,
      ).toBe(403);
    for (const s of [fin, legal, ops, dir])
      expect(
        (
          await as(app, s)
            .patch(`${V}/purchase-orders/${po.id}`)
            .send({ paymentTerms: 'x' })
        ).status,
      ).toBe(403);
    expect((await as(app, pic).get(`${V}/purchase-orders`)).status).toBe(403);
    expect(
      (await as(app, pic).get(`${V}/purchase-orders/${po.id}`)).status,
    ).toBe(403);
    expect([403, 404]).toContain((await tr(pic, po.id, 'submit')).status);
    await http(app).get(`${V}/purchase-orders`).expect(401);
    // status/poNo/frozen tidak diterima dari klien
    expect(
      (
        await as(app, cs)
          .patch(`${V}/purchase-orders/${po.id}`)
          .send({ status: 'aktif' })
      ).status,
    ).toBe(400);
    expect(
      (
        await as(app, cs)
          .patch(`${V}/purchase-orders/${po.id}`)
          .send({ frozen: true })
      ).status,
    ).toBe(400);
  });
});
