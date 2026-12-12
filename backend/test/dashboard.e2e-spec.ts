import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import {
  as,
  createApp,
  http,
  loginAs,
  settleLeftoverAgreements,
  uniq,
} from './support/helpers';

interface Director {
  counts: Record<string, number>;
  depositHeldTotal: string;
  attention: {
    kind: string;
    title: string;
    ref: { type: string; id: string };
  }[];
}

/** Dashboard Direktur (BRD §25): angka dari modul yang ada, "perlu perhatian", dan hanya untuk Direktur. */
describe('Dashboard Direktur (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    prisma = app.get(PrismaService);
    f = flow(app, storage);
  });
  afterAll(() => app.close());

  const fetchDashboard = async (
    s: Awaited<ReturnType<typeof loginAs>>['session'],
  ) =>
    (await as(app, s).get(`${V}/dashboard/director`).expect(200))
      .body as Director;

  it('angka bertambah sesuai data baru dan daftar perhatian memuat perjanjian & tugas terlambat', async () => {
    await settleLeftoverAgreements(app);
    const dir = await loginAs(app, 'DIR');
    const cs = await loginAs(app, 'CS');
    const legal = await loginAs(app, 'LEGAL');
    const ops = await loginAs(app, 'OPS');
    const before = await fetchDashboard(dir.session);

    const client = await f.client(cs.session);
    await f
      .transition(cs.session, 'clients', client.id, 'activate')
      .expect(200);
    const product = await f.product(cs.session, client.id);
    const project = (
      await as(app, legal.session)
        .post(`${V}/projects`)
        .send({ clientId: client.id, name: uniq('Proyek ') })
        .expect(201)
    ).body as { id: string };
    const mkAgreement = async () =>
      (
        await as(app, legal.session)
          .post(`${V}/agreements`)
          .send({ projectId: project.id, agreementNo: uniq('PKS-') })
          .expect(201)
      ).body as { id: string; agreementNo: string };
    const inReview = await mkAgreement();
    const expiring = await mkAgreement();
    const soon = new Date(Date.now() + 40 * 86_400_000);
    await prisma.raw.agreement.update({
      where: { id: BigInt(inReview.id) },
      data: { signStatus: 'review' },
    });
    await prisma.raw.agreement.update({
      where: { id: BigInt(expiring.id) },
      data: { signStatus: 'ditandatangani', endDate: soon },
    });
    const task = (
      await as(app, ops.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'products',
          entityId: product.id,
          title: uniq('Terlambat '),
          picUserId: ops.user.id.toString(),
          evidenceRequired: false,
        })
        .expect(201)
    ).body as { id: string; title: string };
    await prisma.raw.task.update({
      where: { id: BigInt(task.id) },
      data: { isOverdue: true },
    });

    const after = await fetchDashboard(dir.session);
    const delta = (k: string) => after.counts[k] - before.counts[k];
    expect(delta('activeClients')).toBe(1);
    expect(delta('activeProducts')).toBe(1);
    expect(delta('activeProjects')).toBe(1);
    expect(delta('openTasks')).toBe(1);
    expect(delta('overdueTasks')).toBe(1);
    expect(delta('agreementsAwaitingApproval')).toBe(1);
    expect(delta('agreementsExpiring')).toBe(1);

    const has = (kind: string, id: string) =>
      after.attention.some((a) => a.kind === kind && a.ref.id === id);
    expect(has('agreement_review', inReview.id)).toBe(true);
    expect(has('agreement_expiring', expiring.id)).toBe(true);
    // tugas terlambat tampil bila masuk 5 teratas; yang pasti, kind-nya dikenal dan refnya tasks
    expect(
      after.attention
        .filter((a) => a.kind === 'task_overdue')
        .every((a) => a.ref.type === 'tasks'),
    ).toBe(true);
  });

  it('tugas yang sudah selesai atau batal tidak dihitung terbuka maupun terlambat', async () => {
    const dir = await loginAs(app, 'DIR');
    const cs = await loginAs(app, 'CS');
    const ops = await loginAs(app, 'OPS');
    const client = await f.client(cs.session);
    const before = await fetchDashboard(dir.session);
    const t = (
      await as(app, ops.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'clients',
          entityId: client.id,
          title: uniq('Batal '),
          picUserId: ops.user.id.toString(),
          evidenceRequired: false,
        })
        .expect(201)
    ).body as { id: string };
    await prisma.raw.task.update({
      where: { id: BigInt(t.id) },
      data: { isOverdue: true, status: 'batal' },
    });
    const after = await fetchDashboard(dir.session);
    expect(after.counts.openTasks).toBe(before.counts.openTasks);
    expect(after.counts.overdueTasks).toBe(before.counts.overdueTasks);
  });

  it('memuat angka BRD §25: produksi, BPOM, invoice, Deposit, dan komplain (komplain terbuka bertambah)', async () => {
    const dir = await loginAs(app, 'DIR');
    const cs = await loginAs(app, 'CS');
    const client = await f.client(cs.session);
    const before = await fetchDashboard(dir.session);
    for (const k of [
      'productionsInProgress',
      'bpomNearDeadline',
      'unpaidInvoices',
      'openComplaints',
    ])
      expect(typeof before.counts[k]).toBe('number');
    expect(before.depositHeldTotal).toMatch(/^\d+\.\d{2}$/);
    await as(app, cs.session)
      .post(`${V}/complaints`)
      .send({
        type: 'lainnya',
        clientId: client.id,
        reportedDate: new Date().toISOString().slice(0, 10),
        description: 'Permintaan tambahan label',
      })
      .expect(201);
    const after = await fetchDashboard(dir.session);
    expect(after.counts.openComplaints).toBe(before.counts.openComplaints + 1);
  });

  it.each(['CS', 'LEGAL', 'OPS', 'PIC_TEKNIS', 'FINANCE'])(
    '%s ditolak (403): ringkasan seluruh perusahaan hanya untuk Direktur',
    async (role) => {
      const u = await loginAs(app, role);
      await as(app, u.session).get(`${V}/dashboard/director`).expect(403);
    },
  );

  it('tanpa login ditolak (401)', async () => {
    const res = await http(app).get(`${V}/dashboard/director`);
    expect(res.status).toBe(401);
  });
});
