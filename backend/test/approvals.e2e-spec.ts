import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import {
  as,
  createApp,
  createUser,
  login,
  loginAs,
  uniq,
} from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
interface Item {
  id: string;
  status: string;
  entityId: string;
  canDecide: boolean;
  stepKind: string | null;
}

/** Approval Workflow (BE spec §8, BR-16) lewat perjanjian: Legal mengusulkan, Direktur memutuskan. */
describe('Approval workflow (e2e)', () => {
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

  /** Perjanjian draft + naskah terunggah, dibuat oleh `maker` (Legal atau Legal merangkap Direktur). */
  async function agreementBy(maker: Sess) {
    const cs = await loginAs(app, 'CS');
    const c = await f.client(cs.session);
    const proj = (
      await as(app, maker)
        .post(`${V}/projects`)
        .send({ clientId: c.id, name: 'Kerja sama' })
        .expect(201)
    ).body as { id: string };
    const ag = (
      await as(app, maker)
        .post(`${V}/agreements`)
        .send({ projectId: proj.id, agreementNo: uniq('PKS/') })
        .expect(201)
    ).body as { id: string };
    await f.document(maker, [{ entityType: 'agreements', entityId: ag.id }]);
    return ag;
  }

  const inbox = async (s: Sess, qs: string) =>
    (await as(app, s).get(`${V}/approvals?${qs}`).expect(200)).body
      .data as Item[];

  it('Legal mengajukan → permintaan muncul di inbox Direktur; Direktur menyetujui → tercatat siapa, kapan, dan status perjanjian maju', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const dir = await loginAs(app, 'DIR');
    const ag = await agreementBy(legal.session);
    await f
      .transition(legal.session, 'agreements', ag.id, 'submit_review')
      .expect(200);

    const forDir = await inbox(dir.session, 'scope=actionable');
    const req = forDir.find((i) => i.entityId === ag.id)!;
    expect(req).toMatchObject({
      status: 'menunggu_setuju',
      canDecide: true,
      stepKind: 'setujui',
    });

    // Pengusul melihat permintaannya tetapi tidak bisa memutuskan, dan tidak muncul di "menunggu saya"
    expect(
      (await inbox(legal.session, 'scope=actionable')).some(
        (i) => i.entityId === ag.id,
      ),
    ).toBe(false);
    const mine = (await inbox(legal.session, 'scope=open')).find(
      (i) => i.entityId === ag.id,
    )!;
    expect(mine.canDecide).toBe(false);

    await f.transition(dir.session, 'agreements', ag.id, 'approve').expect(200);
    const detail = (
      await as(app, dir.session).get(`${V}/approvals/${req.id}`).expect(200)
    ).body;
    expect(detail.status).toBe('disetujui');
    expect(detail.decidedAt).not.toBeNull();
    expect(detail.records).toHaveLength(1);
    expect(detail.records[0]).toMatchObject({
      decision: 'setuju',
      actorId: String(dir.user.id),
    });
    const got = await as(app, legal.session)
      .get(`${V}/agreements/${ag.id}`)
      .expect(200);
    expect(got.body.signStatus).toBe('menunggu_ttd');
    // tidak lagi menunggu keputusan
    expect(
      (await inbox(dir.session, 'scope=actionable')).some(
        (i) => i.entityId === ag.id,
      ),
    ).toBe(false);
  });

  it('revisi: permintaan berstatus revisi; pengajuan ulang membuka permintaan baru dan riwayat lama tetap ada', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const dir = await loginAs(app, 'DIR');
    const ag = await agreementBy(legal.session);
    await f
      .transition(legal.session, 'agreements', ag.id, 'submit_review')
      .expect(200);
    await f
      .transition(dir.session, 'agreements', ag.id, 'request_revision')
      .expect(200);
    await f
      .transition(legal.session, 'agreements', ag.id, 'submit_review')
      .expect(200);

    const all = await inbox(
      dir.session,
      `scope=all&entityType=agreements&entityId=${ag.id}`,
    );
    expect(all.map((i) => i.status).sort()).toEqual([
      'menunggu_setuju',
      'revisi',
    ]);
  });

  it('BR-16: pengusul yang juga berperan Direktur DITOLAK menyetujui permintaannya sendiri (422), status tidak berubah', async () => {
    const { user, email, password } = await createUser(app, { role: 'LEGAL' });
    const dirRole = await prisma.raw.role.findUniqueOrThrow({
      where: { code: 'DIR' },
    });
    await prisma.raw.userRole.create({
      data: { userId: user.id, roleId: dirRole.id },
    });
    const both = await login(app, email, password);
    const ag = await agreementBy(both);
    await f.transition(both, 'agreements', ag.id, 'submit_review').expect(200);

    const res = await f
      .transition(both, 'agreements', ag.id, 'approve')
      .expect(422);
    expect(res.body.code).toBe('SELF_APPROVAL_FORBIDDEN');
    expect(res.body.reasons[0].code).toBe('SELF_APPROVAL_FORBIDDEN');
    const rev = await f
      .transition(both, 'agreements', ag.id, 'request_revision')
      .expect(422);
    expect(rev.body.reasons[0].code).toBe('SELF_APPROVAL_FORBIDDEN');
    const got = await as(app, both).get(`${V}/agreements/${ag.id}`).expect(200);
    expect(got.body.signStatus).toBe('review');

    // Direktur lain boleh memutuskan permintaan yang sama
    const other = await loginAs(app, 'DIR');
    await f
      .transition(other.session, 'agreements', ag.id, 'approve')
      .expect(200);
  });

  it('peran tanpa wewenang tidak bisa memutuskan: CS, Ops, Finance, PIC → 403; Legal tidak bisa menyetujui miliknya', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const ag = await agreementBy(legal.session);
    await f
      .transition(legal.session, 'agreements', ag.id, 'submit_review')
      .expect(200);
    for (const role of ['CS', 'OPS', 'FINANCE', 'PIC_TEKNIS']) {
      const who = await loginAs(app, role);
      const res = await f.transition(
        who.session,
        'agreements',
        ag.id,
        'approve',
      );
      expect([403, 404]).toContain(res.status);
    }
    await f
      .transition(legal.session, 'agreements', ag.id, 'approve')
      .expect(403);
    const got = await as(app, legal.session)
      .get(`${V}/agreements/${ag.id}`)
      .expect(200);
    expect(got.body.signStatus).toBe('review');
  });

  it('perjanjian berstatus review tanpa permintaan persetujuan tidak bisa disetujui (422 APPROVAL_REQUEST_MISSING)', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const dir = await loginAs(app, 'DIR');
    const ag = await agreementBy(legal.session);
    await prisma.raw.agreement.update({
      where: { id: BigInt(ag.id) },
      data: { signStatus: 'review' },
    });
    const res = await f
      .transition(dir.session, 'agreements', ag.id, 'approve')
      .expect(422);
    expect(res.body.reasons[0].code).toBe('APPROVAL_REQUEST_MISSING');
  });

  it('akses inbox mengikuti izin: PIC Teknis dan CS hanya melihat usulan miliknya (kosong), detail milik orang lain 404', async () => {
    const legal = await loginAs(app, 'LEGAL');
    const ag = await agreementBy(legal.session);
    await f
      .transition(legal.session, 'agreements', ag.id, 'submit_review')
      .expect(200);
    const dir = await loginAs(app, 'DIR');
    const req = (await inbox(dir.session, 'scope=all')).find(
      (i) => i.entityId === ag.id,
    )!;
    for (const role of ['PIC_TEKNIS', 'CS']) {
      const who = await loginAs(app, role);
      expect(
        (await inbox(who.session, 'scope=all')).some(
          (i) => i.entityId === ag.id,
        ),
      ).toBe(false);
      await as(app, who.session).get(`${V}/approvals/${req.id}`).expect(404);
    }
    // Finance (Verifikasi) melihat tetapi tidak bisa memutuskan
    const fin = await loginAs(app, 'FINANCE');
    const seen = (await inbox(fin.session, 'scope=open')).find(
      (i) => i.entityId === ag.id,
    )!;
    expect(seen.canDecide).toBe(false);
    // jenis entitas liar ditolak validasi
    await as(app, dir.session)
      .get(`${V}/approvals?entityType=hacks`)
      .expect(400);
  });
});
