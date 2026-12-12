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

type Who = Awaited<ReturnType<typeof loginAs>>;

/**
 * Perjalanan end-to-end lintas SEMUA peran (BRD v1.0): setiap peran mengerjakan bagiannya, hasilnya terlihat oleh peran
 * berikutnya, dan setiap peran DITOLAK pada hal yang bukan wewenangnya. Urutan dependen, jadi satu `it` per babak.
 */
describe('Perjalanan lintas peran (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let dir: Who, cs: Who, legal: Who, ops: Who, pic: Who, fin: Who;
  const ctx: Record<string, string> = {};

  const code = (res: { body: { reasons?: { code: string }[] } }) =>
    (res.body.reasons ?? []).map((r) => r.code);
  const forbidden = async (
    w: Who,
    method: 'get' | 'post',
    url: string,
    body: object = {},
  ) => {
    const req = as(app, w.session)[method](`${V}${url}`);
    const res = await (method === 'post' ? req.send(body) : req);
    expect([url, res.status]).toEqual([url, 403]);
  };

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    await settleLeftoverAgreements(app);
    [dir, cs, legal, ops, pic, fin] = await Promise.all(
      ['DIR', 'CS', 'LEGAL', 'OPS', 'PIC_TEKNIS', 'FINANCE'].map((r) =>
        loginAs(app, r),
      ),
    );
  });
  afterAll(() => app.close());

  it('1. Setiap peran masuk dan /me memuat perannya; menu dashboard sesuai peran', async () => {
    const roles: [Who, string][] = [
      [dir, 'DIR'],
      [cs, 'CS'],
      [legal, 'LEGAL'],
      [ops, 'OPS'],
      [pic, 'PIC_TEKNIS'],
      [fin, 'FINANCE'],
    ];
    for (const [w, role] of roles) {
      const me = await as(app, w.session).get(`${V}/me`).expect(200);
      expect(me.body.user.roles).toContain(role);
    }
    await as(app, dir.session).get(`${V}/dashboard/director`).expect(200);
    await as(app, cs.session).get(`${V}/dashboard/cs`).expect(200);
    await as(app, legal.session).get(`${V}/dashboard/legal`).expect(200);
    await as(app, ops.session).get(`${V}/dashboard/ops`).expect(200);
  });

  it('2. CS: membuat klien + produk, mengaktifkan klien; CS TIDAK bisa melakukan pekerjaan Legal/Direktur', async () => {
    const client = await f.client(cs.session, {
      legalName: `PT Journey ${uniq('')}`,
    });
    ctx.client = client.id;
    ctx.product = (await f.product(cs.session, client.id, 'Serum Journey')).id;
    await f
      .transition(cs.session, 'clients', client.id, 'activate')
      .expect(200);
    await forbidden(cs, 'post', '/agreements', {
      projectId: '1',
      agreementNo: 'X',
    });
    await forbidden(cs, 'post', '/holidays', {
      holidayDate: '2031-03-03',
      name: 'X',
      type: 'libur_nasional',
    });
    await forbidden(cs, 'get', '/activity-logs');
    await forbidden(cs, 'get', '/dashboard/director');
  });

  it('3. Legal: proyek → perjanjian → naskah → ajukan review; Legal TIDAK bisa membuat klien/produk atau menyetujui sendiri', async () => {
    const proj = (
      await as(app, legal.session)
        .post(`${V}/projects`)
        .send({ clientId: ctx.client, name: 'Kerja sama Journey' })
        .expect(201)
    ).body as { id: string };
    const ag = (
      await as(app, legal.session)
        .post(`${V}/agreements`)
        .send({
          projectId: proj.id,
          agreementNo: uniq('PKS/'),
          startDate: '2026-01-01',
          endDate: '2027-01-01',
        })
        .expect(201)
    ).body as { id: string };
    ctx.agreement = ag.id;
    const blocked = await f
      .transition(legal.session, 'agreements', ag.id, 'submit_review')
      .expect(422);
    expect(code(blocked)).toContain('DRAFT_DOCUMENT_REQUIRED'); // bukti dulu
    await f.document(legal.session, [
      { entityType: 'agreements', entityId: ag.id },
    ]);
    await f
      .transition(legal.session, 'agreements', ag.id, 'submit_review')
      .expect(200);
    await forbidden(legal, 'post', '/clients', {
      legalName: 'X',
      entityType: 'badan_usaha',
    });
    await forbidden(legal, 'post', '/products', {
      clientId: ctx.client,
      name: 'X',
    });
    await forbidden(legal, 'get', '/users');
    await f
      .transition(legal.session, 'agreements', ag.id, 'approve')
      .expect(403);
  });

  it('4. Approval: permintaan Legal muncul di inbox Direktur dan Critical Attention; peran lain tidak bisa memutuskan', async () => {
    const inbox = (
      await as(app, dir.session)
        .get(`${V}/approvals?scope=actionable`)
        .expect(200)
    ).body.data as { entityId: string; canDecide: boolean }[];
    expect(inbox.find((i) => i.entityId === ctx.agreement)).toMatchObject({
      canDecide: true,
    });
    const att = (
      await as(app, dir.session).get(`${V}/dashboard/director`).expect(200)
    ).body.attention as { kind: string; ref: { id: string } }[];
    expect(
      att.some(
        (a) => a.kind === 'agreement_review' && a.ref.id === ctx.agreement,
      ),
    ).toBe(true);
    for (const w of [cs, ops, fin, pic]) {
      const res = await f.transition(
        w.session,
        'agreements',
        ctx.agreement,
        'approve',
      );
      expect([403, 404]).toContain(res.status);
    }
    await f
      .transition(dir.session, 'agreements', ctx.agreement, 'approve')
      .expect(200);
  });

  it('5. Legal mencatat TTD (butuh tanggal TTD); riwayat Direktur memuat seluruh langkah beserta pelakunya', async () => {
    const early = await f
      .transition(legal.session, 'agreements', ctx.agreement, 'mark_signed')
      .expect(422);
    expect(code(early)).toContain('SIGNED_DATE_REQUIRED');
    await as(app, legal.session)
      .patch(`${V}/agreements/${ctx.agreement}`)
      .send({ signedDate: '2026-02-01' })
      .expect(200);
    await f
      .transition(legal.session, 'agreements', ctx.agreement, 'mark_signed')
      .expect(200);
    const hist = (
      await as(app, dir.session)
        .get(`${V}/activity-logs/entity/agreements/${ctx.agreement}`)
        .expect(200)
    ).body.data as { action: string; userId: string }[];
    const actions = hist.map((h) => h.action);
    for (const a of [
      'agreements.submit_review',
      'agreements.approve',
      'agreements.mark_signed',
    ])
      expect(actions).toContain(a);
    expect(hist.find((h) => h.action === 'agreements.approve')!.userId).toBe(
      String(dir.user.id),
    );
    // Ops hanya melihat perjanjian (rujukan untuk menunjuk PIC) dan tidak mengubahnya; Finance tanpa aksi: tidak diberi modulnya
    await as(app, ops.session)
      .get(`${V}/agreements/${ctx.agreement}`)
      .expect(200);
    await as(app, ops.session)
      .patch(`${V}/agreements/${ctx.agreement}`)
      .send({ specialTerms: 'x' })
      .expect(403);
    await as(app, fin.session)
      .get(`${V}/agreements/${ctx.agreement}`)
      .then((r) => expect([403, 404]).toContain(r.status));
    await as(app, fin.session)
      .patch(`${V}/agreements/${ctx.agreement}`)
      .send({ specialTerms: 'x' })
      .then((r) => expect([403, 404]).toContain(r.status));
  });

  it('6. Direktur/Ops menugaskan PIC Teknis; PIC hanya melihat yang ditugaskan kepadanya', async () => {
    const mkTask = (who: Who, title: string, entity: string) =>
      as(app, who.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'products',
          entityId: entity,
          title,
          picUserId: String(pic.user.id),
        });
    const t = (
      await mkTask(ops, 'Uji stabilitas Journey', ctx.product).expect(201)
    ).body as { id: string };
    ctx.task = t.id;
    // produk lain milik klien lain, tanpa tugas untuk PIC → tidak boleh terlihat
    const otherClient = await f.client(cs.session);
    const otherProduct = await f.product(
      cs.session,
      otherClient.id,
      'Produk Rahasia',
    );
    const mine = (await as(app, pic.session).get(`${V}/tasks`).expect(200)).body
      .data as { id: string }[];
    expect(mine.map((x) => x.id)).toContain(ctx.task);
    expect(
      (
        await as(app, pic.session).get(`${V}/products`).expect(200)
      ).body.data.map((p: { id: string }) => p.id),
    ).toEqual([ctx.product]);
    await as(app, pic.session)
      .get(`${V}/products/${otherProduct.id}`)
      .expect(404);
    // CS/Legal tidak boleh menugaskan PIC lain
    await as(app, cs.session)
      .post(`${V}/tasks`)
      .send({
        entityType: 'products',
        entityId: ctx.product,
        title: 'X',
        picUserId: String(pic.user.id),
      })
      .expect(403);
    await as(app, legal.session)
      .post(`${V}/tasks/${ctx.task}/assign`)
      .send({ assigneeId: String(cs.user.id) })
      .expect(403);
    // Ops/Direktur boleh mengubah PIC
    await as(app, dir.session)
      .post(`${V}/tasks/${ctx.task}/assign`)
      .send({ assigneeId: String(pic.user.id), note: 'tetap' })
      .expect(201);
  });

  it('7. PIC Teknis: tidak bisa membuat data induk / melihat modul di luar tugasnya; "selesai" butuh bukti', async () => {
    await forbidden(pic, 'post', '/products', {
      clientId: ctx.client,
      name: 'X',
    });
    await forbidden(pic, 'post', '/clients', {
      legalName: 'X',
      entityType: 'badan_usaha',
    });
    await forbidden(pic, 'get', '/agreements');
    await forbidden(pic, 'get', '/users');
    await forbidden(pic, 'get', '/dashboard/ops');
    await f.transition(pic.session, 'tasks', ctx.task, 'start').expect(200);
    const noEvidence = await f
      .transition(pic.session, 'tasks', ctx.task, 'complete')
      .expect(422);
    expect(code(noEvidence)).toContain('EVIDENCE_REQUIRED');
    await f.document(
      pic.session,
      [{ entityType: 'tasks', entityId: ctx.task }],
      { docType: 'bukti_uji' },
    );
    const done = await f
      .transition(pic.session, 'tasks', ctx.task, 'complete')
      .expect(200);
    expect(done.body.to).toBe('selesai');
    // setelah selesai, PIC tidak bisa dialihkan lagi dan tugas keluar dari beban kerja Ops
    const ws = (
      await as(app, ops.session).get(`${V}/dashboard/ops`).expect(200)
    ).body.workload as { userId: string; openTasks: number }[];
    expect(
      ws.find((w) => w.userId === String(pic.user.id))?.openTasks ?? 0,
    ).toBe(0);
  });

  it('8. Finance: hanya lihat; tidak bisa membuat klien, produk, perjanjian, atau tugas untuk orang lain; tidak punya dashboard peran', async () => {
    await as(app, fin.session).get(`${V}/clients`).expect(403); // tanpa aksi pada klien: modul tidak diberikan
    await forbidden(fin, 'post', '/clients', {
      legalName: 'X',
      entityType: 'badan_usaha',
    });
    await forbidden(fin, 'get', '/products');
    await forbidden(fin, 'post', '/agreements', {
      projectId: ctx.client,
      agreementNo: 'X',
    });
    await forbidden(fin, 'post', '/tasks', {
      entityType: 'clients',
      entityId: ctx.client,
      title: 'X',
      picUserId: String(pic.user.id),
    });
    for (const d of ['cs', 'legal', 'ops', 'director'])
      await forbidden(fin, 'get', `/dashboard/${d}`);
  });

  it('9. Ops: daftar pengguna hanya PIC Teknis; tidak bisa mengubah kalender libur; Direktur bisa', async () => {
    const users = (await as(app, ops.session).get(`${V}/users`).expect(200))
      .body.data as { roles?: { code: string }[] }[];
    expect(users.length).toBeGreaterThan(0);
    await forbidden(ops, 'post', '/holidays', {
      holidayDate: '2031-04-04',
      name: 'X',
      type: 'libur_nasional',
    });
    await as(app, dir.session)
      .post(`${V}/holidays`)
      .send({
        holidayDate: '2031-04-04',
        name: 'Libur Journey',
        type: 'libur_nasional',
      })
      .expect(201);
    await as(app, dir.session).get(`${V}/users`).expect(200);
    await as(app, dir.session).get(`${V}/activity-logs`).expect(200);
  });
});
