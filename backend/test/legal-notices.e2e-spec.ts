import { INestApplication } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import { z } from 'zod';
import * as R from '../src/contracts/responses';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs, uniq } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
function conforms(schema: z.ZodType, body: unknown) {
  expect(JSON.parse(JSON.stringify(schema.parse(body)))).toEqual(body);
}
const codes = (b: { reasons?: { code: string }[] }) =>
  (b.reasons ?? []).map((r) => r.code).sort();
/** Tanggal kalender Asia/Jakarta, sama dengan `ClockService.today()`. */
const isoDay = (offset: number) =>
  formatInTimeZone(
    new Date(Date.now() + offset * 86_400_000),
    'Asia/Jakarta',
    'yyyy-MM-dd',
  );

/** Surat teguran, Force Majeure, dan pengakhiran kerja sama (BRD §27/§35; DL-06/07/08/09/10). */
describe('Surat hukum (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let prisma: PrismaService;
  let cs: Sess, legal: Sess, dir: Sess, ops: Sess, fin: Sess;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    prisma = app.get(PrismaService);
    cs = (await loginAs(app, 'CS')).session;
    legal = (await loginAs(app, 'LEGAL')).session;
    dir = (await loginAs(app, 'DIR')).session;
    ops = (await loginAs(app, 'OPS')).session;
    fin = (await loginAs(app, 'FINANCE')).session;
  });
  afterAll(() => app.close());

  async function signedAgreement(sign = true) {
    const client = await f.client(cs);
    const project = (
      await as(app, legal)
        .post(`${V}/projects`)
        .send({ clientId: client.id, name: uniq('Proyek ') })
        .expect(201)
    ).body as { id: string };
    const ag = (
      await as(app, legal)
        .post(`${V}/agreements`)
        .send({ projectId: project.id, agreementNo: uniq('PKS-') })
        .expect(201)
    ).body as { id: string };
    if (sign)
      await prisma.raw.agreement.update({
        where: { id: BigInt(ag.id) },
        data: { signStatus: 'ditandatangani' },
      });
    return ag.id;
  }
  const create = (s: Sess, agreementId: string, noticeType: string) =>
    as(app, s)
      .post(`${V}/legal-notices`)
      .send({ agreementId, noticeType, description: 'Surat sesuai pasal 12' });
  const tr = (s: Sess, id: string, action: string, note?: string) =>
    as(app, s)
      .post(`${V}/legal-notices/${id}/transitions`)
      .send({ action, note });
  const patch = (s: Sess, id: string, body: object) =>
    as(app, s).patch(`${V}/legal-notices/${id}`).send(body);
  const get = async (id: string, s: Sess = legal) =>
    (await as(app, s).get(`${V}/legal-notices/${id}`).expect(200)).body;
  const deadline = (id: string, rule: string) =>
    prisma.raw.deadline.findFirst({
      where: {
        entityType: 'legal_notices',
        entityId: BigInt(id),
        rule: { code: rule },
      },
      orderBy: { id: 'desc' },
    });
  /** Draft → surat terlampir → diajukan → disetujui Direktur. */
  async function approved(type: string) {
    const n = (await create(legal, await signedAgreement(), type).expect(201))
      .body;
    await f.document(legal, [{ entityType: 'legal_notices', entityId: n.id }]);
    await tr(legal, n.id, 'submit').expect(200);
    await tr(dir, n.id, 'approve').expect(200);
    return n.id as string;
  }

  it('teguran: surat wajib terlampir, disetujui Direktur, deadline DL-10 dari tanggal diterima, selesai berhasil', async () => {
    const n = (
      await create(legal, await signedAgreement(), 'teguran').expect(201)
    ).body;
    conforms(R.legalNotice, n);
    expect(n.status).toBe('draft');
    expect(codes((await tr(legal, n.id, 'submit').expect(422)).body)).toEqual([
      'NOTICE_DOCUMENT_REQUIRED',
    ]);
    await f.document(legal, [{ entityType: 'legal_notices', entityId: n.id }]);
    await tr(legal, n.id, 'submit').expect(200);
    // Legal tidak boleh menyetujui; Direktur boleh
    await tr(legal, n.id, 'approve').expect(403);
    await tr(dir, n.id, 'approve').expect(200);

    // tanpa tanggal peristiwa tidak ada deadline (BR-05)
    expect(codes((await tr(legal, n.id, 'record').expect(422)).body)).toEqual([
      'NOTICE_EVENT_DATE_REQUIRED',
    ]);
    expect(await deadline(n.id, 'DL-10')).toBeNull();
    await patch(legal, n.id, { eventDate: isoDay(2) }).expect(422);
    await patch(legal, n.id, { eventDate: isoDay(-3) }).expect(200);
    await tr(legal, n.id, 'record').expect(200);

    const dl = (await deadline(n.id, 'DL-10'))!;
    expect(dl.dueDate.toISOString().slice(0, 10)).toBe(isoDay(-3 + 14));
    const running = await get(n.id);
    expect(running.status).toBe('berjalan');
    expect(running.deadline).toMatchObject({
      ruleCode: 'DL-10',
      status: 'berjalan',
    });

    expect(codes((await tr(legal, n.id, 'complete').expect(422)).body)).toEqual(
      ['NOTICE_RESOLUTION_REQUIRED'],
    );
    await patch(legal, n.id, {
      resolution: 'Klien memperbaiki kelalaian',
    }).expect(200);
    await tr(legal, n.id, 'complete').expect(200);
    const done = await get(n.id);
    expect(done.status).toBe('selesai');
    expect(done.resolvedDate).not.toBeNull();
    expect((await deadline(n.id, 'DL-10'))!.status).toBe('terpenuhi');
    // final: tidak dapat diubah
    await patch(legal, n.id, { resolution: 'ubah' }).expect(422);
  });

  it('pengakhiran: masa pemberitahuan DL-07, tanggal efektif dihitung, inventarisasi membuka DL-06, kewajiban terdaftar', async () => {
    const id = await approved('pengakhiran');
    await patch(legal, id, {
      eventDate: isoDay(-1),
      effectiveDate: isoDay(30),
    }).expect(200);
    // kurang dari 180 hari kalender sejak pemberitahuan
    expect(codes((await tr(legal, id, 'record').expect(422)).body)).toEqual([
      'NOTICE_PERIOD_SHORT',
    ]);
    await patch(legal, id, { effectiveDate: null }).expect(200);
    await tr(legal, id, 'record').expect(200);
    const rec = await get(id);
    expect(rec.effectiveDate.slice(0, 10)).toBe(isoDay(-1 + 180));
    expect(rec.noticeDays).toBe(180);
    expect(rec.obligations).toMatchObject({
      openPurchaseOrders: [],
      unpaidInvoices: [],
    });
    const ag = await prisma.raw.agreement.findFirstOrThrow({
      where: { id: BigInt(rec.agreementId) },
    });
    expect(ag.terminationNoticeDate!.toISOString().slice(0, 10)).toBe(
      isoDay(-1),
    );
    expect(ag.terminationEffectiveDate!.toISOString().slice(0, 10)).toBe(
      isoDay(-1 + 180),
    );

    // inventarisasi: tanggal wajib; tidak boleh sebelum pemberitahuan; tidak ada deadline sebelum dicatat
    expect(
      codes((await tr(legal, id, 'record_inventory').expect(422)).body),
    ).toEqual(['INVENTORY_DATE_REQUIRED']);
    await patch(legal, id, { inventoryDate: isoDay(-5) }).expect(422);
    expect(await deadline(id, 'DL-06')).toBeNull();
    await patch(legal, id, { inventoryDate: isoDay(0) }).expect(200);
    await tr(legal, id, 'record_inventory').expect(200);
    expect(
      (await deadline(id, 'DL-06'))!.dueDate.toISOString().slice(0, 10),
    ).toBe(isoDay(30));
    await patch(legal, id, {
      resolution: 'Sisa kemasan diserahkan ke klien',
    }).expect(200);
    await tr(legal, id, 'complete').expect(200);
    expect((await deadline(id, 'DL-06'))!.status).toBe('terpenuhi');
  });

  it('pengakhiran tidak dapat diselesaikan sebelum inventarisasi', async () => {
    const id = await approved('pengakhiran');
    await patch(legal, id, { eventDate: isoDay(-1) }).expect(200);
    await tr(legal, id, 'record').expect(200);
    await patch(legal, id, { resolution: 'Selesai' }).expect(200);
    expect(codes((await tr(legal, id, 'complete').expect(422)).body)).toEqual([
      'INVENTORY_DATE_REQUIRED',
    ]);
    // inventarisasi hanya untuk pengakhiran
    const t = await approved('teguran');
    await patch(legal, t, { eventDate: isoDay(-1) }).expect(200);
    await tr(legal, t, 'record').expect(200);
    await patch(legal, t, { inventoryDate: isoDay(0) }).expect(422);
    await tr(legal, t, 'record_inventory').expect(422);
  });

  it('Force Majeure: deadline DL-08 dari tanggal kejadian; lebih dari 60 hari memicu hak pengakhiran (DL-09)', async () => {
    const id = await approved('force_majeure');
    await patch(legal, id, { eventDate: isoDay(-61) }).expect(200);
    await tr(legal, id, 'record').expect(200);
    expect(
      (await deadline(id, 'DL-08'))!.dueDate.toISOString().slice(0, 10),
    ).toBe(isoDay(-61 + 14));
    const d = await get(id);
    expect(d.fmDaysRunning).toBe(61);
    expect(d.terminationRightTriggered).toBe(true);
    // DL-09 hanya pemicu: tidak ada deadline yang dibuat darinya
    expect(await deadline(id, 'DL-09')).toBeNull();

    const recent = await approved('force_majeure');
    await patch(legal, recent, { eventDate: isoDay(-10) }).expect(200);
    await tr(legal, recent, 'record').expect(200);
    expect((await get(recent)).terminationRightTriggered).toBe(false);
  });

  it('penolakan Direktur butuh catatan dan mengembalikan ke draft; pembatalan butuh alasan dan menutup deadline', async () => {
    const n = (
      await create(legal, await signedAgreement(), 'teguran').expect(201)
    ).body;
    await f.document(legal, [{ entityType: 'legal_notices', entityId: n.id }]);
    await tr(legal, n.id, 'submit').expect(200);
    expect(codes((await tr(dir, n.id, 'reject').expect(422)).body)).toEqual([
      'NOTE_REQUIRED',
    ]);
    await tr(dir, n.id, 'reject', 'Pasal rujukan salah').expect(200);
    expect((await get(n.id)).status).toBe('draft');
    // diajukan ulang setelah revisi
    await tr(legal, n.id, 'submit').expect(200);
    await tr(dir, n.id, 'approve').expect(200);
    await patch(legal, n.id, { eventDate: isoDay(-1) }).expect(200);
    await tr(legal, n.id, 'record').expect(200);
    expect(codes((await tr(legal, n.id, 'cancel').expect(422)).body)).toEqual([
      'NOTE_REQUIRED',
    ]);
    await tr(legal, n.id, 'cancel', 'Dikirim ke klien yang salah').expect(200);
    expect((await get(n.id)).status).toBe('batal');
    expect((await deadline(n.id, 'DL-10'))!.status).toBe('dibatalkan');
  });

  it('dashboard Legal: perlu dikirim, teguran berjalan, pengakhiran, dan risiko wanprestasi dihitung dari surat', async () => {
    const dash = async () =>
      (await as(app, legal).get(`${V}/dashboard/legal`).expect(200)).body
        .counts as Record<string, number>;
    const before = await dash();
    const t = await approved('teguran');
    expect((await dash()).noticesToSend).toBe(before.noticesToSend + 1);
    await patch(legal, t, { eventDate: isoDay(-20) }).expect(200);
    await tr(legal, t, 'record').expect(200);
    let now = await dash();
    expect(now.noticesToSend).toBe(before.noticesToSend);
    expect(now.warningsInProgress).toBe(before.warningsInProgress + 1);
    // batas perbaikan (14 hari) terlewat: Deadline Engine menandai terlewat, dashboard menghitung risiko
    await prisma.raw.deadline.updateMany({
      where: { entityType: 'legal_notices', entityId: BigInt(t) },
      data: { status: 'terlewat' },
    });
    now = await dash();
    expect(now.defaultRisks).toBe(before.defaultRisks + 1);

    const p = await approved('pengakhiran');
    await patch(legal, p, { eventDate: isoDay(-1) }).expect(200);
    await tr(legal, p, 'record').expect(200);
    expect((await dash()).terminationsInProgress).toBe(
      before.terminationsInProgress + 1,
    );
  });

  it('DITOLAK: perjanjian belum ditandatangani, status mentah, dan peran tanpa hak', async () => {
    const unsigned = await signedAgreement(false);
    expect(
      codes((await create(legal, unsigned, 'teguran').expect(422)).body),
    ).toEqual(['AGREEMENT_NOT_SIGNED']);
    const ag = await signedAgreement();
    await as(app, legal)
      .post(`${V}/legal-notices`)
      .send({
        agreementId: ag,
        noticeType: 'teguran',
        description: 'x',
        status: 'selesai',
      })
      .expect(400);
    await create(cs, ag, 'teguran').expect(403); // CS hanya mengoordinasikan
    await create(ops, ag, 'teguran').expect(403); // Ops tanpa akses
    await as(app, fin).get(`${V}/legal-notices`).expect(403);
    await as(app, ops).get(`${V}/legal-notices`).expect(403); // Ops tanpa aksi pada surat hukum: modul tidak diberikan

    const n = (await create(legal, ag, 'teguran').expect(201)).body;
    await patch(legal, n.id, { status: 'selesai' }).expect(400);
    await patch(ops, n.id, { description: 'ubah' }).expect(403);
    await patch(legal, n.id, { eventDate: isoDay(-1) }).expect(200);
    await patch(legal, n.id, { inventoryDate: isoDay(0) }).expect(422);
    await patch(legal, n.id, { effectiveDate: isoDay(100) }).expect(422);
    // uraian hanya saat draft
    await f.document(legal, [{ entityType: 'legal_notices', entityId: n.id }]);
    await tr(legal, n.id, 'submit').expect(200);
    await patch(legal, n.id, { description: 'ubah' }).expect(422);
    // transisi tidak tersedia dari status ini
    await tr(legal, n.id, 'record').expect(422);
  });
});
