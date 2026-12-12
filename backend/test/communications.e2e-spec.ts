import { INestApplication } from '@nestjs/common';
import { z } from 'zod';
import * as R from '../src/contracts/responses';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
function conforms(schema: z.ZodType, body: unknown) {
  expect(JSON.parse(JSON.stringify(schema.parse(body)))).toEqual(body);
}
const codes = (b: { reasons?: { code: string }[] }) =>
  (b.reasons ?? []).map((r) => r.code).sort();

/** Communication Log manual (FR-CM-01, FR-CM-07). */
describe('Communication Log (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let prisma: PrismaService;
  let cs: Sess, legal: Sess, ops: Sess, dir: Sess, fin: Sess, pic: Sess;
  let picUserId: string;
  let legalUserId: string;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    prisma = app.get(PrismaService);
    cs = (await loginAs(app, 'CS')).session;
    const legalLogin = await loginAs(app, 'LEGAL');
    legal = legalLogin.session;
    legalUserId = String(legalLogin.user.id);
    ops = (await loginAs(app, 'OPS')).session;
    dir = (await loginAs(app, 'DIR')).session;
    fin = (await loginAs(app, 'FINANCE')).session;
    const picLogin = await loginAs(app, 'PIC_TEKNIS');
    pic = picLogin.session;
    picUserId = String(picLogin.user.id);
  });
  afterAll(() => app.close());

  const iso = (minutesAgo = 30) =>
    new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const create = (body: object, s: Sess = cs) =>
    as(app, s).post(`${V}/communications`).send(body);
  const base = (clientId: string, extra: object = {}) => ({
    clientId,
    channel: 'telepon',
    direction: 'masuk',
    occurredAt: iso(),
    summary: 'Klien menanyakan jadwal produksi.',
    ...extra,
  });

  it('CS mencatat komunikasi dengan kontak, lampiran, dan kecocokan kontrak respons', async () => {
    const client = await f.client(cs);
    const contact = await prisma.raw.clientContact.create({
      data: { clientId: BigInt(client.id), name: 'Bu Rina' },
    });
    const docId = await f.document(cs, [
      { entityType: 'clients', entityId: client.id },
    ]);
    const res = await create(
      base(client.id, {
        contactId: String(contact.id),
        subject: 'Jadwal produksi',
        documentIds: [docId],
      }),
    ).expect(201);
    conforms(R.communicationLog, res.body);
    expect(res.body.channel.kind).toBe('telepon');
    expect(res.body.topic).toBe('umum');
    expect(res.body.attachments).toHaveLength(1);
    expect(res.body.user.name).toBeTruthy();
    expect(res.body.followUpTask).toBeNull();

    const list = await as(app, cs)
      .get(`${V}/communications?clientId=${client.id}`)
      .expect(200);
    expect(list.body.data.map((i: { id: string }) => i.id)).toContain(
      res.body.id,
    );
    conforms(R.communicationLog, list.body.data[0]);
  });

  it('menolak: tanggal masa depan, kontak klien lain, tautan entitas klien lain, dan dokumen fiktif', async () => {
    const a = await f.client(cs);
    const b = await f.client(cs);
    const contactB = await prisma.raw.clientContact.create({
      data: { clientId: BigInt(b.id), name: 'Pak Budi' },
    });
    const future = await create(
      base(a.id, {
        occurredAt: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    ).expect(422);
    expect(codes(future.body)).toEqual(['COMMUNICATION_DATE_IN_FUTURE']);

    const wrongContact = await create(
      base(a.id, { contactId: String(contactB.id) }),
    ).expect(422);
    expect(codes(wrongContact.body)).toEqual([
      'COMMUNICATION_CONTACT_MISMATCH',
    ]);

    const po = await prisma.raw.purchaseOrder.create({
      data: {
        poNo: `PO-CML-${Date.now()}`,
        poType: 'sekaligus',
        clientId: BigInt(b.id),
        totalValue: '0',
      },
    });
    const wrongLink = await create(
      base(a.id, { entityType: 'purchase_orders', entityId: String(po.id) }),
    ).expect(422);
    expect(codes(wrongLink.body)).toEqual(['COMMUNICATION_LINK_MISMATCH']);

    await create(base(a.id, { documentIds: ['999999999'] })).expect(404);
    await create(base(a.id, { entityType: 'projects' })).expect(400);
    await create(base(a.id, { status: 'x' })).expect(400);
    await create(base(a.id, { userId: '1' })).expect(400);
    await create(base('999999999')).expect(404);
  });

  it('hak akses: PIC dan Finance ditolak; Legal/Ops tidak boleh membuat; Direktur hanya melihat', async () => {
    const client = await f.client(cs);
    const row = await create(base(client.id)).expect(201);
    for (const s of [pic, fin]) {
      await as(app, s).get(`${V}/communications`).expect(403);
      await as(app, s).get(`${V}/communications/${row.body.id}`).expect(403);
      await create(base(client.id), s).expect(403);
    }
    await create(base(client.id), legal).expect(403);
    await create(base(client.id), ops).expect(403);
    await create(base(client.id), dir).expect(403);
    await as(app, dir).get(`${V}/communications/${row.body.id}`).expect(200);
    await as(app, dir)
      .patch(`${V}/communications/${row.body.id}`)
      .send({ summary: 'x' })
      .expect(403);
  });

  it('topik membatasi tampilan: Direktur/CS semua; Legal & Ops hanya lewat tugas tindak lanjut dan topik sendiri', async () => {
    const client = await f.client(cs);
    const lg = await create(base(client.id, { topic: 'legal' })).expect(201);
    const op = await create(base(client.id, { topic: 'operasional' })).expect(
      201,
    );
    // Legal ditunjuk sebagai PIC tindak lanjut pada keduanya
    for (const r of [lg, op])
      await as(app, cs)
        .post(`${V}/communications/${r.body.id}/follow-up`)

        .send({ picUserId: legalUserId })
        .expect(201);
    const legalList = await as(app, legal)
      .get(`${V}/communications?clientId=${client.id}`)
      .expect(200);
    const ids = legalList.body.data.map((i: { id: string }) => i.id);
    expect(ids).toContain(lg.body.id);
    expect(ids).not.toContain(op.body.id);
    await as(app, legal).get(`${V}/communications/${op.body.id}`).expect(404);
    const dirList = await as(app, dir)
      .get(`${V}/communications?clientId=${client.id}`)
      .expect(200);
    expect(dirList.body.data).toHaveLength(2);
  });

  it('PATCH meralat ringkasan/topik/lampiran; klien, kanal, dan waktu tidak berubah', async () => {
    const client = await f.client(cs);
    const row = await create(base(client.id)).expect(201);
    const docId = await f.document(cs, [
      { entityType: 'clients', entityId: client.id },
    ]);
    const upd = await as(app, cs)
      .patch(`${V}/communications/${row.body.id}`)
      .send({
        summary: 'Ringkasan baru',
        topic: 'keuangan',
        documentIds: [docId],
      })
      .expect(200);
    expect(upd.body.summary).toBe('Ringkasan baru');
    expect(upd.body.topic).toBe('keuangan');
    expect(upd.body.attachments).toHaveLength(1);
    const cleared = await as(app, cs)
      .patch(`${V}/communications/${row.body.id}`)
      .send({ documentIds: [] })
      .expect(200);
    expect(cleared.body.attachments).toHaveLength(0);
    for (const bad of [
      { clientId: '1' },
      { channel: 'email' },
      { occurredAt: iso() },
      { direction: 'keluar' },
    ])
      await as(app, cs)
        .patch(`${V}/communications/${row.body.id}`)
        .send(bad)
        .expect(400);
  });

  it('tindak lanjut: satu aksi membuat tugas untuk PIC; tanpa deadline bila SLA-11 nonaktif; ganda ditolak', async () => {
    const client = await f.client(cs);
    const row = await create(
      base(client.id, { subject: 'Revisi label' }),
    ).expect(201);
    const res = await as(app, cs)
      .post(`${V}/communications/${row.body.id}/follow-up`)
      .send({ picUserId })
      .expect(201);
    conforms(R.communicationLog, res.body);
    expect(res.body.followUpTask.title).toContain('Revisi label');
    expect(res.body.followUpTask.dueDate).toBeNull();
    const task = await prisma.raw.task.findFirstOrThrow({
      where: { id: BigInt(res.body.followUpTask.id) },
    });
    expect(task.entityType).toBe('communication_logs');
    expect(task.deadlineId).toBeNull();
    expect(String(task.picUserId)).toBe(picUserId);
    const dup = await as(app, cs)
      .post(`${V}/communications/${row.body.id}/follow-up`)
      .send({ picUserId })
      .expect(422);
    expect(codes(dup.body)).toEqual(['COMMUNICATION_FOLLOW_UP_EXISTS']);
    const bad = await create(base(client.id)).expect(201);
    const noPic = await as(app, cs)
      .post(`${V}/communications/${bad.body.id}/follow-up`)
      .send({ picUserId: '999999999' })
      .expect(422);
    expect(codes(noPic.body)).toEqual(['FOLLOW_UP_PIC_INVALID']);
    await as(app, pic)
      .post(`${V}/communications/${bad.body.id}/follow-up`)
      .send({ picUserId })
      .expect(403);
  });

  it('tindak lanjut membuka deadline SLA-11 dari tanggal komunikasi bila aturan aktif', async () => {
    const rule = await prisma.raw.deadlineRule.findUniqueOrThrow({
      where: { code: 'SLA-11' },
    });
    await prisma.raw.deadlineRule.update({
      where: { id: rule.id },
      data: { isActive: true, amount: 2, unit: 'hari_kalender' },
    });
    try {
      const client = await f.client(cs);
      const occurred = '2026-12-01T03:00:00.000Z'; // 10:00 WIB, 1 Des 2026
      const row = await create(
        base(client.id, { occurredAt: occurred }),
      ).expect(201);
      const res = await as(app, cs)
        .post(`${V}/communications/${row.body.id}/follow-up`)
        .send({ picUserId })
        .expect(201);
      expect(res.body.followUpTask.dueDate?.slice(0, 10)).toBe('2026-12-03');
      const dl = await prisma.raw.deadline.findFirstOrThrow({
        where: {
          entityType: 'communication_logs',
          entityId: BigInt(row.body.id),
        },
      });
      expect(dl.eventDate.toISOString().slice(0, 10)).toBe('2026-12-01');
    } finally {
      await prisma.raw.deadlineRule.update({
        where: { id: rule.id },
        data: { isActive: rule.isActive, amount: rule.amount, unit: rule.unit },
      });
    }
  });

  it('filter daftar: kanal, arah, topik, tindak lanjut, rentang tanggal, dan pencarian', async () => {
    const client = await f.client(cs);
    await create(
      base(client.id, {
        channel: 'email',
        direction: 'keluar',
        summary: 'Kirim penawaran unik-xyz',
      }),
    ).expect(201);
    await create(
      base(client.id, { channel: 'tatap_muka', topic: 'legal' }),
    ).expect(201);
    const get = async (qs: string) =>
      (
        await as(app, cs)
          .get(`${V}/communications?clientId=${client.id}&${qs}`)
          .expect(200)
      ).body.data as { channel: { kind: string } }[];
    expect(await get('channel=email')).toHaveLength(1);
    expect(await get('direction=keluar')).toHaveLength(1);
    expect(await get('topic=legal')).toHaveLength(1);
    expect(await get('hasFollowUp=1')).toHaveLength(0);
    expect(await get('hasFollowUp=0')).toHaveLength(2);
    expect(await get('q=unik-xyz')).toHaveLength(1);
    expect(await get('from=2020-01-01&to=2020-01-02')).toHaveLength(0);
    await as(app, cs).get(`${V}/communications?channel=sms`).expect(400);
  });
});
