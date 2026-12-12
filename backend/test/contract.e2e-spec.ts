import { INestApplication } from '@nestjs/common';
import { z } from 'zod';
import * as R from '../src/contracts/responses';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs, uniq } from './support/helpers';

/**
 * Kontrak response: tiap respons asli harus persis cocok dengan skema yang dipublikasikan ke OpenAPI (dan dipakai Orval
 * di frontend). Field baru di respons yang belum ada di skema, atau sebaliknya, membuat test ini gagal.
 */
describe('Kontrak response API (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
  });
  afterAll(() => app.close());

  function conforms(schema: z.ZodType, body: unknown) {
    const parsed = schema.parse(body); // melempar bila bentuk/enum salah
    expect(JSON.parse(JSON.stringify(parsed))).toEqual(body); // tidak ada field yang lolos tanpa skema
  }

  it('klien, produk, proyek, task, perjanjian, dokumen, activity log, transisi, dan /me sesuai skema', async () => {
    const cs = await loginAs(app, 'CS');
    const legal = await loginAs(app, 'LEGAL');
    const ops = await loginAs(app, 'OPS');
    const dir = await loginAs(app, 'DIR');
    const get = async (s: typeof cs.session, url: string) =>
      (await as(app, s).get(`${V}${url}`).expect(200)).body as unknown;

    // /me
    conforms(R.me, await get(cs.session, '/me'));

    // peran + izin modul (layar Hak Akses Modul)
    conforms(z.array(R.roleWithPermissions), await get(dir.session, '/roles'));

    // dashboard Direktur
    conforms(
      R.dashboardDirector,
      await get(dir.session, '/dashboard/director'),
    );

    // klien
    const created = (
      await as(app, cs.session)
        .post(`${V}/clients`)
        .send({
          legalName: `PT ${uniq('Kontrak')}`,
          entityType: 'badan_usaha',
          contacts: [{ name: 'Budi', isPrimary: true }],
        })
        .expect(201)
    ).body as { id: string };
    conforms(R.clientCreated, created);
    conforms(R.clientDetail, await get(cs.session, `/clients/${created.id}`));
    conforms(R.paginated(R.client), await get(cs.session, '/clients'));
    conforms(
      R.client,
      (
        await as(app, cs.session)
          .patch(`${V}/clients/${created.id}`)
          .send({ brandName: 'Glow' })
          .expect(200)
      ).body,
    );
    conforms(
      R.clientContact,
      (
        await as(app, cs.session)
          .post(`${V}/clients/${created.id}/contacts`)
          .send({ name: 'Sari' })
          .expect(201)
      ).body,
    );

    // transisi
    conforms(
      R.availableTransitions,
      await get(cs.session, `/clients/${created.id}/available-transitions`),
    );
    const tr = await f
      .transition(cs.session, 'clients', created.id, 'activate')
      .expect(200);
    conforms(R.transitionResult, tr.body);

    // produk + sampel
    const p = await f.product(cs.session, created.id);
    conforms(R.product, await get(cs.session, `/products/${p.id}`));
    conforms(
      R.paginated(R.product),
      await get(cs.session, `/products?clientId=${created.id}`),
    );
    for (const a of ['start_development', 'mark_ready', 'send_to_client'])
      await f.transition(cs.session, 'products', p.id, a).expect(200);
    conforms(
      z.array(R.sampleIteration),
      await get(cs.session, `/products/${p.id}/samples`),
    );
    const resp = await as(app, cs.session)
      .post(`${V}/products/${p.id}/samples/response`)
      .send({
        result: 'revisi',
        clientResponseDate: '2026-12-01',
        revisionNotes: 'x',
      })
      .expect(201);
    conforms(R.sampleIteration, resp.body);

    // proyek
    const proj = (
      await as(app, legal.session)
        .post(`${V}/projects`)
        .send({ clientId: created.id, name: 'P', productIds: [p.id] })
        .expect(201)
    ).body as { id: string };
    conforms(R.projectCreated, proj);
    conforms(R.projectDetail, await get(legal.session, `/projects/${proj.id}`));
    conforms(R.paginated(R.project), await get(legal.session, '/projects'));

    // task
    const task = (
      await as(app, ops.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'projects',
          entityId: proj.id,
          title: 'T',
          picUserId: String(ops.user.id),
        })
        .expect(201)
    ).body as { id: string };
    conforms(R.task, task);
    conforms(R.taskDetail, await get(ops.session, `/tasks/${task.id}`));
    conforms(R.paginated(R.task), await get(ops.session, '/tasks'));

    // dokumen
    const docId = await f.document(legal.session, [
      { entityType: 'projects', entityId: proj.id },
    ]);
    conforms(R.documentDetail, await get(legal.session, `/documents/${docId}`));
    conforms(R.paginated(R.document), await get(legal.session, '/documents'));
    const up = (
      await as(app, legal.session)
        .post(`${V}/documents/upload-url`)
        .send({ fileName: 'a.pdf', mimeType: 'application/pdf', size: 10 })
        .expect(200)
    ).body;
    conforms(R.uploadUrl, up);

    // perjanjian
    const ag = (
      await as(app, legal.session)
        .post(`${V}/agreements`)
        .send({ projectId: proj.id, agreementNo: uniq('PKS/') })
        .expect(201)
    ).body as { id: string };
    conforms(R.agreement, ag);
    conforms(
      R.agreementDetail,
      await get(legal.session, `/agreements/${ag.id}`),
    );
    conforms(
      R.paginated(R.agreementListItem),
      await get(legal.session, '/agreements'),
    );

    // approval + riwayat perjanjian
    await f.document(legal.session, [
      { entityType: 'agreements', entityId: ag.id },
    ]);
    await f
      .transition(legal.session, 'agreements', ag.id, 'submit_review')
      .expect(200);
    const inboxPage = (await get(
      dir.session,
      `/approvals?scope=all&entityType=agreements&entityId=${ag.id}`,
    )) as { data: { id: string }[] };
    expect(inboxPage.data).toHaveLength(1);
    conforms(R.paginated(R.approvalRequest), inboxPage);
    conforms(
      R.approvalRequestDetail,
      await get(dir.session, `/approvals/${inboxPage.data[0].id}`),
    );
    conforms(
      R.paginated(R.activityLog),
      await get(dir.session, `/activity-logs/entity/agreements/${ag.id}`),
    );

    // dashboard per peran
    const cs2 = cs;
    conforms(R.dashboardCs, await get(cs2.session, '/dashboard/cs'));
    conforms(R.dashboardLegal, await get(legal.session, '/dashboard/legal'));
    conforms(R.dashboardOps, await get(ops.session, '/dashboard/ops'));

    // Notifikasi BPOM
    const bProd = (
      await as(app, cs.session)
        .post(`${V}/products`)
        .send({ clientId: created.id, name: 'Produk BPOM kontrak' })
        .expect(201)
    ).body as { id: string };
    const bp = await as(app, cs.session)
      .post(`${V}/bpom-notifications`)
      .send({ productId: bProd.id })
      .expect(201);
    conforms(R.bpom, bp.body);
    conforms(
      R.bpomDetail,
      await get(cs.session, `/bpom-notifications/${bp.body.id}`),
    );
    conforms(
      R.paginated(R.bpom),
      await get(cs.session, '/bpom-notifications?open=true'),
    );
    conforms(
      R.bpom,
      (
        await as(app, cs.session)
          .patch(`${V}/bpom-notifications/${bp.body.id}`)
          .send({ submittedDate: '2027-01-02', notificationNo: 'NAKONTRAK' })
          .expect(200)
      ).body,
    );
    await as(app, cs.session)
      .post(`${V}/bpom-notifications/${bp.body.id}/transitions`)
      .send({ action: 'cancel' })
      .expect(200);

    // Deadline Engine & notifikasi
    const created2 = await as(app, legal.session)
      .post(`${V}/deadlines`)
      .send({
        ruleCode: 'DL-10',
        entityType: 'clients',
        entityId: created.id,
        eventDate: '2027-03-01',
      })
      .expect(201);
    conforms(R.deadline, created2.body);
    conforms(
      R.deadlineDetail,
      await get(legal.session, `/deadlines/${created2.body.id}`),
    );
    conforms(
      R.paginated(R.deadline),
      await get(legal.session, '/deadlines?scope=open'),
    );
    const rules = (await get(legal.session, '/deadline-rules')) as unknown[];
    for (const r of rules) conforms(R.deadlineRule, r);
    conforms(
      R.paginated(R.notification),
      await get(legal.session, '/notifications'),
    );
    conforms(
      R.deadline,
      (
        await as(app, legal.session)
          .post(`${V}/deadlines/${created2.body.id}/cancel`)
          .send({ reason: 'uji kontrak' })
          .expect(201)
      ).body,
    );

    // activity log
    conforms(
      R.paginated(R.activityLog),
      await get(cs.session, `/activity-logs/entity/clients/${created.id}`),
    );
    conforms(
      R.paginated(R.activityLog),
      await get(dir.session, '/activity-logs'),
    );
  });
});
