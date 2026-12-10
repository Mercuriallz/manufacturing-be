import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { HolidayCalendarService } from '../src/common/time/holiday-calendar.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import {
  as,
  createApp,
  createUser,
  http,
  login,
  loginAs,
  uniq,
} from './support/helpers';

/** L7(b): pengguna & peran, izin peran, kalender libur, pencarian dokumen. */
describe('L7(b) pengguna, peran, libur, pencarian dokumen (e2e)', () => {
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
  const newUser = (over: Record<string, unknown> = {}) => ({
    name: 'Orang Baru',
    email: `${uniq('n')}@test.local`,
    roleCodes: ['CS'],
    password: 'Rahasia12345',
    ...over,
  });

  describe('Pengguna (FR-UA-02/03/04)', () => {
    it('Direktur membuat pengguna; hash password tidak pernah bocor; pengguna baru bisa login', async () => {
      const dir = await actor('DIR');
      const body = newUser();
      const res = await as(app, dir.session)
        .post(`${V}/users`)
        .send(body)
        .expect(201);
      expect(res.body.roles.map((r: { code: string }) => r.code)).toEqual([
        'CS',
      ]);
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|totpSecret/);
      await login(app, body.email, body.password);
      const list = await as(app, dir.session)
        .get(`${V}/users?role=CS`)
        .expect(200);
      expect(JSON.stringify(list.body)).not.toMatch(/passwordHash|totpSecret/);
    });

    it('DITOLAK: password lemah → 400; email ganda → 422; non-Direktur/CS tidak bisa membuka daftar → 403', async () => {
      const dir = await actor('DIR');
      const cs = await actor('CS');
      await as(app, dir.session)
        .post(`${V}/users`)
        .send(newUser({ password: 'pendek1' }))
        .expect(400);
      await as(app, dir.session)
        .post(`${V}/users`)
        .send(newUser({ password: 'hanyahurufsaja' }))
        .expect(400);
      const dup = newUser();
      await as(app, dir.session).post(`${V}/users`).send(dup).expect(201);
      const again = await as(app, dir.session)
        .post(`${V}/users`)
        .send(dup)
        .expect(422);
      expect(again.body.code).toBe('EMAIL_TAKEN');
      await as(app, cs.session).get(`${V}/users`).expect(403);
      await as(app, cs.session).post(`${V}/users`).send(newUser()).expect(403);
    });

    it('Manager Ops hanya boleh menambah/mengubah akun PIC Teknis (FR-UA-04); selain itu 403', async () => {
      const ops = await actor('OPS');
      const dir = await actor('DIR');
      const pic = await as(app, ops.session)
        .post(`${V}/users`)
        .send(newUser({ roleCodes: ['PIC_TEKNIS'] }))
        .expect(201);
      await as(app, ops.session)
        .post(`${V}/users`)
        .send(newUser({ roleCodes: ['CS'] }))
        .expect(403);
      await as(app, ops.session)
        .post(`${V}/users`)
        .send(newUser({ roleCodes: ['PIC_TEKNIS', 'DIR'] }))
        .expect(403);
      await as(app, ops.session)
        .patch(`${V}/users/${pic.body.id}`)
        .send({ name: 'PIC Ubah' })
        .expect(200);

      const cs = await as(app, dir.session)
        .post(`${V}/users`)
        .send(newUser())
        .expect(201);
      await as(app, ops.session)
        .patch(`${V}/users/${cs.body.id}`)
        .send({ name: 'x' })
        .expect(403);
      await as(app, ops.session)
        .put(`${V}/users/${pic.body.id}/roles`)
        .send({ roleCodes: ['DIR'] })
        .expect(403);

      const list = await as(app, ops.session).get(`${V}/users`).expect(200);
      const roles = list.body.data.flatMap((u: { roles: { code: string }[] }) =>
        u.roles.map((r) => r.code),
      );
      expect(new Set(roles)).toEqual(new Set(['PIC_TEKNIS']));
      await as(app, ops.session).get(`${V}/users/${cs.body.id}`).expect(404);
    });

    it('menonaktifkan pengguna mencabut sesinya dan menolak login; tidak bisa menonaktifkan diri sendiri', async () => {
      const dir = await actor('DIR');
      const body = newUser();
      const created = await as(app, dir.session)
        .post(`${V}/users`)
        .send(body)
        .expect(201);
      const sess = await login(app, body.email, body.password);
      await as(app, sess).get(`${V}/me`).expect(200);
      await as(app, dir.session)
        .patch(`${V}/users/${created.body.id}`)
        .send({ isActive: false })
        .expect(200);
      await as(app, sess).get(`${V}/me`).expect(401);
      await http(app)
        .post(`${V}/auth/login`)
        .send({ email: body.email, password: body.password })
        .expect(401);
      const self = await as(app, dir.session)
        .patch(`${V}/users/${dir.user.id}`)
        .send({ isActive: false })
        .expect(422);
      expect(self.body.code).toBe('CANNOT_DEACTIVATE_SELF');
    });

    it('mengganti peran: hanya Direktur, sesi dicabut, peran yang pernah dicabut bisa dipasang lagi; tidak bisa mencabut DIR dari diri sendiri', async () => {
      const dir = await actor('DIR');
      const ops = await actor('OPS');
      const body = newUser();
      const u = await as(app, dir.session)
        .post(`${V}/users`)
        .send(body)
        .expect(201);
      const sess = await login(app, body.email, body.password);
      for (const roles of [['LEGAL'], ['CS'], ['CS', 'LEGAL']]) {
        const res = await as(app, dir.session)
          .put(`${V}/users/${u.body.id}/roles`)
          .send({ roleCodes: roles })
          .expect(200);
        expect(
          res.body.roles.map((r: { code: string }) => r.code).sort(),
        ).toEqual([...roles].sort());
      }
      await as(app, sess).get(`${V}/me`).expect(401); // sesi lama dicabut
      await as(app, ops.session)
        .put(`${V}/users/${u.body.id}/roles`)
        .send({ roleCodes: ['DIR'] })
        .expect(403);
      const self = await as(app, dir.session)
        .put(`${V}/users/${dir.user.id}/roles`)
        .send({ roleCodes: ['CS'] })
        .expect(422);
      expect(self.body.code).toBe('CANNOT_DEMOTE_SELF');
      await as(app, dir.session)
        .put(`${V}/users/${u.body.id}/roles`)
        .send({ roleCodes: ['SUPERADMIN'] })
        .expect(400);
    });

    it('perubahan pengguna tercatat di Activity Log', async () => {
      const dir = await actor('DIR');
      const u = await as(app, dir.session)
        .post(`${V}/users`)
        .send(newUser())
        .expect(201);
      await as(app, dir.session)
        .put(`${V}/users/${u.body.id}/roles`)
        .send({ roleCodes: ['LEGAL'] })
        .expect(200);
      const logs = await as(app, dir.session)
        .get(`${V}/activity-logs?entityType=users&entityId=${u.body.id}`)
        .expect(200);
      expect(
        logs.body.data.map((l: { action: string }) => l.action).sort(),
      ).toEqual(['user.created', 'user.roles_changed']);
      expect(JSON.stringify(logs.body)).not.toMatch(
        /Rahasia12345|passwordHash/,
      );
    });
  });

  describe('Izin peran (FR-UA-03)', () => {
    it('Direktur mengubah izin tanpa ubah kode; berlaku di login berikutnya; semua perubahan tercatat; lalu dipulihkan', async () => {
      const dir = await actor('DIR');
      const roles = await as(app, dir.session).get(`${V}/roles`).expect(200);
      const fin = roles.body.find(
        (r: { code: string }) => r.code === 'FINANCE',
      );
      const original = fin.rolePermissionsByRole as {
        module: string;
        action: string;
        scope: string;
      }[];
      const fu = await createUser(app, { role: 'FINANCE' });
      try {
        const before = await login(app, fu.email, fu.password);
        await as(app, before).get(`${V}/products`).expect(403);
        await as(app, dir.session)
          .put(`${V}/roles/${fin.id}/permissions`)
          .send({
            permissions: [
              ...original,
              { module: 'products', action: 'view', scope: 'all' },
            ],
          })
          .expect(200);
        await as(app, before).get(`${V}/products`).expect(401); // sesi lama dicabut
        const after = await login(app, fu.email, fu.password);
        await as(app, after).get(`${V}/products`).expect(200);
        const logs = await as(app, dir.session)
          .get(`${V}/activity-logs?entityType=roles&entityId=${fin.id}`)
          .expect(200);
        expect(logs.body.data[0].action).toBe('role.permissions_changed');
      } finally {
        await as(app, dir.session)
          .put(`${V}/roles/${fin.id}/permissions`)
          .send({ permissions: original })
          .expect(200);
      }
      const check = await as(app, dir.session).get(`${V}/roles`).expect(200);
      const restored = check.body.find(
        (r: { code: string }) => r.code === 'FINANCE',
      ).rolePermissionsByRole;
      expect(restored).toEqual(original);
    });

    it('DITOLAK: izin tak dikenal → 400; Direktur tidak bisa mengunci diri (422); selain Direktur → 403/kosong', async () => {
      const dir = await actor('DIR');
      const ops = await actor('OPS');
      const roles = await as(app, dir.session).get(`${V}/roles`).expect(200);
      const dirRole = roles.body.find(
        (r: { code: string }) => r.code === 'DIR',
      );
      await as(app, dir.session)
        .put(`${V}/roles/${dirRole.id}/permissions`)
        .send({
          permissions: [
            { module: 'modul_ngawur', action: 'view', scope: 'all' },
          ],
        })
        .expect(400);
      const lock = await as(app, dir.session)
        .put(`${V}/roles/${dirRole.id}/permissions`)
        .send({
          permissions: [{ module: 'clients', action: 'view', scope: 'all' }],
        })
        .expect(422);
      expect(lock.body.code).toBe('DIRECTOR_LOCKOUT');
      await as(app, ops.session)
        .put(`${V}/roles/${dirRole.id}/permissions`)
        .send({ permissions: [] })
        .expect(403);
      const seen = await as(app, ops.session).get(`${V}/roles`).expect(200);
      expect(seen.body).toEqual([]); // Ops tidak melihat matriks izin
    });
  });

  describe('Kalender libur (FR-CF-01)', () => {
    const day = (s: string) => new Date(`${s}T00:00:00Z`);

    it('libur yang diinput memengaruhi hitungan Hari Kerja segera; hapus mengembalikannya; tanggal yang dihapus bisa dibuat lagi', async () => {
      const dir = await actor('DIR');
      const cal = app.get(HolidayCalendarService);
      const date = '2031-05-13'; // Selasa
      expect((await cal.calculator()).isWorkingDay(day(date))).toBe(true);
      const created = await as(app, dir.session)
        .post(`${V}/holidays`)
        .send({
          holidayDate: date,
          name: 'Cuti bersama uji',
          type: 'cuti_bersama',
        })
        .expect(201);
      expect((await cal.calculator()).isWorkingDay(day(date))).toBe(false);
      const list = await as(app, dir.session)
        .get(`${V}/holidays?year=2031`)
        .expect(200);
      expect(list.body.map((h: { id: string }) => h.id)).toContain(
        created.body.id,
      );

      await as(app, dir.session)
        .delete(`${V}/holidays/${created.body.id}`)
        .expect(200);
      expect((await cal.calculator()).isWorkingDay(day(date))).toBe(true);
      const again = await as(app, dir.session)
        .post(`${V}/holidays`)
        .send({
          holidayDate: date,
          name: 'Libur perusahaan uji',
          type: 'libur_perusahaan',
        })
        .expect(201);
      expect(again.body).toMatchObject({
        name: 'Libur perusahaan uji',
        type: 'libur_perusahaan',
      });
      await as(app, dir.session)
        .delete(`${V}/holidays/${again.body.id}`)
        .expect(200);
    });

    it('DITOLAK: tanggal ganda → 422; peran lain (termasuk Ops) tidak bisa mengubah → 403, tapi semua bisa membaca', async () => {
      const dir = await actor('DIR');
      const ops = await actor('OPS');
      const cs = await actor('CS');
      const h = await as(app, dir.session)
        .post(`${V}/holidays`)
        .send({
          holidayDate: '2031-06-17',
          name: 'Libur uji',
          type: 'libur_nasional',
        })
        .expect(201);
      const dup = await as(app, dir.session)
        .post(`${V}/holidays`)
        .send({
          holidayDate: '2031-06-17',
          name: 'Lagi',
          type: 'libur_nasional',
        })
        .expect(422);
      expect(dup.body.code).toBe('HOLIDAY_EXISTS');
      for (const who of [ops, cs]) {
        await as(app, who.session)
          .post(`${V}/holidays`)
          .send({
            holidayDate: '2031-06-18',
            name: 'x',
            type: 'libur_nasional',
          })
          .expect(403);
        await as(app, who.session)
          .delete(`${V}/holidays/${h.body.id}`)
          .expect(403);
        await as(app, who.session).get(`${V}/holidays?year=2031`).expect(200);
      }
      await as(app, dir.session)
        .post(`${V}/holidays`)
        .send({ holidayDate: '2031-13-45', name: 'x', type: 'libur_nasional' })
        .expect(400);
      await as(app, dir.session)
        .delete(`${V}/holidays/${h.body.id}`)
        .expect(200);
    });
  });

  describe('Pencarian dokumen (BRD §29)', () => {
    async function seedData() {
      const cs = await actor('CS');
      const legal = await actor('LEGAL');
      const tag = uniq('Srch').replace(/\d/g, 'q');
      const client = await f.client(cs.session, {
        legalName: `PT ${tag} Mandiri`,
      });
      const product = await f.product(cs.session, client.id, `Serum ${tag}`);
      const proj = (
        await as(app, legal.session)
          .post(`${V}/projects`)
          .send({ clientId: client.id, name: 'P' })
          .expect(201)
      ).body;
      const agNo = `PKS/${tag}/01`;
      const ag = (
        await as(app, legal.session)
          .post(`${V}/agreements`)
          .send({ projectId: proj.id, agreementNo: agNo })
          .expect(201)
      ).body;
      const idsOf = async (q: string) => {
        const res = await as(app, cs.session)
          .get(`${V}/documents?${q}`)
          .expect(200);
        return res.body.data.map((d: { id: string }) => d.id) as string[];
      };
      return { cs, legal, tag, client, product, proj, ag, agNo, idsOf };
    }

    it('menemukan dokumen lewat nama klien, nama produk, nomor perjanjian, jenis, tanggal, dan status', async () => {
      const s = await seedData();
      const dProduct = await f.document(
        s.cs.session,
        [{ entityType: 'products', entityId: s.product.id }],
        { docType: 'spesifikasi', docDate: '2026-03-10' },
      );
      const dAgreement = await f.document(
        s.legal.session,
        [{ entityType: 'agreements', entityId: s.ag.id }],
        { docType: 'perjanjian', docDate: '2026-04-10' },
      );
      const other = await f.document(s.cs.session, [], { docType: 'lain' });

      const byClient = await s.idsOf(`clientName=${s.tag}`);
      expect(byClient.sort()).toEqual([dProduct, dAgreement].sort()); // menjangkau produk & perjanjian milik klien
      expect(await s.idsOf(`productName=${s.tag}`)).toEqual([dProduct]);
      expect(
        await s.idsOf(`agreementNo=${encodeURIComponent(s.agNo)}`),
      ).toEqual([dAgreement]);
      expect(await s.idsOf(`clientName=${s.tag}&docType=perjanjian`)).toEqual([
        dAgreement,
      ]);
      expect(
        await s.idsOf(
          `clientName=${s.tag}&dateFrom=2026-04-01&dateTo=2026-04-30`,
        ),
      ).toEqual([dAgreement]);
      expect(await s.idsOf(`clientName=${s.tag}&dateTo=2026-03-31`)).toEqual([
        dProduct,
      ]);
      expect(await s.idsOf(`clientName=${s.tag}&status=aktif`)).toHaveLength(2);
      expect(await s.idsOf(`clientName=${s.tag}&status=kedaluwarsa`)).toEqual(
        [],
      );
      expect(await s.idsOf(`clientName=tidakadaklienini`)).toEqual([]);
      expect(await s.idsOf(`clientName=${s.tag}`)).not.toContain(other);
    });

    it('menemukan dokumen lewat nomor PO dan nomor Batch (termasuk dokumen QC Batch itu)', async () => {
      const s = await seedData();
      const po = await prisma.raw.purchaseOrder.create({
        data: {
          poNo: uniq('PO-SRCH-'),
          clientId: BigInt(s.client.id),
          totalValue: '1',
        },
      });
      const item = await prisma.raw.purchaseOrderItem.create({
        data: {
          poId: po.id,
          productId: BigInt(s.product.id),
          qtyOrdered: '10',
          uom: 'pcs',
        },
      });
      const rec = await prisma.raw.productionRecord.create({
        data: { poItemId: item.id },
      });
      const batchNo = uniq('BATCH-SRCH-');
      const batch = await prisma.raw.productionBatch.create({
        data: {
          batchNo,
          productionRecordId: rec.id,
          productId: BigInt(s.product.id),
          qtyPlanned: '10',
        },
      });
      const qc = await prisma.raw.qcRecord.create({
        data: { batchId: batch.id, attemptNo: 1 },
      });

      const dPo = await f.document(s.cs.session, [
        { entityType: 'purchase_orders', entityId: String(po.id) },
      ]);
      const dQc = await f.document(
        s.cs.session,
        [{ entityType: 'qc_records', entityId: String(qc.id) }],
        { docType: 'hasil_qc' },
      );
      expect(await s.idsOf(`poNo=${po.poNo}`)).toEqual([dPo]);
      expect(await s.idsOf(`batchNo=${batchNo}`)).toEqual([dQc]);
    });

    it('DITOLAK: hasil pencarian tetap mengikuti hak akses (PIC Teknis tidak melihat dokumen klien yang bukan tugasnya; legal_confidential disembunyikan)', async () => {
      const s = await seedData();
      const pic = await actor('PIC_TEKNIS');
      const secret = await f.document(
        s.legal.session,
        [{ entityType: 'agreements', entityId: s.ag.id }],
        { accessLevel: 'legal_confidential' },
      );
      const normal = await f.document(s.cs.session, [
        { entityType: 'products', entityId: s.product.id },
      ]);
      const asPic = await as(app, pic.session)
        .get(`${V}/documents?clientName=${s.tag}`)
        .expect(200);
      expect(asPic.body.data).toEqual([]);
      const asCs = await s.idsOf(`clientName=${s.tag}`);
      expect(asCs).toContain(normal);
      expect(asCs).not.toContain(secret); // CS bukan DIR/LEGAL
      const asLegal = await as(app, s.legal.session)
        .get(`${V}/documents?clientName=${s.tag}`)
        .expect(200);
      expect(asLegal.body.data.map((d: { id: string }) => d.id)).toContain(
        secret,
      );
      await as(app, s.cs.session)
        .get(`${V}/documents?status=ngawur`)
        .expect(400);
    });
  });
});
