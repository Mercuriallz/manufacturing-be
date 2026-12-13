import { INestApplication } from '@nestjs/common';
import { z } from 'zod';
import * as R from '../src/contracts/responses';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs, uniq } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
function conforms(schema: z.ZodType, body: unknown) {
  expect(JSON.parse(JSON.stringify(schema.parse(body)))).toEqual(body);
}
const codes = (b: { reasons?: { code: string }[] }) =>
  (b.reasons ?? []).map((r) => r.code);

/** Katalog kemasan: Ops mengunggah gambar di master kemasan, CS memilih untuk produk (notes meeting 12 Des 2026, poin 6). */
describe('Pilihan kemasan produk (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let cs: Sess, ops: Sess, legal: Sess, fin: Sess;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    cs = (await loginAs(app, 'CS')).session;
    ops = (await loginAs(app, 'OPS')).session;
    legal = (await loginAs(app, 'LEGAL')).session;
    fin = (await loginAs(app, 'FINANCE')).session;
  });
  afterAll(() => app.close());

  const mkItem = async (extra: Record<string, unknown> = {}) =>
    (
      await as(app, ops)
        .post(`${V}/packaging-items`)
        .send({ code: uniq('KMS'), name: 'Pot Cream 50 g', ...extra })
        .expect(201)
    ).body as { id: string };

  it('Ops unggah gambar; CS melihat pilihan + gambar dan memilihnya saat membuat produk', async () => {
    const client = await f.client(cs);
    const item = await mkItem({ packagingType: 'pot', size: '50 g' });
    const other = await mkItem({ name: 'Tanpa gambar' });
    const doc = await f.imageDocument(ops);
    const upd = await as(app, ops)
      .patch(`${V}/packaging-items/${item.id}`)
      .send({ imageDocId: doc })
      .expect(200);
    conforms(R.packagingItem, upd.body);
    expect(upd.body.imageDocId).toBe(doc);

    const opts = (
      await as(app, cs)
        .get(`${V}/products/packaging-options?clientId=${client.id}`)
        .expect(200)
    ).body as { id: string; hasImage: boolean }[];
    for (const o of opts) conforms(R.packagingOption, o);
    expect(opts.find((o) => o.id === item.id)?.hasImage).toBe(true);
    expect(opts.find((o) => o.id === other.id)?.hasImage).toBe(false);

    const img = await as(app, cs)
      .get(`${V}/products/packaging-options/${item.id}/image`)
      .expect(200);
    conforms(R.packagingImageUrl, img.body);
    expect(img.body.url).toContain('https://storage.test/get/');
    // pratinjau untuk Ops di master kemasan; CS tidak punya akses Persediaan
    const opsImg = await as(app, ops)
      .get(`${V}/packaging-items/${item.id}/image`)
      .expect(200);
    expect(opsImg.body.url).toContain('https://storage.test/get/');
    await as(app, ops)
      .get(`${V}/packaging-items/${other.id}/image`)
      .expect(404);
    await as(app, cs).get(`${V}/packaging-items/${item.id}/image`).expect(403);
    // kemasan tanpa gambar: 404, bukan URL kosong
    await as(app, cs)
      .get(`${V}/products/packaging-options/${other.id}/image`)
      .expect(404);

    // dipilih saat membuat produk, lalu dilepas dengan null
    const p = (
      await as(app, cs)
        .post(`${V}/products`)
        .send({ clientId: client.id, name: 'Krim', packagingItemId: item.id })
        .expect(201)
    ).body as { id: string; packagingItemId: string };
    conforms(R.product, p);
    expect(p.packagingItemId).toBe(item.id);
    const cleared = await as(app, cs)
      .patch(`${V}/products/${p.id}`)
      .send({ packagingItemId: null })
      .expect(200);
    expect(cleared.body.packagingItemId).toBeNull();
  });

  it('negatif: gambar harus berkas gambar dan dokumen yang ada', async () => {
    const item = await mkItem();
    const pdf = await f.document(ops, []);
    const notImage = await as(app, ops)
      .patch(`${V}/packaging-items/${item.id}`)
      .send({ imageDocId: pdf })
      .expect(422);
    expect(codes(notImage.body)).toEqual(['IMAGE_DOC_NOT_IMAGE']);
    const missing = await as(app, ops)
      .patch(`${V}/packaging-items/${item.id}`)
      .send({ imageDocId: '999999999' })
      .expect(422);
    expect(codes(missing.body)).toEqual(['IMAGE_DOC_NOT_FOUND']);
  });

  it('negatif: kemasan khusus klien lain tidak bisa dipilih dan tidak muncul di pilihan', async () => {
    const a = await f.client(cs);
    const b = await f.client(cs);
    const pa = await f.product(cs, a.id);
    const pb = await f.product(cs, b.id);
    const special = await mkItem({
      isClientSpecific: true,
      clientId: a.id,
      productId: pa.id,
    });
    await as(app, cs)
      .patch(`${V}/products/${pb.id}`)
      .send({ packagingItemId: special.id })
      .expect(422)
      .expect((r) => expect(codes(r.body)).toEqual(['PACKAGING_OTHER_CLIENT']));
    await as(app, cs)
      .patch(`${V}/products/${pb.id}`)
      .send({ packagingItemId: '999999999' })
      .expect(422)
      .expect((r) => expect(codes(r.body)).toEqual(['PACKAGING_NOT_FOUND']));
    await as(app, cs)
      .patch(`${V}/products/${pa.id}`)
      .send({ packagingItemId: special.id })
      .expect(200);

    const optsB = (
      await as(app, cs)
        .get(`${V}/products/packaging-options?clientId=${b.id}`)
        .expect(200)
    ).body as { id: string }[];
    expect(optsB.some((o) => o.id === special.id)).toBe(false);
    const optsA = (
      await as(app, cs)
        .get(`${V}/products/packaging-options?clientId=${a.id}`)
        .expect(200)
    ).body as { id: string }[];
    expect(optsA.some((o) => o.id === special.id)).toBe(true);
    // gambar kemasan khusus tidak bocor ke klien lain
    await as(app, ops)
      .patch(`${V}/packaging-items/${special.id}`)
      .send({ imageDocId: await f.imageDocument(ops) })
      .expect(200);
    await as(app, cs)
      .get(
        `${V}/products/packaging-options/${special.id}/image?clientId=${b.id}`,
      )
      .expect(404);
    await as(app, cs)
      .get(
        `${V}/products/packaging-options/${special.id}/image?clientId=${a.id}`,
      )
      .expect(200);
  });

  it('hak akses: CS tidak bisa mengunggah gambar kemasan; peran tanpa izin Produk ditolak', async () => {
    const item = await mkItem();
    const doc = await f.imageDocument(ops);
    await as(app, cs)
      .patch(`${V}/packaging-items/${item.id}`)
      .send({ imageDocId: doc })
      .expect(403);
    await as(app, fin).get(`${V}/products/packaging-options`).expect(403);
    await as(app, fin)
      .get(`${V}/products/packaging-options/${item.id}/image`)
      .expect(403);
    // Legal merujuk produk: boleh membaca pilihan, tapi tidak mengubah master kemasan
    await as(app, legal).get(`${V}/products/packaging-options`).expect(200);
    await as(app, legal)
      .patch(`${V}/packaging-items/${item.id}`)
      .send({ imageDocId: doc })
      .expect(403);
  });

  it('hapus kemasan: bebas dipakai → terhapus; dipakai produk/lot → ditolak; CS tidak boleh', async () => {
    const client = await f.client(cs);
    const free = await mkItem();
    const used = await mkItem();
    const product = await f.product(cs, client.id);
    await as(app, cs)
      .patch(`${V}/products/${product.id}`)
      .send({ packagingItemId: used.id })
      .expect(200);

    await as(app, cs).delete(`${V}/packaging-items/${free.id}`).expect(403);
    const blocked = await as(app, ops)
      .delete(`${V}/packaging-items/${used.id}`)
      .expect(422);
    expect(codes(blocked.body)).toEqual(['PACKAGING_IN_USE']);
    expect(JSON.stringify(blocked.body)).toContain('1 produk');

    await as(app, ops).delete(`${V}/packaging-items/${free.id}`).expect(204);
    await as(app, ops).get(`${V}/packaging-items/${free.id}`).expect(404);
    await as(app, ops).delete(`${V}/packaging-items/${free.id}`).expect(404);
    const opts = (
      await as(app, cs).get(`${V}/products/packaging-options`).expect(200)
    ).body as { id: string }[];
    expect(opts.some((o) => o.id === free.id)).toBe(false);

    // setelah produk melepas kemasan, kemasan boleh dihapus
    await as(app, cs)
      .patch(`${V}/products/${product.id}`)
      .send({ packagingItemId: null })
      .expect(200);
    await as(app, ops).delete(`${V}/packaging-items/${used.id}`).expect(204);
  });
});
