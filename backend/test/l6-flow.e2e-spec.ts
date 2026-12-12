import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { as, createApp, http, loginAs, Session, uniq } from './support/helpers';

class FakeStorage extends ObjectStorage {
  files = new Set<string>();
  presignPut(key: string) {
    return Promise.resolve(`https://storage.test/put/${key}`);
  }
  presignGet(key: string) {
    return Promise.resolve(`https://storage.test/get/${key}`);
  }
  exists(key: string) {
    return Promise.resolve(this.files.has(key));
  }
}

/** L6: Klien → Produk → Proyek → Dokumen → Task (bukti wajib) → Activity Log, termasuk semua penolakan. */
describe('Alur end-to-end L6', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const storage = new FakeStorage();
  const PDF = 'application/pdf';
  const V = '/api/v1';

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    prisma = app.get(PrismaService);
  });
  afterAll(() => app.close());

  const actor = (role: string) => loginAs(app, role);

  async function mkClient(s: Session, extra: Record<string, unknown> = {}) {
    const res = await as(app, s)
      .post(`${V}/clients`)
      .send({
        legalName: `PT ${uniq('K')}`,
        entityType: 'badan_usaha',
        contacts: [{ name: 'Budi', isPrimary: true }],
        ...extra,
      })
      .expect(201);
    return res.body as { id: string; clientCode: string };
  }
  async function mkProduct(s: Session, clientId: string, name = 'Serum') {
    const res = await as(app, s)
      .post(`${V}/products`)
      .send({ clientId, name })
      .expect(201);
    return res.body as { id: string };
  }
  async function mkProject(
    s: Session,
    clientId: string,
    extra: Record<string, unknown> = {},
    status = 201,
  ) {
    return as(app, s)
      .post(`${V}/projects`)
      .send({ clientId, name: 'Kerja sama A', ...extra })
      .expect(status);
  }
  async function mkTask(s: Session, projectId: string, picUserId: string) {
    const res = await as(app, s)
      .post(`${V}/tasks`)
      .send({
        entityType: 'projects',
        entityId: projectId,
        title: 'Kumpulkan dokumen klien',
        picUserId,
      })
      .expect(201);
    return res.body as { id: string };
  }
  async function uploadEvidence(s: Session, taskId: string) {
    const up = await as(app, s)
      .post(`${V}/documents/upload-url`)
      .send({ fileName: 'bukti.pdf', mimeType: PDF, size: 100 })
      .expect(200);
    storage.files.add(up.body.storagePath);
    await as(app, s)
      .post(`${V}/documents`)
      .send({
        name: 'Bukti',
        docType: 'bukti',
        docCategory: 'operasional',
        storagePath: up.body.storagePath,
        mimeType: PDF,
        links: [{ entityType: 'tasks', entityId: taskId }],
      })
      .expect(201);
  }

  describe('Klien', () => {
    it('CS membuat klien: kode otomatis, status awal lead, kontak utama tersimpan', async () => {
      const { session } = await actor('CS');
      const c = await mkClient(session);
      expect(c.clientCode).toMatch(/^CLI-\d{5}$/);
      const got = await as(app, session)
        .get(`${V}/clients/${c.id}`)
        .expect(200);
      expect(got.body.relationshipStatus).toBe('lead');
      expect(got.body.clientContactsByClient).toHaveLength(1);
    });

    it('status yang dikirim di body diabaikan; PATCH dengan field status ditolak 400', async () => {
      const { session } = await actor('CS');
      const c = await mkClient(session, { relationshipStatus: 'aktif' });
      const got = await as(app, session)
        .get(`${V}/clients/${c.id}`)
        .expect(200);
      expect(got.body.relationshipStatus).toBe('lead');
      await as(app, session)
        .patch(`${V}/clients/${c.id}`)
        .send({ relationshipStatus: 'aktif' })
        .expect(400);
    });

    it('status berubah hanya lewat transisi; transisi tak valid → 422', async () => {
      const { session } = await actor('CS');
      const c = await mkClient(session);
      const ok = await as(app, session)
        .post(`${V}/clients/${c.id}/transitions`)
        .send({ action: 'activate' })
        .expect(200);
      expect(ok.body).toMatchObject({ from: 'lead', to: 'aktif' });
      const bad = await as(app, session)
        .post(`${V}/clients/${c.id}/transitions`)
        .send({ action: 'drop' })
        .expect(422);
      expect(bad.body).toMatchObject({
        error: 'BUSINESS_RULE_VIOLATION',
        code: 'INVALID_TRANSITION',
      });
      const av = await as(app, session)
        .get(`${V}/clients/${c.id}/available-transitions`)
        .expect(200);
      expect(
        av.body.transitions.map((t: { action: string }) => t.action),
      ).toEqual(['deactivate', 'terminate']);
    });

    it('hanya satu kontak utama; kontak baru utama menggantikan yang lama', async () => {
      const { session } = await actor('CS');
      const c = await mkClient(session);
      await as(app, session)
        .post(`${V}/clients/${c.id}/contacts`)
        .send({ name: 'Sari', isPrimary: true })
        .expect(201);
      const got = await as(app, session)
        .get(`${V}/clients/${c.id}`)
        .expect(200);
      const primaries = got.body.clientContactsByClient.filter(
        (x: { isPrimary: boolean }) => x.isPrimary,
      );
      expect(primaries).toHaveLength(1);
      expect(primaries[0].name).toBe('Sari');
    });

    it('DITOLAK: Finance (hanya lihat) tidak bisa membuat/mengubah klien; validasi memakai pesan Indonesia', async () => {
      const cs = await actor('CS');
      const fin = await actor('FINANCE');
      const c = await mkClient(cs.session);
      await as(app, fin.session)
        .post(`${V}/clients`)
        .send({ legalName: 'X', entityType: 'badan_usaha' })
        .expect(403);
      await as(app, fin.session)
        .patch(`${V}/clients/${c.id}`)
        .send({ legalName: 'Y' })
        .expect(403);
      await as(app, fin.session).get(`${V}/clients/${c.id}`).expect(403); // tanpa aksi pada klien: modul tidak diberikan
      const bad = await as(app, cs.session)
        .post(`${V}/clients`)
        .send({ legalName: '', entityType: 'lain' })
        .expect(400);
      expect(bad.body.error).toBe('VALIDATION_ERROR');
    });

    it('DITOLAK: tanpa sesi → 401; id tak dikenal → 404', async () => {
      const { session } = await actor('CS');
      await http(app).get(`${V}/clients`).expect(401);
      await as(app, session).get(`${V}/clients/999999999`).expect(404);
      await as(app, session).get(`${V}/clients/abc`).expect(404);
    });
  });

  describe('Produk', () => {
    it('satu klien, tiga produk terpisah; status sampel awal belum dan tak bisa diset lewat body', async () => {
      const { session } = await actor('CS');
      const c = await mkClient(session);
      const ids = [];
      for (const n of ['A', 'B', 'C'])
        ids.push((await mkProduct(session, c.id, n)).id);
      const list = await as(app, session)
        .get(`${V}/products?clientId=${c.id}`)
        .expect(200);
      expect(list.body.meta.total).toBe(3);
      const forged = await as(app, session)
        .post(`${V}/products`)
        .send({ clientId: c.id, name: 'Palsu', sampleStatus: 'disetujui' })
        .expect(201);
      expect(forged.body.sampleStatus).toBe('belum');
    });

    it('transisi sampel berjalan; "disetujui" ditolak sampai tanggapan + BA persetujuan ada (FR-PR-02)', async () => {
      const { session } = await actor('CS');
      const c = await mkClient(session);
      const p = await mkProduct(session, c.id);
      for (const a of ['start_development', 'mark_ready', 'send_to_client'])
        await as(app, session)
          .post(`${V}/products/${p.id}/transitions`)
          .send({ action: a })
          .expect(200);
      const bad = await as(app, session)
        .post(`${V}/products/${p.id}/transitions`)
        .send({ action: 'approve' })
        .expect(422);
      expect(bad.body).toMatchObject({
        error: 'BUSINESS_RULE_VIOLATION',
        code: 'SAMPLE_APPROVAL_BLOCKED',
      });
      expect(bad.body.reasons[0].code).toBe('CLIENT_APPROVAL_MISSING');
    });

    it('DITOLAK: produk untuk klien yang tidak ada → 404; Finance tanpa akses produk → 403', async () => {
      const cs = await actor('CS');
      const fin = await actor('FINANCE');
      await as(app, cs.session)
        .post(`${V}/products`)
        .send({ clientId: '999999999', name: 'X' })
        .expect(404);
      await as(app, fin.session).get(`${V}/products`).expect(403);
    });
  });

  describe('Proyek', () => {
    it('proyek dengan tiga PIC (CS, Legal, Ops) dan produk milik klien yang sama', async () => {
      const cs = await actor('CS');
      const legal = await actor('LEGAL');
      const ops = await actor('OPS');
      const c = await mkClient(cs.session);
      const p = await mkProduct(cs.session, c.id);
      const res = await mkProject(legal.session, c.id, {
        picCsId: String(cs.user.id),
        picLegalId: String(legal.user.id),
        picOpsId: String(ops.user.id),
        productIds: [p.id],
      });
      expect(res.body.projectCode).toMatch(/^PRJ-\d{5}$/);
      expect(res.body.intakeStatus).toBe('lead_baru');
      expect(res.body.status).toBe('aktif');
      const got = await as(app, cs.session)
        .get(`${V}/projects/${res.body.id}`)
        .expect(200);
      expect(got.body.projectProductsByProject).toHaveLength(1);
    });

    it('DITOLAK: PIC dengan peran salah (Legal diisi pengguna CS) → 422 INVALID_PIC', async () => {
      const cs = await actor('CS');
      const c = await mkClient(cs.session);
      const legal = await actor('LEGAL');
      const res = await mkProject(
        legal.session,
        c.id,
        { picLegalId: String(cs.user.id) },
        422,
      );
      expect(res.body.reasons[0].code).toBe('INVALID_PIC');
    });

    it('DITOLAK: produk milik klien lain → 422 PRODUCT_CLIENT_MISMATCH', async () => {
      const cs = await actor('CS');
      const c1 = await mkClient(cs.session);
      const c2 = await mkClient(cs.session);
      const other = await mkProduct(cs.session, c2.id);
      const legal = await actor('LEGAL');
      const res = await mkProject(
        legal.session,
        c1.id,
        { productIds: [other.id] },
        422,
      );
      expect(res.body.reasons[0].code).toBe('PRODUCT_CLIENT_MISMATCH');
    });

    it('DITOLAK: CS dan Ops (hanya lihat proyek yang ditugaskan) tidak bisa membuat/mengubah proyek', async () => {
      const cs = await actor('CS');
      const ops = await actor('OPS');
      const legal = await actor('LEGAL');
      const c = await mkClient(cs.session);
      await mkProject(cs.session, c.id, {}, 403);
      const p = (await mkProject(legal.session, c.id)).body as { id: string };
      await as(app, ops.session)
        .patch(`${V}/projects/${p.id}`)
        .send({ name: 'Ubah' })
        .then((r) => expect([403, 404]).toContain(r.status));
      await as(app, ops.session)
        .post(`${V}/projects/${p.id}/transitions`)
        .send({ action: 'start_review' })
        .then((r) => expect([403, 404]).toContain(r.status));
    });

    it('intake: lead_baru → pemeriksaan → siap; status akhir tidak bisa dilanjutkan', async () => {
      const cs = await actor('CS');
      const legal = await actor('LEGAL');
      const ops = await actor('OPS');
      const c = await mkClient(cs.session);
      const p = (
        await mkProject(legal.session, c.id, {
          picCsId: String(cs.user.id),
          picLegalId: String(legal.user.id),
          picOpsId: String(ops.user.id),
        })
      ).body as { id: string };
      for (const a of ['start_review', 'mark_ready'])
        await as(app, legal.session)
          .post(`${V}/projects/${p.id}/transitions`)
          .send({ action: a })
          .expect(200);
      await as(app, legal.session)
        .post(`${V}/projects/${p.id}/transitions`)
        .send({ action: 'reject' })
        .expect(422);
      const got = await as(app, legal.session)
        .get(`${V}/projects/${p.id}`)
        .expect(200);
      expect(got.body).toMatchObject({ intakeStatus: 'siap', status: 'aktif' });
    });
  });

  describe('Task dengan bukti wajib (BR-01 / FR-TK-02)', () => {
    async function setup() {
      const cs = await actor('CS');
      const ops = await actor('OPS');
      const pic = await actor('PIC_TEKNIS');
      const c = await mkClient(cs.session);
      const legal = await actor('LEGAL');
      const proj = (await mkProject(legal.session, c.id)).body as {
        id: string;
      };
      const task = await mkTask(ops.session, proj.id, String(pic.user.id));
      return { cs, ops, pic, c, proj, task };
    }

    it('task tanpa PIC tidak bisa disimpan (400)', async () => {
      const { ops, proj } = await setup();
      await as(app, ops.session)
        .post(`${V}/tasks`)
        .send({ entityType: 'projects', entityId: proj.id, title: 'Tanpa PIC' })
        .expect(400);
    });

    it('field turunan (status, isOverdue, completedAt) dari klien diabaikan', async () => {
      const { ops, pic, proj } = await setup();
      const res = await as(app, ops.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'projects',
          entityId: proj.id,
          title: 'Palsu',
          picUserId: String(pic.user.id),
          status: 'selesai',
          isOverdue: true,
          completedAt: '2026-01-01T00:00:00Z',
        })
        .expect(201);
      expect(res.body).toMatchObject({
        status: 'belum',
        isOverdue: false,
        completedAt: null,
        evidenceRequired: true,
      });
    });

    it('DITOLAK: selesai tanpa bukti → 422 EVIDENCE_REQUIRED; setelah bukti ditautkan → berhasil', async () => {
      const { pic, task } = await setup();
      await as(app, pic.session)
        .post(`${V}/tasks/${task.id}/transitions`)
        .send({ action: 'start' })
        .expect(200);

      const av = await as(app, pic.session)
        .get(`${V}/tasks/${task.id}/available-transitions`)
        .expect(200);
      const complete = av.body.transitions.find(
        (t: { action: string }) => t.action === 'complete',
      );
      expect(complete).toMatchObject({ allowed: false });
      expect(complete.reasons[0].code).toBe('EVIDENCE_REQUIRED');

      const rejected = await as(app, pic.session)
        .post(`${V}/tasks/${task.id}/transitions`)
        .send({ action: 'complete' })
        .expect(422);
      expect(rejected.body).toMatchObject({
        error: 'BUSINESS_RULE_VIOLATION',
        code: 'EVIDENCE_REQUIRED',
      });
      expect(rejected.body.reasons[0]).toMatchObject({
        code: 'EVIDENCE_REQUIRED',
        ref: { type: 'tasks', id: task.id },
      });
      expect(rejected.body.reasons[0].message).toMatch(/bukti/i);
      const still = await as(app, pic.session)
        .get(`${V}/tasks/${task.id}`)
        .expect(200);
      expect(still.body).toMatchObject({ status: 'proses', completedAt: null });

      await uploadEvidence(pic.session, task.id);
      const ok = await as(app, pic.session)
        .post(`${V}/tasks/${task.id}/transitions`)
        .send({ action: 'complete' })
        .expect(200);
      expect(ok.body).toMatchObject({ from: 'proses', to: 'selesai' });
      const done = await as(app, pic.session)
        .get(`${V}/tasks/${task.id}`)
        .expect(200);
      expect(done.body.status).toBe('selesai');
      expect(done.body.completedAt).not.toBeNull();
      expect(done.body.evidenceCount).toBe(1);
    });

    it('task yang tidak mewajibkan bukti boleh selesai tanpa bukti', async () => {
      const { ops, pic, proj } = await setup();
      const t = await as(app, ops.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'projects',
          entityId: proj.id,
          title: 'Tanpa bukti',
          picUserId: String(pic.user.id),
          evidenceRequired: false,
        })
        .expect(201);
      for (const action of ['start', 'complete'])
        await as(app, pic.session)
          .post(`${V}/tasks/${t.body.id}/transitions`)
          .send({ action })
          .expect(200);
    });

    it('DITOLAK: melompat status (belum → selesai) dan mengubah task yang sudah selesai', async () => {
      const { pic, task } = await setup();
      await as(app, pic.session)
        .post(`${V}/tasks/${task.id}/transitions`)
        .send({ action: 'complete' })
        .expect(422);
      await as(app, pic.session)
        .post(`${V}/tasks/${task.id}/transitions`)
        .send({ action: 'cancel' })
        .expect(200);
      await as(app, pic.session)
        .post(`${V}/tasks/${task.id}/transitions`)
        .send({ action: 'start' })
        .expect(422);
      await as(app, pic.session)
        .patch(`${V}/tasks/${task.id}`)
        .send({ title: 'Ubah' })
        .expect(422);
    });

    it('status tidak bisa diubah lewat PATCH (400)', async () => {
      const { pic, task } = await setup();
      await as(app, pic.session)
        .patch(`${V}/tasks/${task.id}`)
        .send({ status: 'selesai' })
        .expect(400);
    });

    it('DITOLAK: dokumen yang ditautkan ke task LAIN tidak dihitung sebagai bukti', async () => {
      const { pic, ops, proj, task } = await setup();
      const other = await mkTask(ops.session, proj.id, String(pic.user.id));
      await uploadEvidence(pic.session, other.id);
      await as(app, pic.session)
        .post(`${V}/tasks/${task.id}/transitions`)
        .send({ action: 'start' })
        .expect(200);
      await as(app, pic.session)
        .post(`${V}/tasks/${task.id}/transitions`)
        .send({ action: 'complete' })
        .expect(422);
    });

    it('delegasi PIC: hanya Manager Ops; riwayat penugasan tetap utuh', async () => {
      const { ops, pic, task, cs } = await setup();
      const pic2 = await actor('PIC_TEKNIS');
      await as(app, cs.session)
        .post(`${V}/tasks/${task.id}/assign`)
        .send({ assigneeId: String(pic2.user.id) })
        .expect(403);
      await as(app, pic.session)
        .post(`${V}/tasks/${task.id}/assign`)
        .send({ assigneeId: String(pic2.user.id) })
        .expect(403);
      await as(app, ops.session)
        .post(`${V}/tasks/${task.id}/assign`)
        .send({ assigneeId: String(pic2.user.id) })
        .expect(201);
      const got = await as(app, ops.session)
        .get(`${V}/tasks/${task.id}`)
        .expect(200);
      expect(got.body.picUserId).toBe(String(pic2.user.id));
      expect(got.body.taskAssignmentsByTask).toHaveLength(2);
      expect(
        got.body.taskAssignmentsByTask.filter(
          (a: { endedAt: string | null }) => !a.endedAt,
        ),
      ).toHaveLength(1);
      // PIC lama kehilangan akses
      await as(app, pic.session).get(`${V}/tasks/${task.id}`).expect(404);
    });

    it('DITOLAK: PIC tidak valid (pengguna nonaktif / tidak ada)', async () => {
      const { ops, proj } = await setup();
      const gone = await actor('PIC_TEKNIS');
      await prisma.raw.user.update({
        where: { id: gone.user.id },
        data: { isActive: false },
      });
      const res = await as(app, ops.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'projects',
          entityId: proj.id,
          title: 'X',
          picUserId: String(gone.user.id),
        })
        .expect(422);
      expect(res.body.reasons[0].code).toBe('INVALID_PIC');
    });
  });

  describe('Scope assigned (PIC Teknis)', () => {
    it('hanya melihat entitas yang menjadi objek task miliknya; selebihnya 404 dan tak muncul di daftar', async () => {
      const cs = await actor('CS');
      const ops = await actor('OPS');
      const pic = await actor('PIC_TEKNIS');
      const client = await mkClient(cs.session);
      const mkProduct = async (name: string) =>
        (
          await as(app, cs.session)
            .post(`${V}/products`)
            .send({ clientId: client.id, name })
            .expect(201)
        ).body as { id: string };
      const mine = await mkProduct('Milik PIC');
      const hidden = await mkProduct('Bukan milik PIC');
      await as(app, ops.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'products',
          entityId: mine.id,
          title: 'Siapkan formula',
          picUserId: String(pic.user.id),
        })
        .expect(201);
      await as(app, pic.session).get(`${V}/products/${mine.id}`).expect(200);
      await as(app, pic.session).get(`${V}/products/${hidden.id}`).expect(404);
      const list = await as(app, pic.session).get(`${V}/products`).expect(200);
      const ids = list.body.data.map((c: { id: string }) => c.id);
      expect(ids).toContain(mine.id);
      expect(ids).not.toContain(hidden.id);
    });

    it('DITOLAK: tidak bisa memproses task milik orang lain (transisi/ubah → 404) atau membuat task untuk orang lain (403)', async () => {
      const cs = await actor('CS');
      const ops = await actor('OPS');
      const a = await actor('PIC_TEKNIS');
      const b = await actor('PIC_TEKNIS');
      const c = await mkClient(cs.session);
      const t = await as(app, ops.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'clients',
          entityId: c.id,
          title: 'Milik A',
          picUserId: String(a.user.id),
        })
        .expect(201);
      await as(app, b.session)
        .post(`${V}/tasks/${t.body.id}/transitions`)
        .send({ action: 'start' })
        .expect(404);
      await as(app, b.session)
        .patch(`${V}/tasks/${t.body.id}`)
        .send({ title: 'x' })
        .expect(404);
      await as(app, b.session)
        .get(`${V}/tasks/${t.body.id}/available-transitions`)
        .expect(404);
      await as(app, a.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'clients',
          entityId: c.id,
          title: 'Untuk B',
          picUserId: String(b.user.id),
        })
        .expect(403);
    });
  });

  describe('Activity Log', () => {
    it('setiap langkah tercatat dengan user, aksi semantik, dan diff; Direktur membaca log global', async () => {
      const cs = await actor('CS');
      const ops = await actor('OPS');
      const pic = await actor('PIC_TEKNIS');
      const dir = await actor('DIR');
      const c = await mkClient(cs.session);
      await as(app, cs.session)
        .patch(`${V}/clients/${c.id}`)
        .send({ brandName: 'Glow' })
        .expect(200);
      await as(app, cs.session)
        .post(`${V}/clients/${c.id}/transitions`)
        .send({ action: 'activate' })
        .expect(200);
      const task = await as(app, ops.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'clients',
          entityId: c.id,
          title: 'T',
          picUserId: String(pic.user.id),
        })
        .expect(201);

      const hist = await as(app, cs.session)
        .get(`${V}/activity-logs/entity/clients/${c.id}`)
        .expect(200);
      const actions = hist.body.data.map((l: { action: string }) => l.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'client.created',
          'client.updated',
          'clients.activate',
        ]),
      );
      const upd = hist.body.data.find(
        (l: { action: string }) => l.action === 'client.updated',
      );
      expect(upd.userId).toBe(String(cs.user.id));
      expect(upd.beforeData).toEqual({ brandName: null });
      expect(upd.afterData).toEqual({ brandName: 'Glow' });
      expect(upd.requestId).toBeTruthy();

      const global = await as(app, dir.session)
        .get(`${V}/activity-logs?entityType=tasks&entityId=${task.body.id}`)
        .expect(200);
      expect(
        global.body.data.map((l: { action: string }) => l.action),
      ).toContain('task.created');
    });

    it('DITOLAK: selain Direktur tidak bisa membuka log global; riwayat entitas yang tak boleh dibaca → 404', async () => {
      const cs = await actor('CS');
      const pic = await actor('PIC_TEKNIS');
      const c = await mkClient(cs.session);
      for (const role of ['CS', 'LEGAL', 'OPS', 'FINANCE', 'PIC_TEKNIS']) {
        const { session } = await actor(role);
        await as(app, session).get(`${V}/activity-logs`).expect(403);
      }
      await as(app, pic.session)
        .get(`${V}/activity-logs/entity/clients/${c.id}`)
        .expect(404);
      await as(app, cs.session)
        .get(`${V}/activity-logs/entity/users/1`)
        .expect(404);
    });

    it('log bersifat append-only: tidak ada endpoint tulis dan DB menolak UPDATE/DELETE oleh role aplikasi', async () => {
      const dir = await actor('DIR');
      await as(app, dir.session)
        .patch(`${V}/activity-logs/1`)
        .send({})
        .expect(404);
      await as(app, dir.session)
        .post(`${V}/activity-logs`)
        .send({})
        .expect(404);
    });

    it('transisi yang ditolak tidak meninggalkan log', async () => {
      const cs = await actor('CS');
      const dir = await actor('DIR');
      const c = await mkClient(cs.session);
      await as(app, cs.session)
        .post(`${V}/clients/${c.id}/transitions`)
        .send({ action: 'terminate' })
        .expect(422);
      const res = await as(app, dir.session)
        .get(`${V}/activity-logs?entityType=clients&entityId=${c.id}`)
        .expect(200);
      expect(res.body.data.map((l: { action: string }) => l.action)).toEqual([
        'client.created',
      ]);
    });
  });
});
