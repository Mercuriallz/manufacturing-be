import { INestApplication } from '@nestjs/common';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { V, PDF } from './support/flow';
import { as, createApp, http, loginAs } from './support/helpers';

/** Penyimpanan berkas lokal: unggah sungguhan lewat URL bertanda tangan, tercatat sebagai dokumen, lalu diunduh. */
describe('Penyimpanan berkas lokal (e2e)', () => {
  let app: INestApplication;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maklon-e2e-'));
  const body = Buffer.from('%PDF-1.4 isi berkas uji');

  beforeAll(async () => {
    process.env.STORAGE_LOCAL_DIR = dir;
    app = await createApp();
  });
  afterAll(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function requestUrl(
    cs: Awaited<ReturnType<typeof loginAs>>['session'],
    size = body.length,
  ) {
    return (
      await as(app, cs)
        .post(`${V}/documents/upload-url`)
        .send({ fileName: 'kontrak.pdf', mimeType: PDF, size })
        .expect(200)
    ).body as { uploadUrl: string; storagePath: string };
  }

  it('unggah → catat dokumen → unduh mengembalikan isi yang sama', async () => {
    const { session: cs } = await loginAs(app, 'CS');
    const up = await requestUrl(cs);
    expect(up.uploadUrl.startsWith('/api/v1/files/local/')).toBe(true);

    // belum diunggah: dokumen tidak boleh dicatat
    const missing = await as(app, cs).post(`${V}/documents`).send({
      name: 'Kontrak',
      docType: 'lampiran',
      docCategory: 'kerja_sama',
      storagePath: up.storagePath,
      mimeType: PDF,
      links: [],
    });
    expect(missing.status).toBe(422);

    // URL bertanda tangan tidak butuh cookie sesi
    await http(app)
      .put(up.uploadUrl)
      .set('Content-Type', PDF)
      .send(body)
      .expect(200);
    expect(fs.existsSync(path.join(dir, up.storagePath))).toBe(true);

    const client = (
      await as(app, cs)
        .post(`${V}/clients`)
        .send({
          legalName: `PT Simpan ${Date.now()}`,
          entityType: 'badan_usaha',
        })
        .expect(201)
    ).body as { id: string };
    const doc = (
      await as(app, cs)
        .post(`${V}/documents`)
        .send({
          name: 'Kontrak',
          docType: 'lampiran',
          docCategory: 'kerja_sama',
          storagePath: up.storagePath,
          mimeType: PDF,
          links: [{ entityType: 'clients', entityId: client.id }],
        })
        .expect(201)
    ).body as { id: string };

    const dl = await as(app, cs)
      .get(`${V}/documents/${doc.id}/versions/1/download`)
      .expect(302);
    const url = dl.headers.location;
    const file = await http(app).get(url).expect(200);
    expect(file.headers['content-disposition']).toContain('kontrak.pdf');
    expect(Buffer.from(file.body as Buffer).toString()).toBe(body.toString());
  });

  it('NEGATIF: tipe atau ukuran berbeda dari permintaan ditolak; token palsu dan unduh tanpa token ditolak', async () => {
    const { session: cs } = await loginAs(app, 'CS');
    const up = await requestUrl(cs);
    await http(app)
      .put(up.uploadUrl)
      .set('Content-Type', 'image/png')
      .send(body)
      .expect(400);
    await http(app)
      .put(up.uploadUrl)
      .set('Content-Type', PDF)
      .send(Buffer.from('lebih panjang dari yang dijanjikan di permintaan'))
      .expect(400);
    expect(fs.existsSync(path.join(dir, up.storagePath))).toBe(false);
    expect(fs.existsSync(path.join(dir, `${up.storagePath}.part`))).toBe(false);

    await http(app)
      .put('/api/v1/files/local/palsu.token')
      .set('Content-Type', PDF)
      .send(body)
      .expect(403);
    await http(app).get('/api/v1/files/local/palsu.token').expect(403);
    // token unggah tidak bisa dipakai mengunduh
    await http(app).get(up.uploadUrl).expect(403);
  });
});
