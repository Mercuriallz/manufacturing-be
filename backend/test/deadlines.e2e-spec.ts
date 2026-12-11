import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { DeadlineSchedulerService } from '../src/modules/deadlines/deadline-scheduler.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import {
  as,
  createApp,
  createUser,
  http,
  login,
  loginAs,
} from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (v: string | Date) => new Date(v).toISOString().slice(0, 10);

interface Dl {
  id: string;
  status: string;
  dueDate: string;
  eventDate: string;
  daysLeft: number | null;
}

/** Deadline Engine (BE spec §7, BR-02, BR-05): hitung dari tanggal peristiwa, pengingat idempoten, terlambat dihitung sistem. */
describe('Deadline Engine (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let scheduler: DeadlineSchedulerService;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  const createdDeadlines: bigint[] = [];
  const createdTasks: bigint[] = [];

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    prisma = app.get(PrismaService);
    scheduler = app.get(DeadlineSchedulerService);
    f = flow(app, storage);
  });
  afterAll(async () => {
    // jangan meninggalkan deadline/task uji: run harian bersifat global dan menandai task lintas suite
    await prisma.raw.task.updateMany({
      where: { id: { in: createdTasks } },
      data: { deletedAt: new Date() },
    });
    await prisma.raw.deadline.updateMany({
      where: { id: { in: createdDeadlines } },
      data: { deletedAt: new Date() },
    });
    await app.close();
  });

  function record(
    s: Sess,
    ruleCode: string,
    entityId: string,
    eventDate: string,
    entityType = 'clients',
  ) {
    return as(app, s)
      .post(`${V}/deadlines`)
      .send({ ruleCode, entityType, entityId, eventDate });
  }
  async function newDeadline(legal: Sess, eventDate = '2027-03-01') {
    const cs = await loginAs(app, 'CS');
    const c = await f.client(cs.session);
    const res = await record(legal, 'DL-10', c.id, eventDate).expect(201);
    const dl = res.body as Dl;
    createdDeadlines.push(BigInt(dl.id));
    return { client: c, dl };
  }

  it('Legal mencatat teguran diterima → due date = tanggal peristiwa + 14 hari kalender (DL-10), bukan dari now()', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const { dl } = await newDeadline(legal.session, '2027-03-01');
    expect(iso(dl.eventDate)).toBe('2027-03-01');
    expect(iso(dl.dueDate)).toBe('2027-03-15');
    expect(dl.status).toBe('berjalan');
    expect(dl.daysLeft).toBeGreaterThan(0);
  });

  it('filter rentang jatuh tempo (dueAfter..dueBefore) untuk kalender', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const { dl } = await newDeadline(legal.session, '2027-05-01'); // jatuh tempo 2027-05-15
    const inRange = await as(app, legal.session)
      .get(
        `${V}/deadlines?dueAfter=2027-05-01&dueBefore=2027-05-31&pageSize=100`,
      )
      .expect(200);
    expect(inRange.body.data.map((x: Dl) => x.id)).toContain(dl.id);
    const outRange = await as(app, legal.session)
      .get(
        `${V}/deadlines?dueAfter=2027-05-16&dueBefore=2027-05-31&pageSize=100`,
      )
      .expect(200);
    expect(outRange.body.data.map((x: Dl) => x.id)).not.toContain(dl.id);
    await as(app, legal.session)
      .get(`${V}/deadlines?dueAfter=bukan-tanggal`)
      .expect((r) => expect(r.status).toBe(400));
  });

  it('negatif: tanpa tanggal peristiwa ditolak (BR-05), peristiwa modul lain & rule nonaktif ditolak, peran yang bukan penanggung jawab 403', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const cs = await loginAs(app, 'CS');
    const c = await f.client(cs.session);
    await as(app, legal.session)
      .post(`${V}/deadlines`)
      .send({ ruleCode: 'DL-10', entityType: 'clients', entityId: c.id })
      .expect(400);
    // DL-01 dipicu BPOM, bukan dicatat manual
    const manual = await record(legal.session, 'DL-01', c.id, '2027-01-10');
    expect(manual.status).toBe(422);
    expect(manual.body.code).toBe('DEADLINE_EVENT_NOT_MANUAL');
    // DL-09 nonaktif (pemicu, bukan tenggat)
    const inactive = await record(legal.session, 'DL-09', c.id, '2027-01-10');
    expect(inactive.status).toBe(422);
    expect(inactive.body.code).toBe('DEADLINE_RULE_INACTIVE');
    // SLA tanpa angka tidak aktif
    expect(
      (await record(legal.session, 'SLA-01', c.id, '2027-01-10')).status,
    ).toBe(422);
    // CS bukan penanggung jawab DL-10; Finance/PIC pun tidak
    expect((await record(cs.session, 'DL-10', c.id, '2027-01-10')).status).toBe(
      403,
    );
    const fin = await loginAs(app, 'FINANCE');
    expect(
      (await record(fin.session, 'DL-10', c.id, '2027-01-10')).status,
    ).toBe(403);
    // entitas tidak ada
    expect(
      (await record(legal.session, 'DL-10', '999999999', '2027-01-10')).status,
    ).toBe(404);
  });

  it('koreksi tanggal peristiwa menghitung ulang due date dan mencatat nilai lama (§7.3)', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const { dl } = await newDeadline(legal.session, '2027-03-01');
    const res = await as(app, legal.session)
      .post(`${V}/deadlines/${dl.id}/reschedule`)
      .send({ eventDate: '2027-03-10', note: 'Tanggal terima di resi kurir' })
      .expect(201);
    expect(iso(res.body.dueDate)).toBe('2027-03-24');
    const log = await prisma.raw.activityLog.findFirst({
      where: {
        entityType: 'deadlines',
        entityId: BigInt(dl.id),
        action: 'deadline.rescheduled',
      },
    });
    expect(log).toBeTruthy();
    expect(JSON.stringify(log!.beforeData)).toContain('2027-03-15');
    expect(log!.note).toContain('resi kurir');
    // tab Riwayat deadline: koreksi terlihat oleh yang berhak, tidak oleh yang lain
    const hist = await as(app, legal.session)
      .get(`${V}/activity-logs/entity/deadlines/${dl.id}`)
      .expect(200);
    expect(
      (hist.body.data as { action: string }[]).map((h) => h.action),
    ).toContain('deadline.rescheduled');
    const stranger = await loginAs(app, 'PIC_TEKNIS');
    await as(app, stranger.session)
      .get(`${V}/activity-logs/entity/deadlines/${dl.id}`)
      .expect(404);
    // alasan koreksi wajib
    await as(app, legal.session)
      .post(`${V}/deadlines/${dl.id}/reschedule`)
      .send({ eventDate: '2027-03-11' })
      .expect(400);
  });

  it('pengingat: PIC diingatkan H-7, atasan H0/H+1, direktur eskalasi; menjalankan job dua kali tidak menggandakan', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const { client, dl } = await newDeadline(legal.session, '2027-05-01'); // due 2027-05-15
    const boss = await createUser(app, { role: 'OPS' });
    const pic = await createUser(app, { role: 'PIC_TEKNIS' });
    await prisma.raw.user.update({
      where: { id: pic.user.id },
      data: { supervisorId: boss.user.id },
    });
    const task = await prisma.raw.task.create({
      data: {
        entityType: 'clients',
        entityId: BigInt(client.id),
        title: 'Perbaiki kelalaian',
        picUserId: pic.user.id,
        status: 'proses',
        deadlineId: BigInt(dl.id),
        evidenceRequired: false,
      },
    });
    createdTasks.push(task.id);
    const picS = await login(app, pic.email, pic.password);
    const bossS = await login(app, boss.email, boss.password);

    const first = await scheduler.runDaily(d('2027-05-08')); // H-7
    expect(first.notificationsCreated).toBeGreaterThanOrEqual(1);
    const again = await scheduler.runDaily(d('2027-05-08'));
    expect(again.notificationsCreated).toBe(0);

    const mine = await as(app, picS).get(`${V}/notifications`).expect(200);
    const forDl = (
      mine.body.data as {
        deadlineId: string;
        offsetDays: number;
        message: string;
        readAt: string | null;
      }[]
    ).filter((n) => n.deadlineId === dl.id);
    expect(forDl).toHaveLength(1);
    expect(forDl[0].offsetDays).toBe(-7);
    expect(forDl[0].message).toContain('7 hari lagi');
    // atasan belum diberi tahu di H-7
    const bossList = await as(app, bossS).get(`${V}/notifications`).expect(200);
    expect(
      (bossList.body.data as { deadlineId: string }[]).some(
        (n) => n.deadlineId === dl.id,
      ),
    ).toBe(false);

    await scheduler.runDaily(d('2027-05-15')); // H0 → pic + atasan
    const bossH0 = await as(app, bossS).get(`${V}/notifications`).expect(200);
    expect(
      (bossH0.body.data as { deadlineId: string; offsetDays: number }[])
        .filter((n) => n.deadlineId === dl.id)
        .map((n) => n.offsetDays),
    ).toEqual([0]);

    // H+1: terlambat dihitung sistem (BR-02): deadline terlewat, task is_overdue
    await scheduler.runDaily(d('2027-05-16'));
    const detail = await as(app, picS)
      .get(`${V}/deadlines/${dl.id}`)
      .expect(200);
    expect(detail.body.status).toBe('terlewat');
    expect(detail.body.tasksByDeadline[0].isOverdue).toBe(true);
    const t = await as(app, picS).get(`${V}/tasks/${task.id}`).expect(200);
    expect(t.body.isOverdue).toBe(true);

    // notifikasi: hitung belum dibaca, tandai dibaca, tidak bisa membaca milik orang lain
    const unread = await as(app, picS)
      .get(`${V}/notifications/unread-count`)
      .expect(200);
    expect(unread.body.count).toBeGreaterThanOrEqual(2);
    const n = forDl[0] as unknown as { id: string };
    await as(app, picS).post(`${V}/notifications/${n.id}/read`).expect(201);
    await as(app, bossS).post(`${V}/notifications/${n.id}/read`).expect(404);
    await as(app, picS).post(`${V}/notifications/read-all`).expect(201);
    expect(
      (await as(app, picS).get(`${V}/notifications/unread-count`)).body.count,
    ).toBe(0);
  });

  it('menyelesaikan task (dengan guard bukti) memenuhi deadline-nya; deadline tertutup tidak dapat diubah lagi', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const { client, dl } = await newDeadline(legal.session, '2027-06-01');
    const pic = await createUser(app, { role: 'PIC_TEKNIS' });
    const withEvidence = await prisma.raw.task.create({
      data: {
        entityType: 'clients',
        entityId: BigInt(client.id),
        title: 'Butuh bukti',
        picUserId: pic.user.id,
        status: 'proses',
        deadlineId: BigInt(dl.id),
        evidenceRequired: true,
      },
    });
    createdTasks.push(withEvidence.id);
    const picS = await login(app, pic.email, pic.password);
    // tanpa bukti: ditolak, deadline tetap berjalan
    const denied = await f.transition(
      picS,
      'tasks',
      String(withEvidence.id),
      'complete',
    );
    expect(denied.status).toBe(422);
    expect(
      (await as(app, picS).get(`${V}/deadlines/${dl.id}`)).body.status,
    ).toBe('berjalan');

    await prisma.raw.task.update({
      where: { id: withEvidence.id },
      data: { evidenceRequired: false },
    });
    await f
      .transition(picS, 'tasks', String(withEvidence.id), 'complete')
      .expect(200);
    const after = await as(app, picS)
      .get(`${V}/deadlines/${dl.id}`)
      .expect(200);
    expect(after.body.status).toBe('terpenuhi');
    expect(after.body.fulfilledAt).toBeTruthy();
    expect(after.body.daysLeft).toBeNull();

    const again = await as(app, legal.session)
      .post(`${V}/deadlines/${dl.id}/cancel`)
      .send({ reason: 'salah input' });
    expect(again.status).toBe(422);
    expect(again.body.code).toBe('DEADLINE_CLOSED');
    expect(
      (
        await as(app, legal.session)
          .post(`${V}/deadlines/${dl.id}/fulfill`)
          .send({})
      ).status,
    ).toBe(422);
  });

  it('pembatalan wajib beralasan; deadline dibatalkan tidak ikut pengingat', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const { dl } = await newDeadline(legal.session, '2027-07-01');
    await as(app, legal.session)
      .post(`${V}/deadlines/${dl.id}/cancel`)
      .send({})
      .expect(400);
    const res = await as(app, legal.session)
      .post(`${V}/deadlines/${dl.id}/cancel`)
      .send({ reason: 'Peristiwa dibatalkan' })
      .expect(201);
    expect(res.body.status).toBe('dibatalkan');
    await scheduler.runDaily(d('2027-07-15'));
    const n = await prisma.raw.notification.count({
      where: { deadlineId: BigInt(dl.id) },
    });
    expect(n).toBe(0);
  });

  it('visibilitas: PIC hanya melihat deadline tugasnya, peran penanggung jawab melihat deadline rule-nya, peran lain tidak', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const { client, dl } = await newDeadline(legal.session, '2027-08-01');
    const pic = await createUser(app, { role: 'PIC_TEKNIS' });
    const other = await loginAs(app, 'PIC_TEKNIS');
    const t = await prisma.raw.task.create({
      data: {
        entityType: 'clients',
        entityId: BigInt(client.id),
        title: 'Tugas',
        picUserId: pic.user.id,
        status: 'proses',
        deadlineId: BigInt(dl.id),
      },
    });
    createdTasks.push(t.id);
    const picS = await login(app, pic.email, pic.password);
    await as(app, picS).get(`${V}/deadlines/${dl.id}`).expect(200);
    await as(app, other.session).get(`${V}/deadlines/${dl.id}`).expect(404);
    const otherList = await as(app, other.session)
      .get(`${V}/deadlines?pageSize=100`)
      .expect(200);
    expect((otherList.body.data as Dl[]).some((x) => x.id === dl.id)).toBe(
      false,
    );
    await as(app, legal.session).get(`${V}/deadlines/${dl.id}`).expect(200);
    const dir = await loginAs(app, 'DIR');
    await as(app, dir.session).get(`${V}/deadlines/${dl.id}`).expect(200);
    // PIC tidak boleh mengubahnya
    await as(app, picS)
      .post(`${V}/deadlines/${dl.id}/cancel`)
      .send({ reason: 'x' })
      .expect(403);
    // tanpa login
    await http(app).get(`${V}/deadlines`).expect(401);
  });

  it('aturan deadline = konfigurasi: semua peran membaca, hanya Direktur mengubah, aturan aktif wajib berangka', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const dir = await loginAs(app, 'DIR');
    const list = await as(app, legal.session)
      .get(`${V}/deadline-rules`)
      .expect(200);
    const rules = list.body as {
      id: string;
      code: string;
      amount: number | null;
      isActive: boolean;
    }[];
    expect(rules.filter((r) => r.code.startsWith('DL-'))).toHaveLength(12);
    const sla = rules.find((r) => r.code === 'SLA-01')!;
    expect(sla.isActive).toBe(false);
    await as(app, legal.session)
      .patch(`${V}/deadline-rules/${sla.id}`)
      .send({ amount: 3 })
      .expect(403);
    const bad = await as(app, dir.session)
      .patch(`${V}/deadline-rules/${sla.id}`)
      .send({ isActive: true });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('DEADLINE_RULE_INCOMPLETE');
    try {
      await as(app, dir.session)
        .patch(`${V}/deadline-rules/${sla.id}`)
        .send({ amount: 3, isActive: true })
        .expect(200);
    } finally {
      await prisma.raw.deadlineRule.update({
        where: { id: BigInt(sla.id) },
        data: { amount: null, isActive: false },
      });
    }
  });
});
