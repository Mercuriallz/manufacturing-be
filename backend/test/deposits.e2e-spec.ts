import { INestApplication } from '@nestjs/common';
import { z } from 'zod';
import * as R from '../src/contracts/responses';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
function conforms(schema: z.ZodType, body: unknown) {
  expect(JSON.parse(JSON.stringify(schema.parse(body)))).toEqual(body);
}
const codes = (b: { reasons?: { code: string }[] }) =>
  (b.reasons ?? []).map((r) => r.code).sort();

/** Deposit PO Induk (FR-FN-04/06/07, BR-11/12/13, DL-04). */
describe('Deposit (e2e)', () => {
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

  const poTr = (s: Sess, id: string, action: string, note?: string) =>
    as(app, s)
      .post(`${V}/purchase-orders/${id}/transitions`)
      .send({ action, note });
  const depTr = (s: Sess, id: string, action: string, note?: string) =>
    as(app, s).post(`${V}/deposits/${id}/transitions`).send({ action, note });
  const getDep = async (id: string, s: Sess = fin) =>
    (await as(app, s).get(`${V}/deposits/${id}`).expect(200)).body;
  const proof = () => f.document(fin, [], { docType: 'bukti_transfer' });

  async function activate(poId: string) {
    await poTr(cs, poId, 'submit').expect(200);
    await poTr(legal, poId, 'verify_legal').expect(200);
    await poTr(ops, poId, 'verify_ops').expect(200);
    await poTr(cs, poId, 'verify_ok').expect(200);
    await poTr(dir, poId, 'approve').expect(200);
    await as(app, cs)
      .patch(`${V}/purchase-orders/${poId}`)
      .send({ clientSignedDate: '2026-11-01' })
      .expect(200);
    await f.document(cs, [{ entityType: 'purchase_orders', entityId: poId }]);
    await poTr(cs, poId, 'client_signed').expect(200);
  }

  const mkPo = async (body: object) =>
    (await as(app, cs).post(`${V}/purchase-orders`).send(body).expect(201))
      .body as { id: string };

  /** Invoice terbit dari permintaan CS, lalu dibayar penuh dan diverifikasi Finance. */
  async function invoiceFor(
    poId: string,
    type: 'deposit' | 'uang_muka',
    amount: string,
    pay: false | string,
  ) {
    const req = (
      await as(app, cs)
        .post(`${V}/invoice-requests`)
        .send({ poId, invoiceType: type, amount, billingBasis: 'dasar' })
        .expect(201)
    ).body;
    const inv = (
      await as(app, fin)
        .post(`${V}/invoices`)
        .send({ invoiceRequestId: req.id, dueDate: '2027-03-01' })
        .expect(201)
    ).body;
    if (pay) {
      await as(app, fin)
        .post(`${V}/invoices/${inv.id}/transitions`)
        .send({ action: 'send' })
        .expect(200);
      const p = (
        await as(app, fin)
          .post(`${V}/payments`)
          .send({
            invoiceId: inv.id,
            amount,
            paymentDate: pay,
            proofDocId: await proof(),
          })
          .expect(201)
      ).body;
      await as(app, fin)
        .post(`${V}/payments/${p.id}/transitions`)
        .send({ action: 'verify' })
        .expect(200);
    }
    return inv as { id: string };
  }

  /** PO Induk aktif dengan Deposit 30% sudah diterima. */
  async function receivedDeposit() {
    const client = await f.client(cs);
    const prod = await f.product(cs, client.id, 'Produk Deposit');
    const item = (qty: string) => ({
      productId: prod.id,
      qtyOrdered: qty,
      uom: 'pcs',
      unitPrice: '1000000',
    });
    const induk = await mkPo({
      poType: 'induk',
      clientId: client.id,
      items: [item('10')],
    });
    await activate(induk.id);
    const inv = await invoiceFor(induk.id, 'deposit', '3000000', '2026-11-01');
    const dep = await prisma.raw.deposit.findFirstOrThrow({
      where: { invoiceId: BigInt(inv.id) },
    });
    expect(dep.status).toBe('diterima');
    return { induk, client, item, depId: String(dep.id) };
  }

  /** Deposit ditahan: ada PO Parsial aktif. */
  async function heldDeposit() {
    const ctx = await receivedDeposit();
    const partial = await mkPo({
      poType: 'parsial',
      clientId: ctx.client.id,
      parentPoId: ctx.induk.id,
      items: [ctx.item('2')],
    });
    await activate(partial.id);
    await depTr(fin, ctx.depId, 'hold').expect(200);
    return { ...ctx, partial };
  }

  it('Deposit diterima tidak bisa ditahan tanpa PO Parsial berjalan (BR-11), dan dicatat terpisah dari pembayaran tahap', async () => {
    const { depId, induk } = await receivedDeposit();
    const dep = await getDepRaw(depId);
    expect(dep.status).toBe('diterima');
    conforms(R.deposit, dep);
    const r = await depTr(fin, depId, 'hold');
    expect(r.status).toBe(422);
    expect(codes(r.body)).toEqual(['DEPOSIT_NO_RUNNING_STAGE']);
    // Deposit tidak muncul sebagai invoice tahap: tidak ada invoice uang_muka/pelunasan pada Induk
    const stage = await prisma.raw.invoice.count({
      where: {
        poId: BigInt(induk.id),
        invoiceType: { in: ['uang_muka', 'pelunasan'] },
      },
    });
    expect(stage).toBe(0);
  });
  const getDepRaw = (id: string) => getDep(id);

  it('alur pengembalian: syarat BR-12 → siap kembali (DL-04) → persetujuan Direktur → bukti transfer → dikembalikan', async () => {
    const { depId, partial } = await heldDeposit();
    expect((await getDep(depId)).status).toBe('ditahan');
    // ada invoice tahap belum lunas + komitmen belum dicatat
    const stageInv = await invoiceFor(
      partial.id,
      'uang_muka',
      '1000000',
      false,
    );
    const blocked = await depTr(fin, depId, 'mark_ready');
    expect(blocked.status).toBe(422);
    expect(codes(blocked.body)).toEqual([
      'COMMITMENT_NOT_COMPLETED',
      'INVOICES_NOT_PAID',
    ]);
    // tersedia di available-transitions dengan alasan
    const avail = await as(app, fin)
      .get(`${V}/deposits/${depId}/available-transitions`)
      .expect(200);
    const ready = avail.body.transitions.find(
      (t: { action: string }) => t.action === 'mark_ready',
    );
    expect(ready.allowed).toBe(false);
    expect(ready.reasons.length).toBe(2);

    // komitmen: hanya Mgr Ops; tidak di masa depan
    await as(app, fin)
      .post(`${V}/deposits/${depId}/commitment`)
      .send({ completedDate: '2026-12-01' })
      .expect(403);
    await as(app, legal)
      .post(`${V}/deposits/${depId}/commitment`)
      .send({ completedDate: '2026-12-01' })
      .expect(403);
    const future = await as(app, ops)
      .post(`${V}/deposits/${depId}/commitment`)
      .send({ completedDate: '2999-01-01' });
    expect(codes(future.body)).toEqual(['COMMITMENT_DATE_IN_FUTURE']);
    await as(app, ops)
      .post(`${V}/deposits/${depId}/commitment`)
      .send({ completedDate: '2026-12-01' })
      .expect(200);
    // masih ada tagihan belum lunas
    expect(codes((await depTr(fin, depId, 'mark_ready')).body)).toEqual([
      'INVOICES_NOT_PAID',
    ]);
    const detail = await getDep(depId);
    expect(detail.settlement).toEqual({
      commitmentCompleted: true,
      unpaidInvoiceCount: 1,
      openRequestCount: 0,
    });

    // lunasi invoice tahap
    await as(app, fin)
      .post(`${V}/invoices/${stageInv.id}/transitions`)
      .send({ action: 'send' })
      .expect(200);
    const p = (
      await as(app, fin)
        .post(`${V}/payments`)
        .send({
          invoiceId: stageInv.id,
          amount: '1000000',
          paymentDate: '2026-12-03',
          proofDocId: await proof(),
        })
        .expect(201)
    ).body;
    await as(app, fin)
      .post(`${V}/payments/${p.id}/transitions`)
      .send({ action: 'verify' })
      .expect(200);

    await depTr(fin, depId, 'mark_ready').expect(200);
    const ready2 = await getDep(depId);
    expect(ready2.status).toBe('siap_kembali');
    conforms(R.deposit, ready2);
    // DL-04: 7 Hari Kerja dari peristiwa terakhir (pembayaran terakhir 2026-12-03)
    const dl = await prisma.raw.deadline.findFirstOrThrow({
      where: {
        entityType: 'deposits',
        entityId: BigInt(depId),
        rule: { code: 'DL-04' },
      },
    });
    expect(dl.eventDate.toISOString().slice(0, 10)).toBe('2026-12-03');
    expect(dl.status).toMatch(/berjalan|terlewat/);
    expect(ready2.refundDueDate?.slice(0, 10)).toBe(
      dl.dueDate.toISOString().slice(0, 10),
    );
    expect(dl.dueDate > dl.eventDate).toBe(true);

    // belum disetujui dan belum ada bukti → ditolak; tidak otomatis (BR-12)
    const early = await depTr(fin, depId, 'refund');
    expect(early.status).toBe(422);
    expect(codes(early.body)).toEqual([
      'REFUND_NOT_APPROVED',
      'REFUND_PROOF_REQUIRED',
    ]);
    const earlyTransfer = await as(app, fin)
      .post(`${V}/deposits/${depId}/transfers`)
      .send({ txnDate: '2026-12-08', proofDocId: await proof() });
    expect(codes(earlyTransfer.body)).toEqual(['REFUND_NOT_APPROVED']);

    // persetujuan: hanya Direktur (Finance 403, Ops peran tidak cocok)
    await depTr(fin, depId, 'approve_refund').expect(403);
    const opsApprove = await depTr(ops, depId, 'approve_refund');
    expect(codes(opsApprove.body)).toEqual(['APPROVAL_ROLE_MISMATCH']);
    await depTr(dir, depId, 'approve_refund').expect(200);

    // masih butuh bukti transfer
    expect(codes((await depTr(fin, depId, 'refund')).body)).toEqual([
      'REFUND_PROOF_REQUIRED',
    ]);
    await as(app, pic)
      .post(`${V}/deposits/${depId}/transfers`)
      .send({ txnDate: '2026-12-08', proofDocId: await proof() })
      .expect(403);
    const tr = await as(app, fin)
      .post(`${V}/deposits/${depId}/transfers`)
      .send({ txnDate: '2026-12-08', proofDocId: await proof() })
      .expect(201);
    expect(tr.body.txnType).toBe('pengembalian_deposit');
    expect(tr.body.amount).toBe('3000000');
    const dup = await as(app, fin)
      .post(`${V}/deposits/${depId}/transfers`)
      .send({ txnDate: '2026-12-08', proofDocId: await proof() });
    expect(codes(dup.body)).toEqual(['REFUND_ALREADY_RECORDED']);

    await depTr(fin, depId, 'refund').expect(200);
    const done = await getDep(depId);
    expect(done.status).toBe('dikembalikan');
    expect(done.transfers).toHaveLength(1);
    conforms(R.deposit, done);
    const closed = await prisma.raw.deadline.findFirstOrThrow({
      where: { id: dl.id },
    });
    expect(closed.status).not.toMatch(/berjalan|terlewat/);
    // status akhir: tidak ada transisi lagi
    expect((await depTr(fin, depId, 'hold')).status).toBe(422);
    // riwayat tersedia
    const hist = await as(app, dir)
      .get(`${V}/activity-logs/entity/deposits/${depId}`)
      .expect(200);
    expect(hist.body.data.map((h: { action: string }) => h.action)).toEqual(
      expect.arrayContaining(['deposits.mark_ready', 'deposits.refund']),
    );
  });

  it('Direktur menolak pengembalian: kembali ditahan dan DL-04 dibatalkan', async () => {
    const { depId } = await heldDeposit();
    await as(app, ops)
      .post(`${V}/deposits/${depId}/commitment`)
      .send({ completedDate: '2026-12-01' })
      .expect(200);
    await depTr(fin, depId, 'mark_ready').expect(200);
    expect(codes((await depTr(dir, depId, 'reject_refund')).body)).toEqual([
      'NOTE_REQUIRED',
    ]);
    await depTr(dir, depId, 'reject_refund', 'Masih ada klaim').expect(200);
    const dep = await getDep(depId);
    expect(dep.status).toBe('ditahan');
    expect(dep.refundDueDate).toBeNull();
    const open = await prisma.raw.deadline.count({
      where: {
        entityType: 'deposits',
        entityId: BigInt(depId),
        status: { in: ['berjalan', 'terlewat'] },
      },
    });
    expect(open).toBe(0);
  });

  it('BR-13: hak perusahaan hanya lewat pemeriksaan Legal lalu keputusan Direktur; tidak ada jalan pintas', async () => {
    const { depId, induk } = await heldDeposit();
    // tidak ada transisi langsung dari ditahan
    for (const a of ['decide_forfeit', 'decide_other', 'legal_check'])
      expect(codes((await depTr(dir, depId, a)).body)).toEqual([
        'INVALID_TRANSITION',
      ]);
    // pemeriksaan hanya bila PO Induk dibatalkan
    expect(codes((await depTr(fin, depId, 'start_review')).body)).toEqual([
      'DEPOSIT_PO_NOT_CANCELLED',
    ]);
    await poTr(cs, induk.id, 'request_cancel').expect(200);
    await depTr(dir, depId, 'start_review').expect(403);
    await depTr(fin, depId, 'start_review').expect(200);
    expect((await getDep(depId)).status).toBe('dalam_pemeriksaan');

    // Direktur belum boleh memutuskan sebelum Legal memeriksa
    const early = await depTr(dir, depId, 'decide_forfeit', 'Hak perusahaan');
    expect(early.status).toBe(422);
    expect(codes(early.body)).toEqual(['DIRECTOR_DECISION_NOT_READY']);
    // Legal: catatan wajib; peran lain tidak berwenang memeriksa
    expect(codes((await depTr(legal, depId, 'legal_check')).body)).toEqual([
      'NOTE_REQUIRED',
    ]);
    expect(codes((await depTr(ops, depId, 'legal_check', 'ok')).body)).toEqual([
      'APPROVAL_ROLE_MISMATCH',
    ]);
    await depTr(cs, depId, 'legal_check', 'ok').expect(403);
    await depTr(legal, depId, 'legal_check', 'Klausul 15 mengizinkan').expect(
      200,
    );
    expect((await getDep(depId)).status).toBe('dalam_pemeriksaan');

    // keputusan: Legal tidak berwenang memutuskan, alasan wajib
    await depTr(legal, depId, 'decide_forfeit', 'x').expect(403);
    expect(codes((await depTr(dir, depId, 'decide_forfeit')).body)).toEqual([
      'NOTE_REQUIRED',
    ]);
    await depTr(dir, depId, 'decide_forfeit', 'Sesuai pasal 15').expect(200);
    const dep = await getDep(depId);
    expect(dep.status).toBe('hak_perusahaan');
    expect(dep.approval.status).toBe('disetujui');
    // status akhir
    expect((await depTr(fin, depId, 'refund')).status).toBe(422);
  });

  it('keputusan pengembalian lewat pemeriksaan, dan penolakan Legal mengembalikan Deposit ke ditahan', async () => {
    const { depId, induk } = await heldDeposit();
    await poTr(cs, induk.id, 'request_cancel').expect(200);
    await depTr(fin, depId, 'start_review').expect(200);
    await depTr(legal, depId, 'reject_check', 'Dokumen belum lengkap').expect(
      200,
    );
    expect((await getDep(depId)).status).toBe('ditahan');
    // ajukan lagi → keputusan "dikembalikan" butuh transfer + bukti
    await depTr(fin, depId, 'start_review').expect(200);
    await depTr(legal, depId, 'legal_check', 'Lengkap').expect(200);
    await depTr(dir, depId, 'decide_refund', 'Dikembalikan penuh').expect(200);
    const ready = await getDep(depId);
    expect(ready.status).toBe('siap_kembali');
    expect(ready.refundDueDate).not.toBeNull();
    await as(app, fin)
      .post(`${V}/deposits/${depId}/transfers`)
      .send({ txnDate: '2026-12-09', proofDocId: await proof() })
      .expect(201);
    await depTr(fin, depId, 'refund').expect(200);
    expect((await getDep(depId)).status).toBe('dikembalikan');
  });

  it('daftar: filter status/klien/terlambat dihitung sistem, hak akses per peran', async () => {
    const { depId, induk, client } = await heldDeposit();
    await as(app, ops)
      .post(`${V}/deposits/${depId}/commitment`)
      .send({ completedDate: '2026-12-01' })
      .expect(200);
    await depTr(fin, depId, 'mark_ready').expect(200);
    // lewati batas pengembalian
    await prisma.raw.deposit.update({
      where: { id: BigInt(depId) },
      data: { refundDueDate: new Date('2026-12-02T00:00:00.000Z') },
    });
    const late = (
      await as(app, fin)
        .get(`${V}/deposits?refundOverdue=true&masterPoId=${induk.id}`)
        .expect(200)
    ).body;
    expect(late.data).toHaveLength(1);
    expect(late.data[0].isRefundOverdue).toBe(true);
    conforms(R.deposit, late.data[0]);
    const byClient = (
      await as(app, dir)
        .get(`${V}/deposits?clientId=${client.id}&status=siap_kembali`)
        .expect(200)
    ).body;
    expect(byClient.data.map((d: { id: string }) => d.id)).toEqual([depId]);
    expect(byClient.data[0].client.id).toBe(client.id);
    // CS, Legal, Ops, Direktur bisa melihat; PIC Teknis tidak
    for (const s of [cs, legal, ops, dir])
      await as(app, s).get(`${V}/deposits/${depId}`).expect(200);
    await as(app, pic).get(`${V}/deposits/${depId}`).expect(403);
    await as(app, pic).get(`${V}/deposits`).expect(403);
    // status tidak bisa dikirim dari klien
    const raw = await as(app, fin)
      .post(`${V}/deposits/${depId}/transitions`)
      .send({ action: 'mark_ready', status: 'dikembalikan' });
    expect(raw.status).toBeLessThan(500);
    expect((await getDep(depId)).status).toBe('siap_kembali');
  });
});
