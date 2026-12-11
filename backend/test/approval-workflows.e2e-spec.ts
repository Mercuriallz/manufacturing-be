import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Wf = {
  id: string;
  transactionType: string;
  mode: string;
  isActive: boolean;
  requestCount: number;
  steps: { stepKind: string; roleCode: string }[];
};

/** Matriks approval sebagai konfigurasi (aturan emas #8): hanya Direktur, rentang tidak boleh bertumpuk, alur terpakai terkunci. */
describe('Matriks approval (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let dirRole: string;
  let opsRole: string;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    prisma = app.get(PrismaService);
    f = flow(app, storage);
    const roles = await prisma.raw.role.findMany({
      where: { code: { in: ['DIR', 'OPS'] } },
    });
    dirRole = String(roles.find((r) => r.code === 'DIR')!.id);
    opsRole = String(roles.find((r) => r.code === 'OPS')!.id);
  });
  afterAll(() => app.close());

  const steps = (...k: [string, string][]) =>
    k.map(([stepKind, roleId]) => ({ stepKind, roleId }));
  const body = (over: Record<string, unknown> = {}) => ({
    transactionType: 'po',
    mode: 'salah_satu',
    isActive: false,
    steps: steps(['setujui', dirRole]),
    ...over,
  });

  it('daftar memuat alur bawaan dengan langkah dan peran', async () => {
    const dir = await loginAs(app, 'DIR');
    const res = (
      await as(app, dir.session).get(`${V}/approval-workflows`).expect(200)
    ).body as { data: Wf[] };
    const po = res.data.find((w) => w.transactionType === 'po')!;
    expect(po.isActive).toBe(true);
    expect(po.steps[0]).toMatchObject({ stepKind: 'setujui', roleCode: 'DIR' });
  });

  it('DITOLAK: selain Direktur tidak dapat membuat atau mengubah alur', async () => {
    const ops = await loginAs(app, 'OPS');
    const legal = await loginAs(app, 'LEGAL');
    await as(app, ops.session)
      .post(`${V}/approval-workflows`)
      .send(body())
      .expect(403);
    const dir = await loginAs(app, 'DIR');
    const list = (
      await as(app, dir.session).get(`${V}/approval-workflows`).expect(200)
    ).body as { data: Wf[] };
    await as(app, legal.session)
      .put(`${V}/approval-workflows/${list.data[0].id}`)
      .send({
        mode: 'salah_satu',
        isActive: true,
        steps: steps(['setujui', dirRole]),
      })
      .expect(403);
  });

  it('DITOLAK: tanpa langkah setujui, rentang terbalik, rentang bertumpuk dengan alur aktif', async () => {
    const dir = await loginAs(app, 'DIR');
    const post = (b: object) =>
      as(app, dir.session).post(`${V}/approval-workflows`).send(b);
    const noApprover = await post(
      body({ steps: steps(['periksa', opsRole]) }),
    ).expect(422);
    expect(
      (noApprover.body as { reasons: { code: string }[] }).reasons[0].code,
    ).toBe('WORKFLOW_NEEDS_APPROVER');
    const inverted = await post(
      body({ minValue: '100.00', maxValue: '10.00' }),
    ).expect(422);
    expect(
      (inverted.body as { reasons: { code: string }[] }).reasons[0].code,
    ).toBe('WORKFLOW_RANGE_INVALID');
    const overlap = await post(
      body({ isActive: true, minValue: '0', maxValue: '1000' }),
    ).expect(422);
    expect(
      (overlap.body as { reasons: { code: string }[] }).reasons[0].code,
    ).toBe('WORKFLOW_RANGE_OVERLAP');
    await post(body({ transactionType: 'invoice' })).expect(400);
  });

  it('Direktur membuat alur nonaktif, mengubahnya, dan perubahan tercatat di riwayat', async () => {
    const dir = await loginAs(app, 'DIR');
    const created = (
      await as(app, dir.session)
        .post(`${V}/approval-workflows`)
        .send(
          body({
            minValue: '500000000',
            steps: steps(['periksa', opsRole], ['setujui', dirRole]),
          }),
        )
        .expect(201)
    ).body as Wf;
    expect(created.steps.map((s) => s.stepKind)).toEqual([
      'periksa',
      'setujui',
    ]);
    const upd = (
      await as(app, dir.session)
        .put(`${V}/approval-workflows/${created.id}`)
        .send({
          minValue: '500000000',
          mode: 'semua_berurutan',
          isActive: false,
          steps: steps(['periksa', opsRole], ['setujui', dirRole]),
        })
        .expect(200)
    ).body as Wf;
    expect(upd.mode).toBe('semua_berurutan');
    const log = await prisma.raw.activityLog.findFirst({
      where: {
        entityType: 'approval_workflows',
        entityId: BigInt(created.id),
        action: 'approval_workflow.updated',
      },
    });
    expect(log).not.toBeNull();
  });

  it('alur yang dipakai permintaan berjalan: langkah terkunci (422 WORKFLOW_IN_USE), tanpa mengubah langkah tetap boleh', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const dir = await loginAs(app, 'DIR');
    const cs = await loginAs(app, 'CS');
    const c = await f.client(cs.session);
    const proj = (
      await as(app, legal.session)
        .post(`${V}/projects`)
        .send({ clientId: c.id, name: 'X' })
        .expect(201)
    ).body as { id: string };
    const ag = (
      await as(app, legal.session)
        .post(`${V}/agreements`)
        .send({ projectId: proj.id, agreementNo: `PKS/${Date.now()}` })
        .expect(201)
    ).body as { id: string };
    await f.document(legal.session, [
      { entityType: 'agreements', entityId: ag.id },
    ]);
    await f
      .transition(legal.session, 'agreements', ag.id, 'submit_review')
      .expect(200);

    const list = (
      await as(app, dir.session).get(`${V}/approval-workflows`).expect(200)
    ).body as { data: Wf[] };
    const wf = list.data.find((w) => w.transactionType === 'agreement')!;
    expect(wf.requestCount).toBeGreaterThanOrEqual(1);
    const locked = await as(app, dir.session)
      .put(`${V}/approval-workflows/${wf.id}`)
      .send({
        mode: wf.mode,
        isActive: true,
        steps: steps(['periksa', opsRole], ['setujui', dirRole]),
      })
      .expect(422);
    expect(
      (locked.body as { reasons: { code: string }[] }).reasons[0].code,
    ).toBe('WORKFLOW_IN_USE');
    await as(app, dir.session)
      .put(`${V}/approval-workflows/${wf.id}`)
      .send({
        mode: wf.mode,
        isActive: true,
        steps: steps(['setujui', dirRole]),
      })
      .expect(200);
  });
});
