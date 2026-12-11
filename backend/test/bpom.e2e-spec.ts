import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { SettingsService } from '../src/common/settings/settings.service';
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
const iso = (v: string | null) =>
  v ? new Date(v).toISOString().slice(0, 10) : null;

interface Bpom {
  id: string;
  status: string;
  productId: string;
  picUserId: string | null;
  isActive?: boolean;
  noticeDate: string | null;
}

/** Notifikasi BPOM (FR-BP-01..04, BR-03, BR-05) dan efeknya ke Deadline Engine, tugas, dan peran lain. */
describe('Notifikasi BPOM (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  const deadlineIds: bigint[] = [];
  const startedAt = new Date();

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    prisma = app.get(PrismaService);
    f = flow(app, storage);
  });
  afterAll(async () => {
    // tugas BPOM buatan suite ini tidak boleh mengotori daftar "beban kerja" dashboard Ops suite lain
    await prisma.raw.task.updateMany({
      where: {
        entityType: 'bpom_notifications',
        createdAt: { gte: startedAt },
      },
      data: { deletedAt: new Date() },
    });
    await prisma.raw.deadline.updateMany({
      where: { id: { in: deadlineIds } },
      data: { deletedAt: new Date() },
    });
    await app.close();
  });

  /** CS membuat klien + produk, lalu pengajuan BPOM dengan PIC Teknis. */
  async function setup(opts: { approved: boolean } = { approved: true }) {
    const cs = await loginAs(app, 'CS');
    const pic = await createUser(app, { role: 'PIC_TEKNIS' });
    const client = await f.client(cs.session);
    const product = await f.product(cs.session, client.id, 'Serum BPOM');
    if (opts.approved)
      await prisma.raw.product.update({
        where: { id: BigInt(product.id) },
        data: { sampleStatus: 'disetujui' },
      });
    const res = await as(app, cs.session)
      .post(`${V}/bpom-notifications`)
      .send({ productId: product.id, picUserId: String(pic.user.id) })
      .expect(201);
    const picS = await login(app, pic.email, pic.password);
    return {
      cs: cs.session,
      pic,
      picS,
      client,
      product,
      bpom: res.body as Bpom,
    };
  }
  const tr = (s: Sess, id: string, action: string) =>
    as(app, s)
      .post(`${V}/bpom-notifications/${id}/transitions`)
      .send({ action });
  const patch = (s: Sess, id: string, body: object) =>
    as(app, s).patch(`${V}/bpom-notifications/${id}`).send(body);

  it('CS membuat pengajuan: status persiapan, ditandai aktif pada produk, PIC langsung mendapat tugas dan akses', async () => {
    const x = await setup();
    expect(x.bpom.status).toBe('persiapan');
    expect(x.bpom.picUserId).toBe(String(x.pic.user.id));
    const prod = await as(app, x.cs)
      .get(`${V}/products/${x.product.id}`)
      .expect(200);
    expect(prod.body.activeBpomId).toBe(x.bpom.id);
    const tasks = await as(app, x.picS)
      .get(`${V}/tasks?entityType=bpom_notifications&entityId=${x.bpom.id}`)
      .expect(200);
    expect(tasks.body.data).toHaveLength(1);
    // PIC melihat pengajuan yang ditugaskan kepadanya
    const mine = await as(app, x.picS)
      .get(`${V}/bpom-notifications/${x.bpom.id}`)
      .expect(200);
    expect(mine.body.firstProductionDeadline).toBeNull();
    // tab Riwayat: pembuatan tercatat, dan hanya yang boleh membaca yang melihatnya
    const hist = await as(app, x.picS)
      .get(`${V}/activity-logs/entity/bpom_notifications/${x.bpom.id}`)
      .expect(200);
    expect(
      (hist.body.data as { action: string }[]).map((h) => h.action),
    ).toContain('bpom.created');
    const stranger = await loginAs(app, 'PIC_TEKNIS');
    await as(app, stranger.session)
      .get(`${V}/activity-logs/entity/bpom_notifications/${x.bpom.id}`)
      .expect(404);
  });

  it('daftar dapat difilter per klien: hanya pengajuan milik produk klien tersebut', async () => {
    const a = await setup();
    const b = await setup();
    const res = await as(app, a.cs)
      .get(`${V}/bpom-notifications?clientId=${a.client.id}`)
      .expect(200);
    const ids = (res.body.data as { id: string }[]).map((r) => r.id);
    expect(ids).toContain(a.bpom.id);
    expect(ids).not.toContain(b.bpom.id);
  });

  it('BR-03: "Siap Diajukan" ditolak sebelum sampel disetujui, dengan alasan yang menyebut prasyarat', async () => {
    const x = await setup({ approved: false });
    const res = await tr(x.cs, x.bpom.id, 'mark_ready');
    expect(res.status).toBe(422);
    expect(res.body.reasons.map((r: { code: string }) => r.code)).toContain(
      'SAMPLE_APPROVAL_REQUIRED',
    );
    expect(res.body.reasons[0].message).toContain('sampel');
    expect(
      (await as(app, x.cs).get(`${V}/bpom-notifications/${x.bpom.id}`)).body
        .status,
    ).toBe('persiapan');
    // ketika sampel disetujui, lolos
    await prisma.raw.product.update({
      where: { id: BigInt(x.product.id) },
      data: { sampleStatus: 'disetujui' },
    });
    await tr(x.cs, x.bpom.id, 'mark_ready').expect(200);
  });

  it('BR-03 mengikuti konfigurasi: bila `bpom.require_sample_approval` dimatikan, sampel tidak lagi menghalangi', async () => {
    const x = await setup({ approved: false });
    await prisma.raw.systemSetting.update({
      where: { key: 'bpom.require_sample_approval' },
      data: { value: false },
    });
    app.get(SettingsService).invalidate();
    try {
      await tr(x.cs, x.bpom.id, 'mark_ready').expect(200);
    } finally {
      await prisma.raw.systemSetting.update({
        where: { key: 'bpom.require_sample_approval' },
        data: { value: true },
      });
      app.get(SettingsService).invalidate();
    }
  });

  it('FR-BP-02: terbit butuh nomor, tanggal pemberitahuan, dan tanggal terbit; ketiga tanggal disimpan terpisah', async () => {
    const x = await setup();
    await tr(x.cs, x.bpom.id, 'mark_ready').expect(200);
    // diajukan butuh tanggal pengajuan
    const noDate = await tr(x.cs, x.bpom.id, 'submit');
    expect(noDate.status).toBe(422);
    expect(noDate.body.reasons[0].code).toBe('SUBMITTED_DATE_REQUIRED');
    await patch(x.cs, x.bpom.id, { submittedDate: '2027-01-02' }).expect(200);
    await tr(x.cs, x.bpom.id, 'submit').expect(200);

    const blocked = await tr(x.cs, x.bpom.id, 'issue');
    expect(blocked.status).toBe(422);
    expect(
      blocked.body.reasons.map((r: { code: string }) => r.code).sort(),
    ).toEqual([
      'ISSUED_DATE_REQUIRED',
      'NOTICE_DATE_REQUIRED',
      'NOTIFICATION_NO_REQUIRED',
    ]);
    // tanggal pemberitahuan tidak boleh mendahului pengajuan
    const order = await patch(x.cs, x.bpom.id, { noticeDate: '2027-01-01' });
    expect(order.status).toBe(422);
    expect(order.body.code).toBe('BPOM_DATE_ORDER');

    // nomor + tanggal pemberitahuan saja belum cukup tanpa tanggal terbit
    await patch(x.cs, x.bpom.id, {
      notificationNo: 'NA1234567890',
      noticeDate: '2027-01-10',
    }).expect(200);
    const half = await tr(x.cs, x.bpom.id, 'issue');
    expect(half.body.reasons.map((r: { code: string }) => r.code)).toEqual([
      'ISSUED_DATE_REQUIRED',
    ]);
  });

  it('BR-05: terbit membuat deadline produksi pertama dari tanggal PEMBERITAHUAN + 6 bulan (bukan tanggal terbit/input)', async () => {
    const x = await setup();
    await tr(x.cs, x.bpom.id, 'mark_ready').expect(200);
    await patch(x.cs, x.bpom.id, {
      submittedDate: '2027-01-02',
      noticeDate: '2027-01-10',
      issuedDate: '2027-01-05', // sengaja berbeda
      notificationNo: 'NA9876543210',
    }).expect(200);
    await tr(x.cs, x.bpom.id, 'submit').expect(200);
    await tr(x.cs, x.bpom.id, 'issue').expect(200);

    const detail = (
      await as(app, x.cs)
        .get(`${V}/bpom-notifications/${x.bpom.id}`)
        .expect(200)
    ).body;
    expect(detail.status).toBe('terbit');
    expect(detail.isActive).toBe(true);
    const dl = detail.firstProductionDeadline;
    expect(iso(dl.dueDate)).toBe('2027-07-10'); // 10 Jan + 6 bulan, UAT skenario 4
    expect(dl.status).toBe('berjalan');
    deadlineIds.push(BigInt(dl.id));

    // efek ke peran lain: Legal (penanggung jawab DL-01) melihat deadline-nya
    const legal = await loginAs(app, 'LEGAL');
    const mine = await as(app, legal.session)
      .get(
        `${V}/deadlines?ruleCode=DL-01&entityType=products&entityId=${x.product.id}`,
      )
      .expect(200);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].rule.code).toBe('DL-01');
    // peran yang bukan penanggung jawab dan tanpa tugas di dalamnya tidak melihatnya
    const fin = await loginAs(app, 'FINANCE');
    expect(
      (await as(app, fin.session).get(`${V}/deadlines/${dl.id}`)).status,
    ).toBe(404);

    // koreksi tanggal pemberitahuan: deadline yang sama dihitung ulang, nilai lama tercatat
    await patch(x.cs, x.bpom.id, { noticeDate: '2027-01-31' }).expect(200);
    const after = (
      await as(app, x.cs).get(`${V}/bpom-notifications/${x.bpom.id}`)
    ).body.firstProductionDeadline;
    expect(after.id).toBe(dl.id);
    expect(iso(after.dueDate)).toBe('2027-07-31');
    const log = await prisma.raw.activityLog.findFirst({
      where: {
        entityType: 'deadlines',
        entityId: BigInt(dl.id),
        action: 'deadline.rescheduled',
      },
    });
    expect(JSON.stringify(log!.beforeData)).toContain('2027-07-10');
  });

  it('31 Agustus + 6 bulan di-clamp ke akhir Februari', async () => {
    const x = await setup();
    await tr(x.cs, x.bpom.id, 'mark_ready').expect(200);
    await patch(x.cs, x.bpom.id, {
      submittedDate: '2026-08-01',
      noticeDate: '2026-08-31',
      issuedDate: '2026-08-31',
      notificationNo: 'NAFEB',
    }).expect(200);
    await tr(x.cs, x.bpom.id, 'submit').expect(200);
    await tr(x.cs, x.bpom.id, 'issue').expect(200);
    const dl = (await as(app, x.cs).get(`${V}/bpom-notifications/${x.bpom.id}`))
      .body.firstProductionDeadline;
    deadlineIds.push(BigInt(dl.id));
    expect(iso(dl.dueDate)).toBe('2027-02-28');
  });

  it('FR-BP-04: permintaan perbaikan dan dokumen tambahan membuat tugas tindak lanjut yang tertaut ke pengajuan', async () => {
    const x = await setup();
    await tr(x.cs, x.bpom.id, 'mark_ready').expect(200);
    await patch(x.cs, x.bpom.id, { submittedDate: '2027-02-01' }).expect(200);
    await tr(x.cs, x.bpom.id, 'submit').expect(200);
    await tr(x.picS, x.bpom.id, 'request_revision').expect(200);
    await tr(x.picS, x.bpom.id, 'resubmit').expect(200);
    await tr(x.picS, x.bpom.id, 'request_documents').expect(200);
    const tasks = await as(app, x.picS)
      .get(
        `${V}/tasks?entityType=bpom_notifications&entityId=${x.bpom.id}&pageSize=50`,
      )
      .expect(200);
    const codes = (
      tasks.body.data as { activityCode: string; picUserId: string }[]
    )
      .map((t) => t.activityCode)
      .sort();
    expect(codes).toEqual(['bpom_extra_docs', 'bpom_fix', 'bpom_prepare']);
    expect(
      (tasks.body.data as { picUserId: string }[]).every(
        (t) => t.picUserId === String(x.pic.user.id),
      ),
    ).toBe(true);
    // jalur yang tidak ada di state diagram ditolak
    expect((await tr(x.cs, x.bpom.id, 'issue')).status).toBe(422);
    expect((await tr(x.cs, x.bpom.id, 'mark_ready')).status).toBe(422);
  });

  it('satu produk banyak pengajuan: tidak boleh dua yang berjalan; setelah dihentikan boleh baru dan menjadi aktif', async () => {
    const x = await setup();
    const dup = await as(app, x.cs)
      .post(`${V}/bpom-notifications`)
      .send({ productId: x.product.id });
    expect(dup.status).toBe(422);
    expect(dup.body.code).toBe('BPOM_OPEN_EXISTS');
    await tr(x.cs, x.bpom.id, 'cancel').expect(200);
    expect(
      (await as(app, x.cs).get(`${V}/products/${x.product.id}`)).body
        .activeBpomId,
    ).toBeNull();
    // yang dihentikan tidak dapat diubah
    const closed = await patch(x.cs, x.bpom.id, { notificationNo: 'X' });
    expect(closed.status).toBe(422);
    expect(closed.body.code).toBe('BPOM_CLOSED');
    const second = (
      await as(app, x.cs)
        .post(`${V}/bpom-notifications`)
        .send({ productId: x.product.id })
        .expect(201)
    ).body as Bpom;
    expect(
      (await as(app, x.cs).get(`${V}/products/${x.product.id}`)).body
        .activeBpomId,
    ).toBe(second.id);
    const history = await as(app, x.cs)
      .get(`${V}/bpom-notifications?productId=${x.product.id}`)
      .expect(200);
    expect(history.body.data).toHaveLength(2);
    // pengajuan tanpa PIC tidak bisa siap
    await prisma.raw.product.update({
      where: { id: BigInt(x.product.id) },
      data: { sampleStatus: 'disetujui' },
    });
    const noPic = await tr(x.cs, second.id, 'mark_ready');
    expect(noPic.body.reasons.map((r: { code: string }) => r.code)).toContain(
      'BPOM_PIC_REQUIRED',
    );
  });

  it('penggantian PIC memindahkan tugas terbuka ke PIC baru, dan PIC lama kehilangan akses', async () => {
    const x = await setup();
    const other = await createUser(app, { role: 'PIC_TEKNIS' });
    await patch(x.cs, x.bpom.id, { picUserId: String(other.user.id) }).expect(
      200,
    );
    const otherS = await login(app, other.email, other.password);
    const t = await as(app, otherS)
      .get(`${V}/tasks?entityType=bpom_notifications&entityId=${x.bpom.id}`)
      .expect(200);
    expect(t.body.data).toHaveLength(1);
    await as(app, otherS)
      .get(`${V}/bpom-notifications/${x.bpom.id}`)
      .expect(200);
    await as(app, x.picS)
      .get(`${V}/bpom-notifications/${x.bpom.id}`)
      .expect(404);
    // PIC harus pengguna aktif
    const gone = await createUser(app, { role: 'PIC_TEKNIS', isActive: false });
    expect(
      (await patch(x.cs, x.bpom.id, { picUserId: String(gone.user.id) }))
        .status,
    ).toBe(422);
  });

  it('NEGATIF hak akses: Legal dan Direktur hanya melihat, Finance tidak punya akses, PIC tidak bisa membuat atau melihat milik orang lain', async () => {
    const x = await setup();
    const legal = await loginAs(app, 'LEGAL');
    const dir = await loginAs(app, 'DIR');
    const fin = await loginAs(app, 'FINANCE');
    const ops = await loginAs(app, 'OPS');
    const strangerPic = await loginAs(app, 'PIC_TEKNIS');
    for (const s of [legal.session, dir.session, ops.session])
      await as(app, s).get(`${V}/bpom-notifications/${x.bpom.id}`).expect(200);
    // Legal & Direktur memantau saja
    for (const s of [legal.session, dir.session]) {
      expect((await tr(s, x.bpom.id, 'cancel')).status).toBe(403);
      expect((await patch(s, x.bpom.id, { notificationNo: 'X' })).status).toBe(
        403,
      );
      expect(
        (
          await as(app, s)
            .post(`${V}/bpom-notifications`)
            .send({ productId: x.product.id })
        ).status,
      ).toBe(403);
    }
    // Finance tidak punya akses BPOM
    expect(
      (await as(app, fin.session).get(`${V}/bpom-notifications`)).status,
    ).toBe(403);
    expect(
      (await as(app, fin.session).get(`${V}/bpom-notifications/${x.bpom.id}`))
        .status,
    ).toBe(403);
    // PIC lain: tidak melihat, tidak bisa membuat, tidak bisa mengubah
    expect(
      (
        await as(app, strangerPic.session).get(
          `${V}/bpom-notifications/${x.bpom.id}`,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await as(app, strangerPic.session)
          .post(`${V}/bpom-notifications`)
          .send({ productId: x.product.id })
      ).status,
    ).toBe(403);
    expect((await tr(strangerPic.session, x.bpom.id, 'cancel')).status).toBe(
      404,
    );
    const list = await as(app, strangerPic.session)
      .get(`${V}/bpom-notifications?pageSize=100`)
      .expect(200);
    expect((list.body.data as Bpom[]).some((b) => b.id === x.bpom.id)).toBe(
      false,
    );
    // tanpa login
    await http(app).get(`${V}/bpom-notifications`).expect(401);
    // status tidak diterima dari klien
    expect((await patch(x.cs, x.bpom.id, { status: 'terbit' })).status).toBe(
      400,
    );
    // Ops (K) boleh mengelola
    await tr(ops.session, x.bpom.id, 'cancel').expect(200);
  });

  it('dashboard: CS melihat produk yang sedang diproses BPOM, Legal melihat deadline produksi pertama yang mendekati batas', async () => {
    const cs = await loginAs(app, 'CS');
    const legal = await loginAs(app, 'LEGAL');
    const dash = async (s: Sess, who: string) =>
      (await as(app, s).get(`${V}/dashboard/${who}`).expect(200)).body;
    const csBefore = await dash(cs.session, 'cs');
    const lgBefore = await dash(legal.session, 'legal');

    const client = await f.client(cs.session);
    const product = await f.product(cs.session, client.id, 'Produk Dash');
    await prisma.raw.product.update({
      where: { id: BigInt(product.id) },
      data: { sampleStatus: 'disetujui' },
    });
    const pic = await createUser(app, { role: 'PIC_TEKNIS' });
    const b = (
      await as(app, cs.session)
        .post(`${V}/bpom-notifications`)
        .send({ productId: product.id, picUserId: String(pic.user.id) })
        .expect(201)
    ).body as Bpom;
    const csMid = await dash(cs.session, 'cs');
    expect(csMid.counts.productsInBpom).toBe(
      csBefore.counts.productsInBpom + 1,
    );

    await tr(cs.session, b.id, 'mark_ready').expect(200);
    // tanggal pemberitahuan = hari ini → jatuh tempo 6 bulan lagi: tidak "mendekati" (di luar jendela peringatan)
    const today = new Date().toISOString().slice(0, 10);
    await patch(cs.session, b.id, {
      submittedDate: today,
      noticeDate: today,
      issuedDate: today,
      notificationNo: 'NADASH',
    }).expect(200);
    await tr(cs.session, b.id, 'submit').expect(200);
    await tr(cs.session, b.id, 'issue').expect(200);
    const dl = (
      await as(app, cs.session).get(`${V}/bpom-notifications/${b.id}`)
    ).body.firstProductionDeadline;
    deadlineIds.push(BigInt(dl.id));

    const lgAfter = await dash(legal.session, 'legal');
    expect(lgAfter.counts.openDeadlines).toBe(
      lgBefore.counts.openDeadlines + 1,
    );
    expect(lgAfter.counts.firstProductionNear).toBe(
      lgBefore.counts.firstProductionNear,
    );
    expect(lgAfter.deadlineWarningDays).toBeGreaterThan(0);
    // terbit = tidak lagi "sedang diproses"
    const csAfter = await dash(cs.session, 'cs');
    expect(csAfter.counts.productsInBpom).toBe(csBefore.counts.productsInBpom);
    // geser tanggal pemberitahuan sehingga jatuh tempo masuk jendela peringatan
    const soon = new Date(Date.now() - 170 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    await patch(cs.session, b.id, {
      noticeDate: soon,
      submittedDate: soon,
    }).expect(200);
    const lgNear = await dash(legal.session, 'legal');
    expect(lgNear.counts.firstProductionNear).toBe(
      lgBefore.counts.firstProductionNear + 1,
    );
  });
});
