import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import {
  as,
  createApp,
  createUser,
  login,
  loginAs,
  Session,
  uniq,
} from './support/helpers';

/** Storage palsu: "unggahan" = menambahkan key ke himpunan. */
class FakeStorage extends ObjectStorage {
  files = new Set<string>();
  presignPut(key: string, o: { contentType: string; size: number }) {
    return Promise.resolve(
      `https://storage.test/put/${key}?ct=${o.contentType}&size=${o.size}`,
    );
  }
  presignGet(key: string, o: { filename: string; expiresInSeconds: number }) {
    return Promise.resolve(
      `https://storage.test/get/${key}?fn=${encodeURIComponent(o.filename)}&exp=${o.expiresInSeconds}`,
    );
  }
  exists(key: string) {
    return Promise.resolve(this.files.has(key));
  }
}

describe('Documents (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const storage = new FakeStorage();
  const PDF = 'application/pdf';

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    prisma = app.get(PrismaService);
  });
  afterAll(() => app.close());

  /** upload-url → "unggah" → kembalikan storagePath siap dipakai. */
  async function upload(s: Session, fileName = 'kontrak.pdf', mimeType = PDF) {
    const res = await as(app, s)
      .post('/api/v1/documents/upload-url')
      .send({ fileName, mimeType, size: 1234 })
      .expect(200);
    storage.files.add(res.body.storagePath);
    return res.body.storagePath as string;
  }
  const body = (storagePath: string, extra: Record<string, unknown> = {}) => ({
    name: 'Kontrak',
    docType: 'perjanjian',
    docCategory: 'kerja_sama',
    storagePath,
    mimeType: PDF,
    ...extra,
  });

  async function entity() {
    const client = await prisma.raw.client.create({
      data: {
        clientCode: uniq('C'),
        legalName: 'PT Dok',
        entityType: 'badan_usaha',
      },
    });
    const product = await prisma.raw.product.create({
      data: { productCode: uniq('P'), clientId: client.id, name: 'Produk Dok' },
    });
    return { client, product };
  }

  describe('upload-url', () => {
    it('mengembalikan presigned PUT dengan kunci milik pengunggah', async () => {
      const { session, user } = await loginAs(app, 'CS');
      const res = await as(app, session)
        .post('/api/v1/documents/upload-url')
        .send({ fileName: 'Surat Penting (1).pdf', mimeType: PDF, size: 100 })
        .expect(200);
      expect(res.body.storagePath).toMatch(
        new RegExp(
          `^documents/pending/${user.id}/[0-9a-f-]{36}-Surat_Penting_1_.pdf$`,
        ),
      );
      expect(res.body.uploadUrl).toContain(res.body.storagePath);
      expect(res.body.headers['Content-Type']).toBe(PDF);
    });

    it.each([
      [
        'tipe berkas tidak diizinkan',
        { fileName: 'a.exe', mimeType: 'application/x-msdownload', size: 10 },
      ],
      [
        'ukuran > 25 MB',
        { fileName: 'a.pdf', mimeType: PDF, size: 25 * 1024 * 1024 + 1 },
      ],
      ['ukuran 0', { fileName: 'a.pdf', mimeType: PDF, size: 0 }],
    ])('ditolak 400: %s', async (_n, payload) => {
      const { session } = await loginAs(app, 'CS');
      const res = await as(app, session)
        .post('/api/v1/documents/upload-url')
        .send(payload)
        .expect(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('batas tepat 25 MB diterima', async () => {
      const { session } = await loginAs(app, 'CS');
      await as(app, session)
        .post('/api/v1/documents/upload-url')
        .send({ fileName: 'a.pdf', mimeType: PDF, size: 25 * 1024 * 1024 })
        .expect(200);
    });

    it('pengguna tanpa peran → 403', async () => {
      const { email, password } = await createUser(app);
      await as(app, await login(app, email, password))
        .post('/api/v1/documents/upload-url')
        .send({ fileName: 'a.pdf', mimeType: PDF, size: 1 })
        .expect(403);
    });
  });

  describe('simpan dokumen + versi + links', () => {
    it('alur lengkap: metadata, versi 1, tautan entitas, versi 2, detail', async () => {
      const { session, user } = await loginAs(app, 'LEGAL');
      const { client } = await entity();
      const path1 = await upload(session);
      const created = await as(app, session)
        .post('/api/v1/documents')
        .send(
          body(path1, {
            links: [{ entityType: 'clients', entityId: client.id.toString() }],
          }),
        )
        .expect(201);
      expect(created.body.currentVersion).toBe(1);
      expect(created.body.status).toBe('aktif');
      expect(created.body.documentVersionsByDocument[0]).toMatchObject({
        versionNo: 1,
        storagePath: path1,
        uploadedBy: user.id.toString(),
      });
      expect(created.body.documentLinksByDocument).toHaveLength(1);

      const path2 = await upload(session, 'kontrak-v2.pdf');
      const v2 = await as(app, session)
        .post(`/api/v1/documents/${created.body.id}/versions`)
        .send({ storagePath: path2, mimeType: PDF, notes: 'revisi pasal 5' })
        .expect(201);
      expect(v2.body.versionNo).toBe(2);

      const detail = await as(app, session)
        .get(`/api/v1/documents/${created.body.id}`)
        .expect(200);
      expect(detail.body.currentVersion).toBe(2);
      expect(
        detail.body.documentVersionsByDocument.map(
          (v: { versionNo: number }) => v.versionNo,
        ),
      ).toEqual([2, 1]);
      expect(detail.body.documentVersionsByDocument[0]).not.toHaveProperty(
        'storagePath',
      ); // path internal tidak bocor

      const logs = await prisma.raw.activityLog.findMany({
        where: { entityType: 'documents', entityId: BigInt(created.body.id) },
        orderBy: { id: 'asc' },
      });
      expect(logs.map((l) => l.action)).toEqual([
        'document.created',
        'document.version_added',
      ]);
      expect(logs[0].userId).toBe(user.id);
    });

    it('menaut ke entitas setelah dibuat: POST /:id/links', async () => {
      const { session } = await loginAs(app, 'LEGAL');
      const { product } = await entity();
      const doc = await as(app, session)
        .post('/api/v1/documents')
        .send(body(await upload(session)))
        .expect(201);
      await as(app, session)
        .post(`/api/v1/documents/${doc.body.id}/links`)
        .send({ entityType: 'products', entityId: product.id.toString() })
        .expect(201);
      const list = await as(app, session)
        .get(`/api/v1/documents?entityType=products&entityId=${product.id}`)
        .expect(200);
      expect(list.body.data.map((d: { id: string }) => d.id)).toEqual([
        doc.body.id,
      ]);
    });

    it('berkas belum terunggah → 422 UPLOAD_NOT_FOUND', async () => {
      const { session } = await loginAs(app, 'CS');
      const res = await as(app, session)
        .post('/api/v1/documents/upload-url')
        .send({ fileName: 'a.pdf', mimeType: PDF, size: 1 })
        .expect(200);
      const r = await as(app, session)
        .post('/api/v1/documents')
        .send(body(res.body.storagePath))
        .expect(422);
      expect(r.body).toMatchObject({
        error: 'BUSINESS_RULE_VIOLATION',
        code: 'UPLOAD_NOT_FOUND',
      });
    });

    it('storagePath milik pengguna lain / karangan sendiri → 422 INVALID_STORAGE_PATH', async () => {
      const a = await loginAs(app, 'CS');
      const b = await loginAs(app, 'CS');
      const pathA = await upload(a.session);
      const stolen = await as(app, b.session)
        .post('/api/v1/documents')
        .send(body(pathA))
        .expect(422);
      expect(stolen.body.code).toBe('INVALID_STORAGE_PATH');
      const forged = await as(app, b.session)
        .post('/api/v1/documents')
        .send(body('documents/pending/1/../../secret.pdf'))
        .expect(422);
      expect(forged.body.code).toBe('INVALID_STORAGE_PATH');
    });

    it('storagePath yang sudah dipakai dokumen lain tidak bisa dipakai ulang → 422 STORAGE_PATH_USED', async () => {
      const { session } = await loginAs(app, 'CS');
      const path = await upload(session);
      await as(app, session)
        .post('/api/v1/documents')
        .send(body(path))
        .expect(201);
      const again = await as(app, session)
        .post('/api/v1/documents')
        .send(body(path))
        .expect(422);
      expect(again.body.code).toBe('STORAGE_PATH_USED');
    });

    it('entityType tidak dikenal / entityId bukan angka → 400', async () => {
      const { session } = await loginAs(app, 'CS');
      const path = await upload(session);
      await as(app, session)
        .post('/api/v1/documents')
        .send(body(path, { links: [{ entityType: 'ngawur', entityId: '1' }] }))
        .expect(400);
      await as(app, session)
        .post('/api/v1/documents')
        .send(
          body(path, { links: [{ entityType: 'clients', entityId: 'abc' }] }),
        )
        .expect(400);
    });
  });

  describe('level akses & scope', () => {
    it('legal_confidential hanya terlihat oleh DIR dan LEGAL; yang lain mendapat 404 (bukan 403)', async () => {
      const legal = await loginAs(app, 'LEGAL');
      const doc = await as(app, legal.session)
        .post('/api/v1/documents')
        .send(
          body(await upload(legal.session), {
            name: uniq('Rahasia'),
            accessLevel: 'legal_confidential',
          }),
        )
        .expect(201);

      const cs = await loginAs(app, 'CS');
      await as(app, cs.session)
        .get(`/api/v1/documents/${doc.body.id}`)
        .expect(404);
      await as(app, cs.session)
        .get(`/api/v1/documents/${doc.body.id}/versions/1/download`)
        .expect(404);
      const csList = await as(app, cs.session)
        .get(`/api/v1/documents?q=${doc.body.name}`)
        .expect(200);
      expect(csList.body.data).toHaveLength(0);

      const dir = await loginAs(app, 'DIR'); // DIR hanya L (lihat) pada Dokumen, tapi boleh melihat yang rahasia
      await as(app, dir.session)
        .get(`/api/v1/documents/${doc.body.id}`)
        .expect(200);
      await as(app, dir.session)
        .post('/api/v1/documents/upload-url')
        .send({ fileName: 'a.pdf', mimeType: PDF, size: 1 })
        .expect(403);
      const dirList = await as(app, dir.session)
        .get(`/api/v1/documents?q=${doc.body.name}`)
        .expect(200);
      expect(dirList.body.data).toHaveLength(1);

      // riwayat dokumen mengikuti aturan visibilitas yang sama
      await as(app, cs.session)
        .get(`/api/v1/activity-logs/entity/documents/${doc.body.id}`)
        .expect(404);
      const hist = await as(app, dir.session)
        .get(`/api/v1/activity-logs/entity/documents/${doc.body.id}`)
        .expect(200);
      expect(hist.body.data.length).toBeGreaterThan(0);
    });

    it('PIC Teknis (scope assigned): hanya dokumen buatannya sendiri atau tertaut ke entitas tugasnya', async () => {
      const cs = await loginAs(app, 'CS');
      const { product } = await entity();
      const linked = await as(app, cs.session)
        .post('/api/v1/documents')
        .send(
          body(await upload(cs.session), {
            name: uniq('Tertaut'),
            links: [
              { entityType: 'products', entityId: product.id.toString() },
            ],
          }),
        )
        .expect(201);
      const other = await as(app, cs.session)
        .post('/api/v1/documents')
        .send(body(await upload(cs.session), { name: uniq('LainLain') }))
        .expect(201);

      const pic = await loginAs(app, 'PIC_TEKNIS');
      await as(app, pic.session)
        .get(`/api/v1/documents/${linked.body.id}`)
        .expect(404); // belum ditugaskan
      await prisma.raw.task.create({
        data: {
          entityType: 'products',
          entityId: product.id,
          title: 'Cek dokumen',
          picUserId: pic.user.id,
        },
      });
      await as(app, pic.session)
        .get(`/api/v1/documents/${linked.body.id}`)
        .expect(200);
      await as(app, pic.session)
        .get(`/api/v1/documents/${other.body.id}`)
        .expect(404);

      const mine = await as(app, pic.session)
        .post('/api/v1/documents')
        .send(body(await upload(pic.session), { name: uniq('Milikku') }))
        .expect(201);
      await as(app, pic.session)
        .get(`/api/v1/documents/${mine.body.id}`)
        .expect(200);
      const list = await as(app, pic.session)
        .get('/api/v1/documents?pageSize=100')
        .expect(200);
      const ids = list.body.data.map((d: { id: string }) => d.id);
      expect(ids).toEqual(
        expect.arrayContaining([linked.body.id, mine.body.id]),
      );
      expect(ids).not.toContain(other.body.id);
    });

    it('PIC Teknis tidak bisa menambah versi pada dokumen yang tak terlihat', async () => {
      const cs = await loginAs(app, 'CS');
      const doc = await as(app, cs.session)
        .post('/api/v1/documents')
        .send(body(await upload(cs.session)))
        .expect(201);
      const pic = await loginAs(app, 'PIC_TEKNIS');
      await as(app, pic.session)
        .post(`/api/v1/documents/${doc.body.id}/versions`)
        .send({ storagePath: await upload(pic.session), mimeType: PDF })
        .expect(404);
    });
  });

  describe('unduh', () => {
    it('302 ke presigned GET ≤ 15 menit dengan nama berkas asli; unduhan tercatat', async () => {
      const { session, user } = await loginAs(app, 'FINANCE');
      const doc = await as(app, session)
        .post('/api/v1/documents')
        .send(body(await upload(session, 'bukti bayar.pdf')))
        .expect(201);
      const res = await as(app, session)
        .get(`/api/v1/documents/${doc.body.id}/versions/1/download`)
        .redirects(0)
        .expect(302);
      expect(res.headers.location).toContain(
        'https://storage.test/get/documents/pending/',
      );
      expect(res.headers.location).toContain('fn=bukti_bayar.pdf');
      expect(
        Number(/exp=(\d+)/.exec(res.headers.location)![1]),
      ).toBeLessThanOrEqual(900);
      const log = await prisma.raw.activityLog.findFirstOrThrow({
        where: {
          entityType: 'documents',
          entityId: BigInt(doc.body.id),
          action: 'document.downloaded',
        },
      });
      expect(log.userId).toBe(user.id);
    });

    it('versi tidak ada → 404; id bukan angka → 404', async () => {
      const { session } = await loginAs(app, 'CS');
      const doc = await as(app, session)
        .post('/api/v1/documents')
        .send(body(await upload(session)))
        .expect(201);
      await as(app, session)
        .get(`/api/v1/documents/${doc.body.id}/versions/9/download`)
        .redirects(0)
        .expect(404);
      await as(app, session).get('/api/v1/documents/abc').expect(404);
    });
  });

  it('daftar berpaginasi: meta {page,pageSize,total}', async () => {
    const { session } = await loginAs(app, 'LEGAL');
    for (let i = 0; i < 3; i++)
      await as(app, session)
        .post('/api/v1/documents')
        .send(
          body(await upload(session), {
            name: `Paged ${i}`,
            docType: 'paged-test',
          }),
        )
        .expect(201);
    const res = await as(app, session)
      .get('/api/v1/documents?q=paged-test&page=2&pageSize=2')
      .expect(200);
    expect(res.body.meta).toMatchObject({ page: 2, pageSize: 2 });
    expect(res.body.meta.total).toBeGreaterThanOrEqual(3);
    expect(res.body.data).toHaveLength(Math.min(2, res.body.meta.total - 2));
    await as(app, session).get('/api/v1/documents?pageSize=1000').expect(400);
  });
});
