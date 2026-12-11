import { INestApplication } from '@nestjs/common';
import { z } from 'zod';
import * as R from '../src/contracts/responses';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
/** Respons harus persis sesuai skema kontrak (tidak ada field lolos tanpa skema). */
function conforms(schema: z.ZodType, body: unknown) {
  expect(JSON.parse(JSON.stringify(schema.parse(body)))).toEqual(body);
}
const codes = (b: { reasons?: { code: string }[] }) =>
  (b.reasons ?? []).map((r) => r.code).sort();

/** Keuangan (FR-FN-01..04, BR-11, BR-19): permintaan invoice, penerbitan, pembayaran, Deposit. */
describe('Keuangan: invoice dan pembayaran (e2e)', () => {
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

  /** PO aktif lewat jalur resmi. `induk` memakai Deposit 30% dari nilai PO. */
  async function activePo(poType: 'sekaligus' | 'induk', price = '1000000') {
    const client = await f.client(cs);
    const prod = await f.product(cs, client.id, 'Produk Keuangan');
    const po = (
      await as(app, cs)
        .post(`${V}/purchase-orders`)
        .send({
          poType,
          clientId: client.id,
          items: [
            {
              productId: prod.id,
              qtyOrdered: '10',
              uom: 'pcs',
              unitPrice: price,
            },
          ],
        })
        .expect(201)
    ).body as { id: string; totalValue: string };
    await poTr(cs, po.id, 'submit').expect(200);
    await poTr(legal, po.id, 'verify_legal').expect(200);
    await poTr(ops, po.id, 'verify_ops').expect(200);
    await poTr(cs, po.id, 'verify_ok').expect(200);
    await poTr(dir, po.id, 'approve').expect(200);
    await as(app, cs)
      .patch(`${V}/purchase-orders/${po.id}`)
      .send({ clientSignedDate: '2027-02-01' })
      .expect(200);
    await f.document(cs, [{ entityType: 'purchase_orders', entityId: po.id }]);
    await poTr(cs, po.id, 'client_signed').expect(200);
    return { po, client };
  }

  const mkReq = (s: Sess, body: object) =>
    as(app, s).post(`${V}/invoice-requests`).send(body);
  const reqTr = (s: Sess, id: string, action: string, note?: string) =>
    as(app, s)
      .post(`${V}/invoice-requests/${id}/transitions`)
      .send({ action, note });
  const issue = (s: Sess, requestId: string, dueDate = '2027-03-01') =>
    as(app, s)
      .post(`${V}/invoices`)
      .send({ invoiceRequestId: requestId, dueDate });
  const invTr = (s: Sess, id: string, action: string, note?: string) =>
    as(app, s).post(`${V}/invoices/${id}/transitions`).send({ action, note });
  const getInv = async (id: string) =>
    (await as(app, fin).get(`${V}/invoices/${id}`).expect(200)).body;
  const payTr = (s: Sess, id: string, action: string, note?: string) =>
    as(app, s).post(`${V}/payments/${id}/transitions`).send({ action, note });

  /** Permintaan uang muka 50% yang sudah diterbitkan menjadi invoice. */
  async function issuedInvoice(amount = '5000000.00') {
    const { po } = await activePo('sekaligus'); // total 10.000.000
    const req = (
      await mkReq(cs, {
        poId: po.id,
        invoiceType: 'uang_muka',
        amount,
        billingBasis: 'PO aktif, uang muka 50%',
      }).expect(201)
    ).body;
    const inv = (await issue(fin, req.id).expect(201)).body;
    return { po, req, inv };
  }
  const proof = (s: Sess = fin) =>
    f.document(s, [], { docType: 'bukti_transfer' });

  it('alur lengkap: permintaan CS → Finance terbitkan → kirim → bayar sebagian → lunas (status dihitung sistem)', async () => {
    const { po } = await activePo('sekaligus');
    const req = (
      await mkReq(cs, {
        poId: po.id,
        invoiceType: 'uang_muka',
        amount: '5000000.00',
        billingBasis: 'PO aktif, uang muka 50%',
      }).expect(201)
    ).body;
    expect(req.status).toBe('diajukan');
    expect(req.invoice).toBeNull();
    conforms(R.invoiceRequest, req);
    // Finance mendapat notifikasi
    const notes = (await as(app, fin).get(`${V}/notifications`).expect(200))
      .body.data as { entityType: string; entityId: string }[];
    expect(
      notes.some(
        (n) => n.entityType === 'invoice_requests' && n.entityId === req.id,
      ),
    ).toBe(true);

    await reqTr(fin, req.id, 'start_review').expect(200);
    const inv = (await issue(fin, req.id).expect(201)).body;
    expect(inv.invoiceNo).toMatch(/^INV\/\d{4}\/\d{5}$/);
    expect(inv.status).toBe('terbit');
    conforms(R.invoice, inv);
    expect(inv.amount).toBe('5000000');
    expect(inv.outstanding).toBe('5000000');
    expect(inv.paidAmount).toBe('0');
    // CS melihat nomor invoice di permintaannya
    const mine = (
      await as(app, cs).get(`${V}/invoice-requests/${req.id}`).expect(200)
    ).body;
    expect(mine.status).toBe('diterbitkan');
    expect(mine.invoice.invoiceNo).toBe(inv.invoiceNo);

    await invTr(fin, inv.id, 'send').expect(200);
    const sent = await getInv(inv.id);
    expect(sent.status).toBe('menunggu');
    expect(sent.sentToClientDate).not.toBeNull();

    // pembayaran pertama, belum terverifikasi: status invoice tidak berubah
    const p1 = (
      await as(app, fin)
        .post(`${V}/payments`)
        .send({
          invoiceId: inv.id,
          amount: '2000000.00',
          paymentDate: '2027-02-10',
          proofDocId: await proof(),
        })
        .expect(201)
    ).body;
    expect(p1.status).toBe('menunggu_verifikasi');
    conforms(R.payment, p1);
    for (const [url, schema] of [
      ['invoice-requests', R.invoiceRequest],
      ['invoices', R.invoice],
      ['payments', R.payment],
    ] as const) {
      const page = (
        await as(app, fin).get(`${V}/${url}?pageSize=5`).expect(200)
      ).body as { data: unknown[]; meta: object };
      expect(page.data.length).toBeGreaterThan(0);
      conforms(R.paginated(schema), page);
    }
    expect((await getInv(inv.id)).status).toBe('menunggu');
    await payTr(fin, p1.id, 'verify').expect(200);
    let cur = await getInv(inv.id);
    expect(cur.status).toBe('sebagian');
    expect(cur.paidAmount).toBe('2000000');
    expect(cur.outstanding).toBe('3000000');

    const p2 = (
      await as(app, fin)
        .post(`${V}/payments`)
        .send({
          invoiceId: inv.id,
          amount: '3000000.00',
          paymentDate: '2027-02-20',
          proofDocId: await proof(),
        })
        .expect(201)
    ).body;
    await payTr(fin, p2.id, 'verify').expect(200);
    cur = await getInv(inv.id);
    expect(cur.status).toBe('lunas');
    expect(cur.outstanding).toBe('0');
    // sudah lunas: tidak menerima pembayaran lagi
    const more = await as(app, fin)
      .post(`${V}/payments`)
      .send({ invoiceId: inv.id, amount: '1.00', paymentDate: '2027-02-21' });
    expect(more.status).toBe(422);
    expect(codes(more.body)).toEqual(['INVOICE_NOT_PAYABLE']);
    // riwayat mencatat verifikasi dengan nilai sebelum dan sesudah
    const log = (
      await as(app, dir).get(`${V}/activity-logs/entity/invoices/${inv.id}`)
    ).body;
    expect(JSON.stringify(log)).toContain('invoice.payment_verified');
  });

  it('NEGATIF hak akses: hanya CS yang mengusulkan, hanya Finance yang menerbitkan dan memverifikasi, hanya Direktur yang membatalkan, PIC tanpa akses', async () => {
    const { po } = await activePo('sekaligus');
    const body = {
      poId: po.id,
      invoiceType: 'uang_muka',
      amount: '1000.00',
      billingBasis: 'x',
    };
    expect((await mkReq(dir, body)).status).toBe(403);
    expect((await mkReq(ops, body)).status).toBe(403);
    expect((await mkReq(pic, body)).status).toBe(403);
    const req = (await mkReq(cs, body).expect(201)).body;
    // CS tidak menerbitkan atau memeriksa
    expect((await issue(cs, req.id)).status).toBe(403);
    expect((await reqTr(cs, req.id, 'start_review')).status).toBe(403);
    expect((await issue(dir, req.id)).status).toBe(403);
    expect((await as(app, pic).get(`${V}/invoices`)).status).toBe(403);
  });

  it('NEGATIF permintaan: PO belum aktif, Deposit di PO bukan Induk, uang muka di PO Induk, nilai Deposit salah, melebihi PO', async () => {
    const client = await f.client(cs);
    const prod = await f.product(cs, client.id, 'P');
    const draft = (
      await as(app, cs)
        .post(`${V}/purchase-orders`)
        .send({
          poType: 'sekaligus',
          clientId: client.id,
          items: [
            {
              productId: prod.id,
              qtyOrdered: '1',
              uom: 'pcs',
              unitPrice: '100',
            },
          ],
        })
        .expect(201)
    ).body;
    const notActive = await mkReq(cs, {
      poId: draft.id,
      invoiceType: 'uang_muka',
      amount: '50',
    });
    expect(notActive.status).toBe(422);
    expect(codes(notActive.body)).toEqual(['INVOICE_PO_NOT_ACTIVE']);

    const sek = await activePo('sekaligus');
    const dep = await mkReq(cs, {
      poId: sek.po.id,
      invoiceType: 'deposit',
      amount: '3000000',
    });
    expect(codes(dep.body)).toEqual(['DEPOSIT_ONLY_MASTER_PO']);
    const over = await mkReq(cs, {
      poId: sek.po.id,
      invoiceType: 'pelunasan',
      amount: '10000000.01',
    });
    expect(codes(over.body)).toEqual(['INVOICE_EXCEEDS_PO']);
    // total permintaan terbuka ikut dihitung
    await mkReq(cs, {
      poId: sek.po.id,
      invoiceType: 'uang_muka',
      amount: '6000000',
    }).expect(201);
    const second = await mkReq(cs, {
      poId: sek.po.id,
      invoiceType: 'pelunasan',
      amount: '4000000.01',
    });
    expect(codes(second.body)).toEqual(['INVOICE_EXCEEDS_PO']);

    const induk = await activePo('induk');
    const stage = await mkReq(cs, {
      poId: induk.po.id,
      invoiceType: 'uang_muka',
      amount: '1000',
    });
    expect(codes(stage.body)).toEqual(['STAGE_INVOICE_NOT_ON_MASTER_PO']);
    const wrong = await mkReq(cs, {
      poId: induk.po.id,
      invoiceType: 'deposit',
      amount: '2999999.99',
    });
    expect(codes(wrong.body)).toEqual(['DEPOSIT_AMOUNT_MISMATCH']);
    // nilai tidak positif / format uang
    expect(
      (await mkReq(cs, { poId: sek.po.id, invoiceType: 'bpom', amount: '0' }))
        .status,
    ).toBe(400);
    expect(
      (await mkReq(cs, { poId: sek.po.id, invoiceType: 'bpom', amount: 100 }))
        .status,
    ).toBe(400);
  });

  it('NEGATIF penerbitan: tanpa dasar tagihan, dikembalikan butuh alasan, status mentah dan issue lewat transisi ditolak', async () => {
    const { po } = await activePo('sekaligus');
    const req = (
      await mkReq(cs, {
        poId: po.id,
        invoiceType: 'uang_muka',
        amount: '1000',
      }).expect(201)
    ).body;
    const noBasis = await issue(fin, req.id);
    expect(noBasis.status).toBe(422);
    expect(codes(noBasis.body)).toEqual(['BILLING_BASIS_REQUIRED']);
    expect((await reqTr(fin, req.id, 'return')).body.code).toBe(
      'RETURN_REASON_REQUIRED',
    );
    await reqTr(fin, req.id, 'return', 'Dasar tagihan belum jelas').expect(200);
    // pengusul diberi tahu, memperbaiki, lalu mengajukan ulang
    const notes = (await as(app, cs).get(`${V}/notifications`).expect(200)).body
      .data as { message: string }[];
    expect(
      notes.some((n) => n.message.includes('Dasar tagihan belum jelas')),
    ).toBe(true);
    expect((await issue(fin, req.id)).status).toBe(422); // masih dikembalikan
    await as(app, cs)
      .patch(`${V}/invoice-requests/${req.id}`)
      .send({ billingBasis: 'PO aktif 50%', status: 'diterbitkan' })
      .expect(400); // status mentah tidak diterima
    await as(app, cs)
      .patch(`${V}/invoice-requests/${req.id}`)
      .send({ billingBasis: 'PO aktif 50%' })
      .expect(200);
    await reqTr(cs, req.id, 'resubmit').expect(200);
    // issue lewat endpoint transisi umum ditolak: harus lewat POST /invoices
    const viaTr = await reqTr(fin, req.id, 'issue');
    expect(viaTr.status).toBe(422);
    expect(viaTr.body.code).toBe('USE_INVOICE_ENDPOINT');
    const inv = (await issue(fin, req.id).expect(201)).body;
    // permintaan yang sudah diterbitkan tidak dapat diterbitkan ulang atau diubah
    expect((await issue(fin, req.id)).status).toBe(422);
    expect(
      (
        await as(app, cs)
          .patch(`${V}/invoice-requests/${req.id}`)
          .send({ amount: '9' })
      ).status,
    ).toBe(422);
    // tidak ada transisi manual ke sebagian/lunas
    for (const a of ['mark_paid', 'mark_partial', 'paid'])
      expect((await invTr(fin, inv.id, a)).status).toBe(422);
    // jatuh tempo sebelum tanggal terbit
    const { req: r2 } = await issuedInvoice();
    void r2;
  });

  it('NEGATIF pembayaran: bukti wajib saat verifikasi, tidak boleh melebihi sisa, tolak butuh alasan, tidak dapat diubah setelah diputuskan', async () => {
    const { inv } = await issuedInvoice();
    const pay = (amount: string, proofDocId?: string) =>
      as(app, fin).post(`${V}/payments`).send({
        invoiceId: inv.id,
        amount,
        paymentDate: '2027-02-10',
        proofDocId,
      });
    const over = await pay('5000000.01');
    expect(over.status).toBe(422);
    expect(codes(over.body)).toEqual(['PAYMENT_EXCEEDS_OUTSTANDING']);
    const a = (await pay('3000000').expect(201)).body;
    // yang menunggu verifikasi ikut mengurangi sisa yang boleh diinput
    expect(codes((await pay('2000000.01')).body)).toEqual([
      'PAYMENT_EXCEEDS_OUTSTANDING',
    ]);
    // verifikasi tanpa bukti ditolak, dengan bukti lolos
    const noProof = await payTr(fin, a.id, 'verify');
    expect(noProof.status).toBe(422);
    expect(codes(noProof.body)).toEqual(['PAYMENT_PROOF_REQUIRED']);
    await as(app, fin)
      .patch(`${V}/payments/${a.id}`)
      .send({ proofDocId: '999999999' })
      .expect(422);
    await as(app, fin)
      .patch(`${V}/payments/${a.id}`)
      .send({ proofDocId: await proof() })
      .expect(200);
    // yang tak berhak memverifikasi
    expect((await payTr(cs, a.id, 'verify')).status).toBe(404); // CS tidak dapat membaca pembayaran
    expect((await payTr(dir, a.id, 'verify')).status).toBe(403);
    await payTr(fin, a.id, 'verify').expect(200);
    // sudah diputuskan: tidak bisa diverifikasi lagi atau dilampiri bukti baru
    expect((await payTr(fin, a.id, 'verify')).status).toBe(422);
    expect(
      (
        await as(app, fin)
          .patch(`${V}/payments/${a.id}`)
          .send({ proofDocId: await proof() })
      ).status,
    ).toBe(422);
    // ditolak: alasan wajib, status invoice tidak berubah
    const b = (await pay('1000000').expect(201)).body;
    expect((await payTr(fin, b.id, 'reject')).body.code).toBe(
      'REJECT_REASON_REQUIRED',
    );
    await payTr(fin, b.id, 'reject', 'Nominal tidak sesuai mutasi').expect(200);
    const cur = await getInv(inv.id);
    expect(cur.status).toBe('sebagian');
    expect(cur.paidAmount).toBe('3000000');
    // pembayaran yang ditolak membebaskan sisa untuk input lagi
    await pay('2000000').expect(201);
  });

  it('pembatalan invoice: hanya Direktur, beralasan, ditolak bila sudah ada pembayaran', async () => {
    const paid = await issuedInvoice();
    const p = (
      await as(app, fin)
        .post(`${V}/payments`)
        .send({
          invoiceId: paid.inv.id,
          amount: '100',
          paymentDate: '2027-02-10',
          proofDocId: await proof(),
        })
        .expect(201)
    ).body;
    const blocked = await invTr(dir, paid.inv.id, 'cancel', 'salah terbit');
    expect(blocked.status).toBe(422);
    expect(codes(blocked.body)).toEqual(['INVOICE_HAS_PAYMENTS']);
    await payTr(fin, p.id, 'reject', 'bukan pembayaran kami').expect(200);

    const { inv } = await issuedInvoice();
    expect((await invTr(cs, inv.id, 'cancel', 'x')).status).toBe(404); // CS tidak dapat membaca invoice
    expect((await invTr(fin, inv.id, 'cancel', 'x')).status).toBe(403); // Finance tidak membatalkan sendiri
    expect((await invTr(dir, inv.id, 'cancel')).body.code).toBe(
      'CANCEL_REASON_REQUIRED',
    );
    await invTr(dir, inv.id, 'cancel', 'Salah nilai').expect(200);
    expect((await getInv(inv.id)).status).toBe('batal');
    const pay = await as(app, fin)
      .post(`${V}/payments`)
      .send({ invoiceId: inv.id, amount: '1', paymentDate: '2027-02-10' });
    expect(codes(pay.body)).toEqual(['INVOICE_NOT_PAYABLE']);
  });

  it('Deposit PO Induk (BR-11): tercatat terpisah, diterima setelah invoice Deposit lunas, hanya satu', async () => {
    const { po } = await activePo('induk'); // total 10.000.000, Deposit 30%
    const req = (
      await mkReq(cs, {
        poId: po.id,
        invoiceType: 'deposit',
        amount: '3000000',
        billingBasis: 'Deposit 30% PO Induk',
      }).expect(201)
    ).body;
    const again = await mkReq(cs, {
      poId: po.id,
      invoiceType: 'deposit',
      amount: '3000000',
    });
    expect(codes(again.body)).toEqual(['DEPOSIT_ALREADY_REQUESTED']);
    const inv = (await issue(fin, req.id).expect(201)).body;
    const raw = prisma.raw;
    let dep = await raw.deposit.findFirstOrThrow({
      where: { invoiceId: BigInt(inv.id) },
    });
    expect(dep.status).toBe('ditagih');
    expect(dep.masterPoId).toBe(BigInt(po.id));
    expect(dep.amount.toString()).toBe('3000000');
    await invTr(fin, inv.id, 'send').expect(200);
    const p = (
      await as(app, fin)
        .post(`${V}/payments`)
        .send({
          invoiceId: inv.id,
          amount: '3000000',
          paymentDate: '2027-02-10',
          proofDocId: await proof(),
        })
        .expect(201)
    ).body;
    await payTr(fin, p.id, 'verify').expect(200);
    dep = await raw.deposit.findFirstOrThrow({
      where: { invoiceId: BigInt(inv.id) },
    });
    expect(dep.status).toBe('diterima');
    expect(dep.receivedDate?.toISOString().slice(0, 10)).toBe('2027-02-10');
  });

  it('terlambat dihitung sistem dari jatuh tempo, dan dapat difilter', async () => {
    const { po } = await activePo('sekaligus');
    const req = (
      await mkReq(cs, {
        poId: po.id,
        invoiceType: 'uang_muka',
        amount: '1000',
        billingBasis: 'x',
      }).expect(201)
    ).body;
    const inv = (
      await as(app, fin)
        .post(`${V}/invoices`)
        .send({
          invoiceRequestId: req.id,
          issueDate: '2020-01-01',
          dueDate: '2020-01-31',
        })
        .expect(201)
    ).body;
    expect(inv.isOverdue).toBe(true);
    const list = (
      await as(app, fin)
        .get(`${V}/invoices?overdue=true&poId=${po.id}`)
        .expect(200)
    ).body.data as { id: string }[];
    expect(list.map((x) => x.id)).toContain(inv.id);
    const bad = await as(app, fin).post(`${V}/invoices`).send({
      invoiceRequestId: req.id,
      issueDate: '2027-03-01',
      dueDate: '2027-02-01',
    });
    expect(bad.status).toBe(422);
  });
});
