import { INestApplication } from '@nestjs/common';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import {
  as,
  createApp,
  loginAs,
  settleLeftoverAgreements,
  uniq,
} from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
type Counts = Record<string, number>;

/** Dashboard CS, Legal, Ops (BRD v1.0 §26–28): angka dari data nyata, dan hanya untuk peran yang bersangkutan (atau Direktur). */
describe('Dashboard per peran (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
  });
  afterAll(() => app.close());

  const dash = async (s: Sess, role: 'cs' | 'legal' | 'ops') =>
    (await as(app, s).get(`${V}/dashboard/${role}`).expect(200)).body as {
      counts: Counts;
      waitingModules: string[];
      [k: string]: any;
    };

  it('CS: klien baru, sampel menunggu persetujuan klien, dan tugas tindak lanjut milik sendiri bertambah', async () => {
    const cs = await loginAs(app, 'CS');
    const before = await dash(cs.session, 'cs');
    const client = await f.client(cs.session); // lead
    const product = await f.product(cs.session, client.id, 'Serum CS');
    for (const a of ['start_development', 'mark_ready', 'send_to_client'])
      await f.transition(cs.session, 'products', product.id, a).expect(200);
    const task = (
      await as(app, cs.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'clients',
          entityId: client.id,
          title: 'Hubungi klien baru',
          picUserId: String(cs.user.id),
        })
        .expect(201)
    ).body as { id: string };

    const after = await dash(cs.session, 'cs');
    expect(after.counts.newClients).toBe(before.counts.newClients + 1);
    expect(after.counts.productsAwaitingSampleApproval).toBe(
      before.counts.productsAwaitingSampleApproval + 1,
    );
    expect(after.counts.myOpenTasks).toBe(before.counts.myOpenTasks + 1);
    expect(after.counts.followUpsToday).toBe(before.counts.followUpsToday + 1);
    expect(after.followUps.some((t: { id: string }) => t.id === task.id)).toBe(
      true,
    );
    expect(after.waitingModules.length).toBeGreaterThan(0); // jujur soal bagian yang menunggu modul
  });

  it('CS: komplain terbuka bertambah dan muncul di daftar; Ops memuat angka produksi/QC dari modul yang ada', async () => {
    const cs = await loginAs(app, 'CS');
    const ops = await loginAs(app, 'OPS');
    const before = await dash(cs.session, 'cs');
    const client = await f.client(cs.session);
    await as(app, cs.session)
      .post(`${V}/complaints`)
      .send({
        type: 'lainnya',
        clientId: client.id,
        reportedDate: new Date().toISOString().slice(0, 10),
        description: 'Permintaan tambahan label',
      })
      .expect(201);
    const after = await dash(cs.session, 'cs');
    expect(after.counts.openComplaints).toBe(before.counts.openComplaints + 1);
    expect(Array.isArray(after.complaints)).toBe(true); // daftar dibatasi, jadi tidak dijamin memuat tiket baru
    expect(typeof after.counts.scheduledDeliveries).toBe('number');

    const o = await dash(ops.session, 'ops');
    for (const k of [
      'productionsRunning',
      'productionsToday',
      'productionsOverdue',
      'batchesAwaitingQc',
      'batchesFailedQc',
      'batchesReadyToHandOver',
    ])
      expect(typeof o.counts[k]).toBe('number');
    expect(Array.isArray(o.qcPendingBatches)).toBe(true);
    expect(o.waitingModules).toEqual(['Persediaan produk jadi']);
  });

  it('CS hanya melihat tugas miliknya: tugas milik Legal tidak ikut terhitung', async () => {
    const cs = await loginAs(app, 'CS');
    const legal = await loginAs(app, 'LEGAL');
    const dir = await loginAs(app, 'DIR');
    const client = await f.client(cs.session);
    const before = await dash(cs.session, 'cs');
    await as(app, dir.session)
      .post(`${V}/tasks`)
      .send({
        entityType: 'clients',
        entityId: client.id,
        title: 'Tugas Legal',
        picUserId: String(legal.user.id),
      })
      .expect(201);
    expect((await dash(cs.session, 'cs')).counts.myOpenTasks).toBe(
      before.counts.myOpenTasks,
    );
  });

  it('Legal: perjanjian belum TTD dan akan berakhir terhitung; yang sudah ditandatangani keluar dari "belum TTD"', async () => {
    await settleLeftoverAgreements(app);
    const legal = await loginAs(app, 'LEGAL');
    const cs = await loginAs(app, 'CS');
    const dir = await loginAs(app, 'DIR');
    const before = await dash(legal.session, 'legal');
    const c = await f.client(cs.session);
    const proj = (
      await as(app, legal.session)
        .post(`${V}/projects`)
        .send({ clientId: c.id, name: 'Dash Legal' })
        .expect(201)
    ).body as { id: string };
    const ag = (
      await as(app, legal.session)
        .post(`${V}/agreements`)
        .send({
          projectId: proj.id,
          agreementNo: uniq('PKS/'),
          startDate: '2026-01-01',
          endDate: '2026-12-31',
        })
        .expect(201)
    ).body as { id: string; agreementNo: string };
    let mid = await dash(legal.session, 'legal');
    expect(mid.counts.agreementsUnsigned).toBe(
      before.counts.agreementsUnsigned + 1,
    );
    expect(mid.counts.agreementsDraft).toBe(before.counts.agreementsDraft + 1);
    expect(mid.unsigned.some((a: { id: string }) => a.id === ag.id)).toBe(true);

    await f.document(legal.session, [
      { entityType: 'agreements', entityId: ag.id },
    ]);
    await f
      .transition(legal.session, 'agreements', ag.id, 'submit_review')
      .expect(200);
    mid = await dash(legal.session, 'legal');
    expect(mid.counts.agreementsInReview).toBe(
      before.counts.agreementsInReview + 1,
    );
    expect(mid.counts.approvalsWaiting).toBe(0); // Legal pengusul, bukan penyetuju

    await f.transition(dir.session, 'agreements', ag.id, 'approve').expect(200);
    await as(app, legal.session)
      .patch(`${V}/agreements/${ag.id}`)
      .send({ signedDate: '2026-02-01' })
      .expect(200);
    await f
      .transition(legal.session, 'agreements', ag.id, 'mark_signed')
      .expect(200);
    const done = await dash(legal.session, 'legal');
    expect(done.counts.agreementsUnsigned).toBe(
      before.counts.agreementsUnsigned,
    );
    expect(done.counts.agreementsInReview).toBe(
      before.counts.agreementsInReview,
    );
  });

  it('Ops: produk belum siap dan beban kerja PIC Teknis mengikuti data', async () => {
    const ops = await loginAs(app, 'OPS');
    const cs = await loginAs(app, 'CS');
    const pic = await loginAs(app, 'PIC_TEKNIS');
    const before = await dash(ops.session, 'ops');
    const client = await f.client(cs.session);
    await f.product(cs.session, client.id, 'Produk Ops'); // sampel "belum"
    await as(app, ops.session)
      .post(`${V}/tasks`)
      .send({
        entityType: 'clients',
        entityId: client.id,
        title: 'Siapkan bahan',
        picUserId: String(pic.user.id),
      })
      .expect(201);
    const after = await dash(ops.session, 'ops');
    expect(after.counts.productsNotReady).toBe(
      before.counts.productsNotReady + 1,
    );
    expect(after.counts.openTasks).toBe(before.counts.openTasks + 1);
    const row = after.workload.find(
      (w: { userId: string }) => w.userId === String(pic.user.id),
    );
    expect(row).toMatchObject({ openTasks: 1 });
    // task tanpa deadline tidak pernah terlambat (BR-02: dihitung Deadline Engine dari deadline)
    expect(after.counts.overdueTasks).toBe(before.counts.overdueTasks);
  });

  it('Ops: bahan di bawah stok minimum menambah hitungan peringatan stok (FR-IN-07)', async () => {
    const ops = await loginAs(app, 'OPS');
    const total = async () => {
      const d = (await dash(ops.session, 'ops')).stockAlerts as {
        critical: number;
        warning: number;
        items: { severity: string; ref: { type: string } }[];
      };
      return d;
    };
    const before = await total();
    await as(app, ops.session)
      .post(`${V}/raw-materials`)
      .send({
        code: `RM-D${Date.now()}`,
        name: 'Bahan dashboard',
        uom: 'kg',
        minStock: '50',
      })
      .expect(201);
    const after = await total();
    expect(after.critical + after.warning).toBe(
      before.critical + before.warning + 1,
    );
    expect(after.items.length).toBeLessThanOrEqual(8);
    // kritis diurutkan lebih dulu
    const sev = after.items.map((i) => i.severity);
    expect(sev).toEqual(
      [...sev].sort((a, b) => (a === 'kritis' ? -1 : b === 'kritis' ? 1 : 0)),
    );
  });

  it('PIC Teknis: tugas terbuka miliknya bertambah dan tampil di daftar; Finance: angka tagihan berbentuk benar', async () => {
    const pic = await loginAs(app, 'PIC_TEKNIS');
    const cs = await loginAs(app, 'CS');
    const dir = await loginAs(app, 'DIR'); // hanya yang berhak delegasi boleh menugaskan ke PIC
    const get = async (s: Sess, role: string) =>
      (await as(app, s).get(`${V}/dashboard/${role}`).expect(200)).body as {
        counts: Counts;
        [k: string]: any;
      };
    const before = await get(pic.session, 'pic');
    const client = await f.client(cs.session);
    await as(app, dir.session)
      .post(`${V}/tasks`)
      .send({
        entityType: 'clients',
        entityId: client.id,
        title: 'Cek kemasan klien',
        picUserId: String(pic.user.id),
      })
      .expect(201);
    const after = await get(pic.session, 'pic');
    expect(after.counts.openTasks).toBe(before.counts.openTasks + 1);
    expect(
      after.upcomingTasks.some((t: { title: string }) =>
        t.title.includes('Cek kemasan'),
      ),
    ).toBe(true);

    const fin = await get((await loginAs(app, 'FINANCE')).session, 'finance');
    for (const k of [
      'requestsWaiting',
      'invoicesOutstanding',
      'invoicesOverdue',
      'paymentsToVerify',
      'openTasks',
      'approvalsWaiting',
    ])
      expect(typeof fin.counts[k]).toBe('number');
    expect(Array.isArray(fin.requests)).toBe(true);
    expect(Array.isArray(fin.paymentsToVerify)).toBe(true);
  });

  it('NEGATIF: dashboard hanya untuk perannya; setiap peran hanya boleh dashboard miliknya, Direktur boleh semuanya', async () => {
    const roles = {
      CS: await loginAs(app, 'CS'),
      LEGAL: await loginAs(app, 'LEGAL'),
      OPS: await loginAs(app, 'OPS'),
      PIC_TEKNIS: await loginAs(app, 'PIC_TEKNIS'),
      FINANCE: await loginAs(app, 'FINANCE'),
      DIR: await loginAs(app, 'DIR'),
    };
    const allowed: Record<string, string[]> = {
      cs: ['CS', 'DIR'],
      legal: ['LEGAL', 'DIR'],
      ops: ['OPS', 'DIR'],
      pic: ['PIC_TEKNIS', 'DIR'],
      finance: ['FINANCE', 'DIR'],
    };
    for (const [dashboard, ok] of Object.entries(allowed))
      for (const [role, who] of Object.entries(roles)) {
        const res = await as(app, who.session).get(
          `${V}/dashboard/${dashboard}`,
        );
        expect([role, dashboard, res.status]).toEqual([
          role,
          dashboard,
          ok.includes(role) ? 200 : 403,
        ]);
      }
    // tanpa login
    await as(app, { cookie: '', csrf: '' })
      .get(`${V}/dashboard/cs`)
      .expect(401);
  });
});
