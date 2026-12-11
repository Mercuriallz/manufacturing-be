import { INestApplication } from '@nestjs/common';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
type Reasons = { data: { id: string; name: string }[] };
interface Dir {
  counts: { activePurchaseOrders: number };
  delayByParty: {
    klien: number;
    perusahaan: number;
    eksternal: number;
    tanpaPenyebab: number;
  };
  attention: { kind: string; title: string }[];
}
interface Cs {
  counts: { posAwaitingClient: number };
  awaitingPo: { title: string }[];
}
interface Lg {
  counts: { posToVerify: number };
  posToVerify: { title: string }[];
}

/** BRD §25–27 dan §23: dashboard memuat PO (aktif, menunggu TTD klien, perlu verifikasi Legal) dan sebaran penyebab per pihak. */
describe('Dashboard: PO dan penyebab keterlambatan (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let cs: Sess, legal: Sess, ops: Sess, dir: Sess;
  let csId: string;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    const csLogin = await loginAs(app, 'CS');
    cs = csLogin.session;
    csId = csLogin.user.id.toString();
    legal = (await loginAs(app, 'LEGAL')).session;
    ops = (await loginAs(app, 'OPS')).session;
    dir = (await loginAs(app, 'DIR')).session;
  });
  afterAll(() => app.close());

  const get = async <T>(s: Sess, path: string) =>
    (await as(app, s).get(`${V}${path}`).expect(200)).body as T;
  const tr = (s: Sess, id: string, action: string) =>
    as(app, s).post(`${V}/purchase-orders/${id}/transitions`).send({ action });

  it('PO menggerakkan angka CS (menunggu TTD klien), Legal (perlu verifikasi), dan Direktur (aktif, keputusan)', async () => {
    const dirBefore = await get<Dir>(dir, '/dashboard/director');
    const csBefore = await get<Cs>(cs, '/dashboard/cs');
    const lgBefore = await get<Lg>(legal, '/dashboard/legal');

    const client = await f.client(cs);
    const p = await f.product(cs, client.id, 'Produk Dash');
    const po = (
      await as(app, cs)
        .post(`${V}/purchase-orders`)
        .send({
          poType: 'sekaligus',
          clientId: client.id,
          items: [
            {
              productId: p.id,
              qtyOrdered: '100',
              uom: 'pcs',
              unitPrice: '1000',
            },
          ],
        })
        .expect(201)
    ).body as { id: string; poNo: string };

    await tr(cs, po.id, 'submit').expect(200);
    const lgMid = await get<Lg>(legal, '/dashboard/legal');
    expect(lgMid.counts.posToVerify).toBe(lgBefore.counts.posToVerify + 1);
    expect(lgMid.posToVerify.map((x) => x.title)).toContain(po.poNo);

    await tr(legal, po.id, 'verify_legal').expect(200);
    await tr(ops, po.id, 'verify_ops').expect(200);
    const lgAfter = await get<Lg>(legal, '/dashboard/legal');
    expect(lgAfter.counts.posToVerify).toBe(lgBefore.counts.posToVerify); // sudah diverifikasi Legal: keluar dari daftar

    await tr(cs, po.id, 'verify_ok').expect(200);
    const dirWait = await get<Dir>(dir, '/dashboard/director');
    expect(
      dirWait.attention.some(
        (a) => a.kind === 'po_decision' && a.title === po.poNo,
      ),
    ).toBe(true);

    await tr(dir, po.id, 'approve').expect(200);
    const csWait = await get<Cs>(cs, '/dashboard/cs');
    expect(csWait.counts.posAwaitingClient).toBe(
      csBefore.counts.posAwaitingClient + 1,
    );
    expect(csWait.awaitingPo.map((x) => x.title)).toContain(po.poNo);
    const dirAfterApprove = await get<Dir>(dir, '/dashboard/director');
    expect(dirAfterApprove.attention.some((a) => a.title === po.poNo)).toBe(
      false,
    ); // keputusan sudah diambil

    await as(app, cs)
      .patch(`${V}/purchase-orders/${po.id}`)
      .send({ clientSignedDate: '2027-02-01' })
      .expect(200);
    await f.document(cs, [{ entityType: 'purchase_orders', entityId: po.id }]);
    await tr(cs, po.id, 'client_signed').expect(200);
    const csDone = await get<Cs>(cs, '/dashboard/cs');
    expect(csDone.counts.posAwaitingClient).toBe(
      csBefore.counts.posAwaitingClient,
    );
    const dirDone = await get<Dir>(dir, '/dashboard/director');
    expect(dirDone.counts.activePurchaseOrders).toBe(
      dirBefore.counts.activePurchaseOrders + 1,
    );
  });

  it('delayByParty: penyebab klien dan perusahaan dihitung terpisah; task menunggu tanpa penyebab masuk "tanpaPenyebab"', async () => {
    const before = (await get<Dir>(dir, '/dashboard/director')).delayByParty;
    const reasons = await get<Reasons>(cs, '/delay-reasons');
    const idOf = (n: string) => reasons.data.find((r) => r.name === n)!.id;
    const client = await f.client(cs);
    const me = csId;

    const mk = async (title: string) => {
      const t = await as(app, cs)
        .post(`${V}/tasks`)
        .send({
          entityType: 'clients',
          entityId: client.id,
          title,
          picUserId: me,
          evidenceRequired: false,
        })
        .expect(201);
      const id = (t.body as { id: string }).id;
      await as(app, cs)
        .post(`${V}/tasks/${id}/transitions`)
        .send({ action: 'start' })
        .expect(200);
      return id;
    };
    const wait = async (id: string, action: string, reason: string) => {
      await as(app, cs)
        .put(`${V}/tasks/${id}/delay-reason`)
        .send({ delayReasonId: idOf(reason) })
        .expect(200);
      await as(app, cs)
        .post(`${V}/tasks/${id}/transitions`)
        .send({ action })
        .expect(200);
    };
    await wait(await mk('A'), 'wait_client', 'Menunggu persetujuan klien');
    await wait(await mk('B'), 'wait_internal', 'Kendala produksi');
    await wait(await mk('C'), 'wait_internal', 'Force Majeure');

    const after = (await get<Dir>(dir, '/dashboard/director')).delayByParty;
    expect(after.klien).toBe(before.klien + 1);
    expect(after.perusahaan).toBe(before.perusahaan + 1);
    expect(after.eksternal).toBe(before.eksternal + 1);
    expect(after.tanpaPenyebab).toBe(before.tanpaPenyebab);
  });
});
