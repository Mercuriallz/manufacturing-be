import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { as, createApp, loginAs, uniq } from './support/helpers';
import { FakeStorage, flow, V } from './support/flow';

/** L7(a): iterasi sampel, perjanjian, intake proyek, peringatan klien mirip. */
describe('L7(a) sampel, perjanjian, intake, klien mirip (e2e)', () => {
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
  const actor = (role: string) => loginAs(app, role);

  describe('Iterasi sampel (FR-PR-02)', () => {
    async function sentProduct() {
      const cs = await actor('CS');
      const c = await f.client(cs.session);
      const p = await f.product(cs.session, c.id);
      for (const a of ['start_development', 'mark_ready', 'send_to_client'])
        await f.transition(cs.session, 'products', p.id, a).expect(200);
      return { cs, p };
    }
    const respond = (
      s: { cookie: string; csrf: string },
      id: string,
      body: object,
    ) => as(app, s).post(`${V}/products/${id}/samples/response`).send(body);

    it('mengirim sampel membuat iterasi 1 dengan tanggal kirim', async () => {
      const { cs, p } = await sentProduct();
      const its = await as(app, cs.session)
        .get(`${V}/products/${p.id}/samples`)
        .expect(200);
      expect(its.body).toHaveLength(1);
      expect(its.body[0]).toMatchObject({ iterationNo: 1, result: 'menunggu' });
      expect(its.body[0].sentDate).toMatch(/^\d{4}-\d{2}-\d{2}/);
    });

    it('DITOLAK: disetujui tanpa tanggapan klien → 422 CLIENT_APPROVAL_MISSING', async () => {
      const { cs, p } = await sentProduct();
      const res = await f
        .transition(cs.session, 'products', p.id, 'approve')
        .expect(422);
      expect(res.body.reasons[0].code).toBe('CLIENT_APPROVAL_MISSING');
    });

    it('DITOLAK: tanggapan "disetujui" tanpa Berita Acara, atau BA yang tidak tertaut ke produk', async () => {
      const { cs, p } = await sentProduct();
      const other = await f.product(
        cs.session,
        (await f.client(cs.session)).id,
      );
      const body = { result: 'disetujui', clientResponseDate: '2026-12-01' };
      const a = await respond(cs.session, p.id, body).expect(422);
      expect(a.body.code).toBe('APPROVAL_DOC_REQUIRED');
      const foreign = await f.document(cs.session, [
        { entityType: 'products', entityId: other.id },
      ]);
      const b = await respond(cs.session, p.id, {
        ...body,
        approvalDocId: foreign,
      }).expect(422);
      expect(b.body.code).toBe('APPROVAL_DOC_REQUIRED');
    });

    it('disetujui dengan BA terunggah → produk berstatus disetujui dan tidak bisa berubah lagi', async () => {
      const { cs, p } = await sentProduct();
      const ba = await f.document(cs.session, [
        { entityType: 'products', entityId: p.id },
      ]);
      await respond(cs.session, p.id, {
        result: 'disetujui',
        clientResponseDate: '2026-12-01',
        approvalDocId: ba,
      }).expect(201);
      const ok = await f
        .transition(cs.session, 'products', p.id, 'approve')
        .expect(200);
      expect(ok.body).toMatchObject({ from: 'menunggu', to: 'disetujui' });
      const av = await as(app, cs.session)
        .get(`${V}/products/${p.id}/available-transitions`)
        .expect(200);
      expect(av.body.transitions).toEqual([]);
      await f.transition(cs.session, 'products', p.id, 'cancel').expect(422);
    });

    it('revisi: catatan wajib; request_revision membuka iterasi 2 + task baru; kirim ulang mengisi tanggal kirim iterasi 2', async () => {
      const { cs, p } = await sentProduct();
      await respond(cs.session, p.id, {
        result: 'revisi',
        clientResponseDate: '2026-12-02',
      }).expect(422);
      await respond(cs.session, p.id, {
        result: 'revisi',
        clientResponseDate: '2026-12-02',
        revisionNotes: 'Warna terlalu pekat',
      }).expect(201);
      await f
        .transition(cs.session, 'products', p.id, 'request_revision')
        .expect(200);

      const its = await as(app, cs.session)
        .get(`${V}/products/${p.id}/samples`)
        .expect(200);
      expect(
        its.body.map((i: { iterationNo: number; result: string }) => [
          i.iterationNo,
          i.result,
        ]),
      ).toEqual([
        [1, 'revisi'],
        [2, 'menunggu'],
      ]);
      expect(its.body[1].sentDate).toBeNull();
      const tasks = await as(app, cs.session)
        .get(`${V}/tasks?entityType=products&entityId=${p.id}`)
        .expect(200);
      expect(tasks.body.data).toHaveLength(1);
      expect(tasks.body.data[0].title).toMatch(/revisi sampel/i);

      for (const a of ['restart_development', 'mark_ready', 'send_to_client'])
        await f.transition(cs.session, 'products', p.id, a).expect(200);
      const again = await as(app, cs.session)
        .get(`${V}/products/${p.id}/samples`)
        .expect(200);
      expect(again.body).toHaveLength(2);
      expect(again.body[1].sentDate).not.toBeNull();
    });

    it('DITOLAK: request_revision tanpa tanggapan revisi; tanggapan saat sampel belum dikirim; hanya yang berhak mengubah produk', async () => {
      const { cs, p } = await sentProduct();
      const r = await f
        .transition(cs.session, 'products', p.id, 'request_revision')
        .expect(422);
      expect(r.body.reasons[0].code).toBe('CLIENT_RESPONSE_MISSING');

      const fresh = await f.product(
        cs.session,
        (await f.client(cs.session)).id,
      );
      const early = await respond(cs.session, fresh.id, {
        result: 'revisi',
        clientResponseDate: '2026-12-02',
        revisionNotes: 'x',
      }).expect(422);
      expect(early.body.code).toBe('SAMPLE_NOT_WITH_CLIENT');

      const legal = await actor('LEGAL'); // Legal hanya Lihat pada Produk
      await respond(legal.session, p.id, {
        result: 'revisi',
        clientResponseDate: '2026-12-02',
        revisionNotes: 'x',
      }).expect(403);
    });
  });

  describe('Perjanjian (FR-AG-01)', () => {
    async function setup() {
      const cs = await actor('CS');
      const legal = await actor('LEGAL');
      const dir = await actor('DIR');
      const c = await f.client(cs.session);
      const proj = (
        await as(app, legal.session)
          .post(`${V}/projects`)
          .send({ clientId: c.id, name: 'Kerja sama' })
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
      ).body as { id: string; signStatus: string };
      return { cs, legal, dir, proj, ag };
    }

    it('Legal membuat perjanjian berstatus draft; status di body diabaikan', async () => {
      const { ag, legal, proj } = await setup();
      expect(ag.signStatus).toBe('draft');
      const forged = await as(app, legal.session)
        .post(`${V}/agreements`)
        .send({
          projectId: proj.id,
          agreementNo: uniq('PKS/'),
          signStatus: 'ditandatangani',
        })
        .expect(201);
      expect(forged.body.signStatus).toBe('draft');
    });

    it('alur penuh: draft → review (Legal) → menunggu_ttd (Direktur) → ditandatangani (Legal), dengan guard', async () => {
      const { ag, legal, dir } = await setup();
      const sub = await f
        .transition(legal.session, 'agreements', ag.id, 'submit_review')
        .expect(422);
      expect(sub.body.reasons[0].code).toBe('DRAFT_DOCUMENT_REQUIRED');

      const doc = await f.document(legal.session, [
        { entityType: 'agreements', entityId: ag.id },
      ]);
      await f
        .transition(legal.session, 'agreements', ag.id, 'submit_review')
        .expect(200);
      await f
        .transition(legal.session, 'agreements', ag.id, 'approve')
        .expect(403); // Legal tidak boleh menyetujui
      await f
        .transition(dir.session, 'agreements', ag.id, 'approve')
        .expect(200);

      const sign = await f
        .transition(legal.session, 'agreements', ag.id, 'mark_signed')
        .expect(422);
      expect(sign.body.reasons.map((r: { code: string }) => r.code)).toEqual([
        'SIGNED_DATE_REQUIRED',
      ]);
      await as(app, legal.session)
        .patch(`${V}/agreements/${ag.id}`)
        .send({ signedDate: '2026-02-01' })
        .expect(200);
      const done = await f
        .transition(legal.session, 'agreements', ag.id, 'mark_signed')
        .expect(200);
      expect(done.body).toMatchObject({
        from: 'menunggu_ttd',
        to: 'ditandatangani',
      });
      void doc;
    });

    it('DITOLAK: direktur meminta revisi → kembali draft; Direktur tidak bisa mengajukan/menandai TTD (403)', async () => {
      const { ag, legal, dir } = await setup();
      await f.document(legal.session, [
        { entityType: 'agreements', entityId: ag.id },
      ]);
      await f
        .transition(legal.session, 'agreements', ag.id, 'submit_review')
        .expect(200);
      await f
        .transition(dir.session, 'agreements', ag.id, 'request_revision')
        .expect(200);
      const got = await as(app, legal.session)
        .get(`${V}/agreements/${ag.id}`)
        .expect(200);
      expect(got.body.signStatus).toBe('draft');
      await f
        .transition(dir.session, 'agreements', ag.id, 'submit_review')
        .expect(403);
    });

    async function signed() {
      const s = await setup();
      await as(app, s.legal.session)
        .patch(`${V}/agreements/${s.ag.id}`)
        .send({ signedDate: '2026-02-01' })
        .expect(200);
      await f.document(s.legal.session, [
        { entityType: 'agreements', entityId: s.ag.id },
      ]);
      for (const [who, a] of [
        [s.legal, 'submit_review'],
        [s.dir, 'approve'],
        [s.legal, 'mark_signed'],
      ] as const)
        await f.transition(who.session, 'agreements', s.ag.id, a).expect(200);
      return s;
    }

    it('perjanjian bertanda tangan tidak bisa diubah langsung (422) tetapi bisa di-addendum berurutan tanpa menghapus riwayat', async () => {
      const { ag, legal } = await signed();
      const edit = await as(app, legal.session)
        .patch(`${V}/agreements/${ag.id}`)
        .send({ specialTerms: 'x' })
        .expect(422);
      expect(edit.body.code).toBe('AGREEMENT_SIGNED');
      await as(app, legal.session)
        .post(`${V}/agreements/${ag.id}/clauses`)
        .send({ articleRef: 'Pasal 5', unitOverride: 'HK', daysOverride: 20 })
        .expect(422);

      const doc = await f.document(legal.session, [
        { entityType: 'agreements', entityId: ag.id },
      ]);
      for (const summary of ['Perpanjang masa berlaku', 'Ubah harga'])
        await as(app, legal.session)
          .post(`${V}/agreements/${ag.id}/amendments`)
          .send({ summary, documentId: doc })
          .expect(201);
      const got = await as(app, legal.session)
        .get(`${V}/agreements/${ag.id}`)
        .expect(200);
      expect(
        got.body.agreementAmendmentsByAgreement.map(
          (a: { amendmentNo: string }) => a.amendmentNo,
        ),
      ).toEqual(['ADD-1', 'ADD-2']);
    });

    it('DITOLAK: addendum sebelum TTD, dengan dokumen yang tak tertaut, dan oleh peran yang tidak berhak', async () => {
      const { ag, legal, cs } = await setup();
      const early = await as(app, legal.session)
        .post(`${V}/agreements/${ag.id}/amendments`)
        .send({ summary: 'x' })
        .expect(422);
      expect(early.body.code).toBe('AGREEMENT_NOT_SIGNED');

      const s = await signed();
      const stray = await f.document(s.legal.session, [
        { entityType: 'agreements', entityId: ag.id },
      ]);
      const bad = await as(app, s.legal.session)
        .post(`${V}/agreements/${s.ag.id}/amendments`)
        .send({ summary: 'x', documentId: stray })
        .expect(422);
      expect(bad.body.code).toBe('AMENDMENT_DOCUMENT_INVALID');
      await as(app, cs.session)
        .post(`${V}/agreements/${s.ag.id}/amendments`)
        .send({ summary: 'x' })
        .expect(403);
    });

    it('DITOLAK: CS tidak bisa membuat perjanjian (403); nomor ganda → 409; tanggal berakhir < mulai → 400', async () => {
      const { cs, legal, proj, ag } = await setup();
      await as(app, cs.session)
        .post(`${V}/agreements`)
        .send({ projectId: proj.id, agreementNo: uniq('X') })
        .expect(403);
      const existing = await prisma.raw.agreement.findUniqueOrThrow({
        where: { id: BigInt(ag.id) },
      });
      const dup = await as(app, legal.session)
        .post(`${V}/agreements`)
        .send({ projectId: proj.id, agreementNo: existing.agreementNo })
        .expect(409);
      expect(dup.body.error).toBe('CONFLICT');
      await as(app, legal.session)
        .post(`${V}/agreements`)
        .send({
          projectId: proj.id,
          agreementNo: uniq('Y'),
          startDate: '2026-05-01',
          endDate: '2026-04-01',
        })
        .expect(400);
    });

    it('daftar perjanjian dapat difilter per klien dan membawa ringkasan proyek', async () => {
      const a = await setup();
      const b = await setup();
      const { clientId } = (
        await as(app, a.legal.session)
          .get(`${V}/projects/${a.proj.id}`)
          .expect(200)
      ).body as { clientId: string };
      const res = await as(app, a.legal.session)
        .get(`${V}/agreements?clientId=${clientId}`)
        .expect(200);
      const rows = res.body.data as {
        id: string;
        project: { clientId: string };
      }[];
      expect(rows.map((x) => x.id)).toContain(a.ag.id);
      expect(rows.map((x) => x.id)).not.toContain(b.ag.id);
      expect(rows.every((x) => x.project.clientId === clientId)).toBe(true);
    });

    it('perjanjian yang akan berakhir dapat difilter (expiringWithinDays)', async () => {
      const { legal, proj } = await setup();
      const soon = new Date(Date.now() + 10 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const a = await as(app, legal.session)
        .post(`${V}/agreements`)
        .send({ projectId: proj.id, agreementNo: uniq('Z'), endDate: soon })
        .expect(201);
      const res = await as(app, legal.session)
        .get(`${V}/agreements?expiringWithinDays=30`)
        .expect(200);
      expect(res.body.data.map((x: { id: string }) => x.id)).toContain(
        a.body.id,
      );
    });
  });

  describe('Intake proyek → task lanjutan (FR-CL-02)', () => {
    it('"Siap Dilanjutkan" membuat task untuk PIC CS, Legal, Ops sesuai konfigurasi; tanpa PIC lengkap → 422', async () => {
      const cs = await actor('CS');
      const legal = await actor('LEGAL');
      const ops = await actor('OPS');
      const c = await f.client(cs.session);
      const mk = async (pics: object) =>
        (
          await as(app, legal.session)
            .post(`${V}/projects`)
            .send({ clientId: c.id, name: 'P', ...pics })
            .expect(201)
        ).body as { id: string };
      const bare = await mk({});
      await f
        .transition(legal.session, 'projects', bare.id, 'start_review')
        .expect(200);
      const blocked = await f
        .transition(legal.session, 'projects', bare.id, 'mark_ready')
        .expect(422);
      expect(blocked.body.reasons.map((r: { code: string }) => r.code)).toEqual(
        ['PIC_MISSING', 'PIC_MISSING', 'PIC_MISSING'],
      );

      const full = await mk({
        picCsId: String(cs.user.id),
        picLegalId: String(legal.user.id),
        picOpsId: String(ops.user.id),
      });
      await f
        .transition(legal.session, 'projects', full.id, 'start_review')
        .expect(200);
      await f
        .transition(legal.session, 'projects', full.id, 'mark_ready')
        .expect(200);
      const dir = await actor('DIR'); // Legal hanya melihat task miliknya (scope assigned)
      const tasks = await as(app, dir.session)
        .get(`${V}/tasks?entityType=projects&entityId=${full.id}`)
        .expect(200);
      expect(
        tasks.body.data.map((t: { picUserId: string }) => t.picUserId).sort(),
      ).toEqual([cs.user.id, legal.user.id, ops.user.id].map(String).sort());
      expect(
        tasks.body.data.every((t: { status: string }) => t.status === 'belum'),
      ).toBe(true);
    });
  });

  describe('Klien mirip (FR-CL-01)', () => {
    it('memperingatkan (tidak menolak) bila NIB sama atau nama mirip; tidak mengabaikan bentuk badan usaha', async () => {
      const cs = await actor('CS');
      const tag = uniq('Kosmetika').replace(/\d/g, 'x');
      const first = await f.client(cs.session, {
        legalName: `PT ${tag} Abadi`,
        nib: '1234567890123',
      });
      expect(first.warnings).toEqual([]);
      const byName = await f.client(cs.session, {
        legalName: `CV. ${tag} Abadi`,
      });
      expect(byName.warnings.map((w) => w.code)).toContain(
        'SIMILAR_CLIENT_NAME',
      );
      const byNib = await f.client(cs.session, {
        legalName: 'Nama Sama Sekali Lain',
        nib: '1234.5678.90123',
      });
      expect(byNib.warnings.map((w) => w.code)).toContain('SIMILAR_CLIENT_NIB');
      const distinct = await f.client(cs.session, {
        legalName: `${uniq('Zzz')} Lestari`,
      });
      expect(distinct.warnings).toEqual([]);
    });
  });

  describe('Matriks: Setujui/Verifikasi/Usulkan mencakup Lihat', () => {
    it('Direktur dapat membaca perjanjian yang disetujuinya, tetapi tetap tidak bisa mengubahnya', async () => {
      const legal = await actor('LEGAL');
      const dir = await actor('DIR');
      const cs = await actor('CS');
      const c = await f.client(cs.session);
      const proj = (
        await as(app, legal.session)
          .post(`${V}/projects`)
          .send({ clientId: c.id, name: 'P' })
          .expect(201)
      ).body;
      const ag = (
        await as(app, legal.session)
          .post(`${V}/agreements`)
          .send({ projectId: proj.id, agreementNo: uniq('Q') })
          .expect(201)
      ).body;
      await as(app, dir.session).get(`${V}/agreements/${ag.id}`).expect(200);
      await as(app, dir.session)
        .patch(`${V}/agreements/${ag.id}`)
        .send({ specialTerms: 'x' })
        .expect(403);
    });
  });
});
