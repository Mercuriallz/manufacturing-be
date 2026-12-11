import { INestApplication } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import * as R from '../src/contracts/responses';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { SettingsService } from '../src/common/settings/settings.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, PDF, V } from './support/flow';
import { as, createApp, http, loginAs, uniq } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
function conforms(schema: z.ZodType, body: unknown) {
  expect(JSON.parse(JSON.stringify(schema.parse(body)))).toEqual(body);
}
const codes = (b: { reasons?: { code: string }[] }) =>
  (b.reasons ?? []).map((r) => r.code).sort();
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Tanda tangan elektronik internal + verifikasi QR publik. */
describe('Tanda tangan elektronik (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let prisma: PrismaService;
  let dir: Sess, legal: Sess, ops: Sess, cs: Sess, fin: Sess;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    prisma = app.get(PrismaService);
    dir = (await loginAs(app, 'DIR')).session;
    legal = (await loginAs(app, 'LEGAL')).session;
    ops = (await loginAs(app, 'OPS')).session;
    cs = (await loginAs(app, 'CS')).session;
    fin = (await loginAs(app, 'FINANCE')).session;
  });
  afterAll(() => app.close());

  async function pdfBytes(pages = 1) {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < pages; i++) pdf.addPage([595, 842]);
    return Buffer.from(await pdf.save());
  }

  /** Dokumen berisi berkas sungguhan di storage palsu. */
  async function makeDoc(
    s: Sess,
    opts: { mime?: string; body?: Buffer; extra?: object } = {},
  ) {
    const up = await as(app, s)
      .post(`${V}/documents/upload-url`)
      .send({ fileName: 'naskah.pdf', mimeType: opts.mime ?? PDF, size: 100 })
      .expect(200);
    storage.files.add(up.body.storagePath);
    storage.blobs.set(up.body.storagePath, opts.body ?? (await pdfBytes()));
    const res = await as(app, s)
      .post(`${V}/documents`)
      .send({
        name: uniq('Naskah'),
        docType: 'perjanjian',
        docCategory: 'kerja_sama',
        storagePath: up.body.storagePath,
        mimeType: opts.mime ?? PDF,
        links: [],
        ...opts.extra,
      })
      .expect(201);
    return res.body as { id: string; name: string };
  }
  const sign = (s: Sess, id: string, body: object = {}) =>
    as(app, s).post(`${V}/documents/${id}/signatures`).send(body);
  const versions = async (id: string) =>
    (
      await prisma.raw.documentVersion.findMany({
        where: { documentId: BigInt(id) },
        orderBy: { versionNo: 'asc' },
      })
    ).map((v) => ({ no: v.versionNo, path: v.storagePath }));

  it('alur: simpan gambar, tanda tangani, versi baru dicap, versi asli utuh, daftar tanda tangan', async () => {
    const original = await pdfBytes(2);
    const doc = await makeDoc(cs, { body: original });
    expect(
      (await as(app, dir).get(`${V}/signatures/me`).expect(200)).body.canSign,
    ).toBe(true);
    const saved = await as(app, dir)
      .put(`${V}/signatures/me`)
      .send({ imagePng: PNG })
      .expect(200);
    conforms(R.mySignature, saved.body);

    const s1 = await sign(dir, doc.id, { reason: 'Disetujui' }).expect(201);
    conforms(R.documentSignature, s1.body);
    expect(s1.body.sourceVersionNo).toBe(1);
    expect(s1.body.signedVersionNo).toBe(2);
    expect(s1.body.signerRole).toBe('DIR');
    expect(s1.body.verifyUrl).toMatch(/\/verifikasi\/.+/);

    const v = await versions(doc.id);
    expect(v.map((x) => x.no)).toEqual([1, 2]);
    // versi 1 tidak berubah; versi 2 PDF sah dengan satu lembar tambahan
    expect(storage.blobs.get(v[0].path)!.equals(original)).toBe(true);
    const stamped = await PDFDocument.load(storage.blobs.get(v[1].path)!);
    expect(stamped.getPageCount()).toBe(3);
    expect(stamped.getKeywords()).toContain('ttd-sheet=1');

    // penanda tangan kedua melanjutkan lembar yang sama pada versi terbaru
    await as(app, legal)
      .put(`${V}/signatures/me`)
      .send({ imagePng: PNG })
      .expect(200);
    const s2 = await sign(legal, doc.id).expect(201);
    expect(s2.body.signedVersionNo).toBe(3);
    const v3 = (await versions(doc.id))[2];
    const stamped2 = await PDFDocument.load(storage.blobs.get(v3.path)!);
    expect(stamped2.getPageCount()).toBe(3);
    expect(stamped2.getKeywords()).toContain('ttd-sheet=2');

    const list = await as(app, dir)
      .get(`${V}/documents/${doc.id}/signatures`)
      .expect(200);
    expect(list.body.map((x: { signerRole: string }) => x.signerRole)).toEqual([
      'DIR',
      'LEGAL',
    ]);
    expect(
      (await as(app, dir).get(`${V}/documents/${doc.id}`).expect(200)).body
        .currentVersion,
    ).toBe(3);
    // riwayat mencatat penandatanganan
    const hist = await as(app, dir)
      .get(`${V}/activity-logs/entity/documents/${doc.id}`)
      .expect(200);
    expect(hist.body.data.map((h: { action: string }) => h.action)).toContain(
      'document.signed',
    );
  });

  it('NEGATIF: peran tak diizinkan, tanpa gambar, bukan PDF, tanda tangan ganda, identitas dari input, PNG palsu', async () => {
    const doc = await makeDoc(cs);
    // CS dan Finance tidak termasuk peran penanda tangan (konfigurasi)
    for (const s of [cs, fin]) {
      expect(
        (await as(app, s).get(`${V}/signatures/me`).expect(200)).body.canSign,
      ).toBe(false);
      await sign(s, doc.id, { imagePng: PNG }).expect(403);
      await as(app, s)
        .put(`${V}/signatures/me`)
        .send({ imagePng: PNG })
        .expect(403);
    }
    // Ops belum punya gambar tersimpan dan tidak mengirim
    const noImage = await sign(ops, doc.id);
    expect(noImage.status).toBe(422);
    expect(codes(noImage.body)).toEqual(['SIGNATURE_IMAGE_REQUIRED']);
    // bukan PDF
    const docx = await makeDoc(cs, {
      mime: 'application/msword',
      body: Buffer.from('x'),
    });
    expect(codes((await sign(dir, docx.id, { imagePng: PNG })).body)).toEqual([
      'SIGN_ONLY_PDF',
    ]);
    // PNG palsu (data URL benar, isi bukan PNG)
    const fake = `data:image/png;base64,${Buffer.from('bukan png sama sekali').toString('base64')}`;
    expect(codes((await sign(dir, doc.id, { imagePng: fake })).body)).toEqual([
      'INVALID_SIGNATURE_IMAGE',
    ]);
    // identitas penanda tangan tidak bisa dikirim klien
    await sign(dir, doc.id, { imagePng: PNG, signerName: 'Orang Lain' }).expect(
      400,
    );
    // tanda tangan ganda pada versi terbaru
    await sign(dir, doc.id, { imagePng: PNG }).expect(201);
    expect(codes((await sign(dir, doc.id, { imagePng: PNG })).body)).toEqual([
      'ALREADY_SIGNED',
    ]);
  });

  it('NEGATIF: dokumen rahasia Legal tidak terlihat Ops (404), dan daftar tanda tangannya pun 404', async () => {
    const doc = await makeDoc(legal, {
      extra: { accessLevel: 'legal_confidential' },
    });
    await sign(ops, doc.id, { imagePng: PNG }).expect(404);
    await as(app, ops).get(`${V}/documents/${doc.id}/signatures`).expect(404);
    await sign(legal, doc.id, { imagePng: PNG }).expect(201);
  });

  it('verifikasi publik lewat QR: tanpa sesi, data minimum, deteksi berkas yang diubah', async () => {
    const doc = await makeDoc(cs);
    const s1 = (await sign(dir, doc.id, { imagePng: PNG }).expect(201)).body;
    const s2 = (await sign(legal, doc.id, { imagePng: PNG }).expect(201)).body;

    const ok = await http(app)
      .get(`${V}/verify/signatures/${s1.verifyToken}`)
      .expect(200);
    conforms(R.signatureVerification, ok.body);
    expect(ok.body).toMatchObject({
      valid: true,
      integrity: 'sesuai',
      documentName: doc.name,
      signerRole: 'Direktur',
      versionNo: 2,
      isLatestVersion: false,
    });
    expect(JSON.stringify(ok.body)).not.toContain('storage');
    const latest = await http(app)
      .get(`${V}/verify/signatures/${s2.verifyToken}`)
      .expect(200);
    expect(latest.body.isLatestVersion).toBe(true);

    await http(app).get(`${V}/verify/signatures/tidak-ada-token`).expect(404);

    // berkas versi tertanda diganti → tidak lagi valid
    const v2 = (await versions(doc.id))[1];
    storage.blobs.set(
      v2.path,
      Buffer.concat([storage.blobs.get(v2.path)!, Buffer.from('\n%diubah')]),
    );
    const bad = await http(app)
      .get(`${V}/verify/signatures/${s1.verifyToken}`)
      .expect(200);
    expect(bad.body).toMatchObject({ valid: false, integrity: 'berubah' });
    // tanda tangan kedua (versi lain) tetap sah
    expect(
      (
        await http(app)
          .get(`${V}/verify/signatures/${s2.verifyToken}`)
          .expect(200)
      ).body.valid,
    ).toBe(true);
  });

  it('daftar peran penanda tangan adalah konfigurasi (system_settings), bukan konstanta', async () => {
    const doc = await makeDoc(cs);
    const settings = app.get(SettingsService);
    const prev = await prisma.raw.systemSetting.findUnique({
      where: { key: 'signature.allowed_roles' },
    });
    await prisma.raw.systemSetting.update({
      where: { key: 'signature.allowed_roles' },
      data: { value: ['DIR'] },
    });
    settings.invalidate();
    try {
      await sign(legal, doc.id, { imagePng: PNG }).expect(403);
      await sign(dir, doc.id, { imagePng: PNG }).expect(201);
    } finally {
      await prisma.raw.systemSetting.update({
        where: { key: 'signature.allowed_roles' },
        data: { value: (prev?.value ?? ['DIR', 'LEGAL', 'OPS']) as never },
      });
      settings.invalidate();
    }
  });
});
