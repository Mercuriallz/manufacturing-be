import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma/prisma.service';
import {
  as,
  createApp,
  createUser,
  login,
  loginAs,
  uniq,
} from './support/helpers';
import {
  TestClientsController,
  TestThingsController,
  thingStore,
} from './support/test-controllers';

describe('Authz, audit, error format, state machine (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createApp({
      controllers: [TestClientsController, TestThingsController],
    });
    prisma = app.get(PrismaService);
  });
  afterAll(() => app.close());

  describe('otorisasi lapis 1: @CheckAbility', () => {
    it('PIC Teknis tidak boleh membuat Client → 403 format standar', async () => {
      const { session } = await loginAs(app, 'PIC_TEKNIS');
      const res = await as(app, session)
        .post('/api/v1/test-clients')
        .send({ clientCode: uniq('C'), legalName: 'X' })
        .expect(403);
      expect(res.body).toMatchObject({ error: 'FORBIDDEN' });
      expect(res.body.requestId).toBeTruthy();
    });

    it('CS boleh membuat Client', async () => {
      const { session } = await loginAs(app, 'CS');
      await as(app, session)
        .post('/api/v1/test-clients')
        .send({ clientCode: uniq('C'), legalName: 'PT Uji' })
        .expect(201);
    });
  });

  describe('otorisasi lapis 2: accessibleBy (scope assigned PIC Teknis)', () => {
    it('PIC Teknis hanya melihat produk yang terkait task miliknya; Manager Ops melihat semua', async () => {
      const client = await prisma.raw.client.create({
        data: {
          clientCode: uniq('C'),
          legalName: 'PT A',
          entityType: 'badan_usaha',
        },
      });
      const mine = await prisma.raw.product.create({
        data: {
          productCode: uniq('P'),
          clientId: client.id,
          name: 'Produk Saya',
        },
      });
      await prisma.raw.product.create({
        data: {
          productCode: uniq('P'),
          clientId: client.id,
          name: 'Produk Orang Lain',
        },
      });

      const { session, user } = await loginAs(app, 'PIC_TEKNIS');
      await prisma.raw.task.create({
        data: {
          entityType: 'products',
          entityId: mine.id,
          title: 'Uji sampel',
          picUserId: user.id,
        },
      });

      const res = await as(app, session)
        .get('/api/v1/test-clients/products')
        .expect(200);
      expect(res.body.map((p: { name: string }) => p.name)).toEqual([
        'Produk Saya',
      ]);

      const ops = await loginAs(app, 'OPS');
      const all = await as(app, ops.session)
        .get('/api/v1/test-clients/products')
        .expect(200);
      expect(all.body.length).toBeGreaterThanOrEqual(2);
    });

    it('PIC Teknis tanpa task sama sekali → daftar kosong (bukan semua data)', async () => {
      const { session } = await loginAs(app, 'PIC_TEKNIS');
      const res = await as(app, session)
        .get('/api/v1/test-clients/products')
        .expect(200);
      expect(res.body).toEqual([]);
    });

    it('task yang dibatalkan tidak lagi memberi akses', async () => {
      const client = await prisma.raw.client.create({
        data: {
          clientCode: uniq('C'),
          legalName: 'PT B',
          entityType: 'badan_usaha',
        },
      });
      const p = await prisma.raw.product.create({
        data: {
          productCode: uniq('P'),
          clientId: client.id,
          name: 'Produk Batal',
        },
      });
      const { session, user } = await loginAs(app, 'PIC_TEKNIS');
      await prisma.raw.task.create({
        data: {
          entityType: 'products',
          entityId: p.id,
          title: 'x',
          picUserId: user.id,
          status: 'batal',
        },
      });
      const res = await as(app, session)
        .get('/api/v1/test-clients/products')
        .expect(200);
      expect(res.body).toEqual([]);
    });
  });

  describe('format error & validasi', () => {
    it('body tidak valid → 400 VALIDATION_ERROR + details + requestId', async () => {
      const { session } = await loginAs(app, 'CS');
      const res = await as(app, session)
        .post('/api/v1/test-clients')
        .send({ clientCode: '' })
        .expect(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
      expect(res.body.details.length).toBeGreaterThan(0);
      expect(res.body.requestId).toBeTruthy();
    });

    it('kode client duplikat → 409 CONFLICT (bukan 500)', async () => {
      const { session } = await loginAs(app, 'CS');
      const code = uniq('DUP');
      await as(app, session)
        .post('/api/v1/test-clients')
        .send({ clientCode: code, legalName: 'A' })
        .expect(201);
      const res = await as(app, session)
        .post('/api/v1/test-clients')
        .send({ clientCode: code, legalName: 'B' })
        .expect(409);
      expect(res.body).toMatchObject({ error: 'CONFLICT', code: 'DUPLICATE' });
    });

    it('request-id dari header dipakai kembali', async () => {
      const { session } = await loginAs(app, 'CS');
      const res = await as(app, session)
        .get('/api/v1/test-clients/products')
        .set('x-request-id', 'req-abc-123')
        .expect(200);
      expect(res.headers['x-request-id']).toBe('req-abc-123');
    });
  });

  describe('ActivityLogInterceptor', () => {
    it('POST dicatat: user, entitas, aksi, request id, after_data tanpa field sensitif', async () => {
      const { session, user } = await loginAs(app, 'CS');
      const res = await as(app, session)
        .post('/api/v1/test-clients')
        .set('x-request-id', 'audit-req-1')
        .send({ clientCode: uniq('C'), legalName: 'PT Audit' })
        .expect(201);
      const log = await prisma.raw.activityLog.findFirstOrThrow({
        where: {
          entityType: 'clients',
          entityId: BigInt(res.body.id),
          action: 'clients.create',
        },
      });
      expect(log.userId).toBe(user.id);
      expect(log.requestId).toBe('audit-req-1');
      expect((log.afterData as Record<string, unknown>).legalName).toBe(
        'PT Audit',
      );
    });

    it('PATCH mencatat diff before/after (hanya field yang berubah)', async () => {
      const { session, user } = await loginAs(app, 'CS');
      const created = await as(app, session)
        .post('/api/v1/test-clients')
        .send({ clientCode: uniq('C'), legalName: 'Lama' })
        .expect(201);
      expect(created.body.createdBy).toBe(user.id.toString()); // audit column diisi extension dari user sesi
      await as(app, session)
        .patch(`/api/v1/test-clients/${created.body.id}`)
        .send({ legalName: 'Baru' })
        .expect(200);
      const log = await prisma.raw.activityLog.findFirstOrThrow({
        where: { entityId: BigInt(created.body.id), action: 'clients.update' },
      });
      expect(log.beforeData).toEqual({
        legalName: 'Lama',
        updatedAt: expect.anything(),
        updatedBy: null,
      });
      expect(log.afterData).toMatchObject({
        legalName: 'Baru',
        updatedBy: user.id.toString(),
      });
      expect(Object.keys(log.beforeData as object)).not.toContain('clientCode');
    });

    it('request yang gagal (403/400) tidak meninggalkan log', async () => {
      const { session } = await loginAs(app, 'PIC_TEKNIS');
      const before = await prisma.raw.activityLog.count();
      await as(app, session)
        .post('/api/v1/test-clients')
        .send({ clientCode: uniq('C'), legalName: 'X' })
        .expect(403);
      expect(await prisma.raw.activityLog.count()).toBe(before);
    });

    it('login tidak dicatat sebagai write generik (SkipAudit)', async () => {
      const before = await prisma.raw.activityLog.count({
        where: { entityType: 'auth' },
      });
      await loginAs(app, 'CS');
      expect(
        await prisma.raw.activityLog.count({ where: { entityType: 'auth' } }),
      ).toBe(before);
    });

    it('activity_logs append-only di level aplikasi: update/delete ditolak', async () => {
      const log = await prisma.raw.activityLog.findFirstOrThrow();
      await expect(
        prisma.client.activityLog.update({
          where: { id: log.id },
          data: { action: 'x' },
        }),
      ).rejects.toThrow(/append-only/);
      await expect(prisma.client.activityLog.deleteMany({})).rejects.toThrow(
        /append-only/,
      );
    });
  });

  describe('state machine + endpoint transitions', () => {
    const put = (
      id: string,
      status: 'draft' | 'verifikasi' | 'aktif',
      verified = false,
    ) => thingStore.set(id, { status, verified });

    it('available-transitions: aksi tanpa izin disembunyikan, aksi yang diblokir guard tampil dengan alasan', async () => {
      put('1', 'verifikasi', false);
      const ops = await loginAs(app, 'OPS'); // punya verify PurchaseOrder
      const res = await as(app, ops.session)
        .get('/api/v1/test-things/1/available-transitions')
        .expect(200);
      expect(res.body.status).toBe('verifikasi');
      const verify = res.body.transitions.find(
        (t: { action: string }) => t.action === 'verify_ok',
      );
      expect(verify).toMatchObject({ to: 'aktif', allowed: false });
      expect(verify.reasons[0]).toMatchObject({
        code: 'NOT_VERIFIED',
        ref: { type: 'thing', id: '1' },
      });

      const cs = await loginAs(app, 'CS'); // BR-20: tidak punya verify
      const csRes = await as(app, cs.session)
        .get('/api/v1/test-things/1/available-transitions')
        .expect(200);
      expect(
        csRes.body.transitions.map((t: { action: string }) => t.action),
      ).toEqual(['request_revision']);
    });

    it('guard gagal → 422 BUSINESS_RULE_VIOLATION dengan reasons[] dan status tidak berubah', async () => {
      put('2', 'verifikasi', false);
      const ops = await loginAs(app, 'OPS');
      const res = await as(app, ops.session)
        .post('/api/v1/test-things/2/transitions')
        .send({ action: 'verify_ok' })
        .expect(422);
      expect(res.body).toMatchObject({
        error: 'BUSINESS_RULE_VIOLATION',
        code: 'THING_NOT_READY',
        message: 'Dokumen belum bisa diaktifkan.',
      });
      expect(res.body.reasons).toEqual([
        {
          code: 'NOT_VERIFIED',
          message: 'Verifikasi dokumen belum selesai',
          ref: { type: 'thing', id: '1' },
        },
      ]);
      expect(res.body.requestId).toBeTruthy();
      expect(thingStore.get('2')!.status).toBe('verifikasi');
    });

    it('aksi tidak ada pada status itu → 422 INVALID_TRANSITION', async () => {
      put('3', 'draft');
      const ops = await loginAs(app, 'OPS');
      const res = await as(app, ops.session)
        .post('/api/v1/test-things/3/transitions')
        .send({ action: 'verify_ok' })
        .expect(422);
      expect(res.body.code).toBe('INVALID_TRANSITION');
    });

    it('tanpa izin pada aksi → 403 walau guard terpenuhi (BR-20: CS tidak boleh verifikasi)', async () => {
      put('4', 'verifikasi', true);
      const cs = await loginAs(app, 'CS');
      await as(app, cs.session)
        .post('/api/v1/test-things/4/transitions')
        .send({ action: 'verify_ok' })
        .expect(403);
      expect(thingStore.get('4')!.status).toBe('verifikasi');
    });

    it('transisi sah: status berubah + SATU log semantik `test_things.verify_ok` (tanpa log generik ganda)', async () => {
      put('5', 'verifikasi', true);
      const ops = await loginAs(app, 'OPS');
      const res = await as(app, ops.session)
        .post('/api/v1/test-things/5/transitions')
        .set('x-request-id', 'trans-5')
        .send({ action: 'verify_ok', note: 'sudah cek' })
        .expect(200);
      expect(res.body).toMatchObject({ from: 'verifikasi', to: 'aktif' });
      expect(thingStore.get('5')!.status).toBe('aktif');
      const logs = await prisma.raw.activityLog.findMany({
        where: { requestId: 'trans-5' },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        action: 'test_things.verify_ok',
        entityType: 'test_things',
        userId: ops.user.id,
        note: 'sudah cek',
      });
      expect(logs[0].beforeData).toEqual({ status: 'verifikasi' });
      expect(logs[0].afterData).toEqual({ status: 'aktif' });
    });

    it('body dengan field `status` mentah tidak mengubah apa pun (hanya `action` yang dipakai)', async () => {
      put('6', 'draft');
      const ops = await loginAs(app, 'OPS');
      await as(app, ops.session)
        .post('/api/v1/test-things/6/transitions')
        .send({ action: 'tidak_ada', status: 'aktif' })
        .expect(422);
      expect(thingStore.get('6')!.status).toBe('draft');
    });

    it('id tidak ada → 404; id bukan angka → 404', async () => {
      const ops = await loginAs(app, 'OPS');
      await as(app, ops.session)
        .get('/api/v1/test-things/999/available-transitions')
        .expect(404);
      await as(app, ops.session)
        .get('/api/v1/test-things/abc/available-transitions')
        .expect(404);
    });
  });

  it('createUser tanpa peran tidak punya izin apa pun (fail closed)', async () => {
    const { email, password } = await createUser(app);
    const s = await login(app, email, password);
    await as(app, s)
      .post('/api/v1/test-clients')
      .send({ clientCode: uniq('C'), legalName: 'X' })
      .expect(403);
  });
});
