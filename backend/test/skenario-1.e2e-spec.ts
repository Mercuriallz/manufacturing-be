import { INestApplication } from '@nestjs/common';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

/**
 * Skenario Uji 1 (PRD §UAT): "Satu klien, banyak produk". CS mengelola tiga produk milik satu klien dengan status berbeda;
 * status, riwayat iterasi sampel, tugas, dan dokumen masing-masing tidak boleh tercampur.
 * Negatif: nomor BPOM tidak boleh diisi di level klien.
 */
describe('Skenario Uji 1: satu klien, tiga produk (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
  });
  afterAll(() => app.close());

  it('tiga produk berstatus berbeda tetap terpisah di status, iterasi, tugas, dokumen, dan filter', async () => {
    const { session: cs } = await loginAs(app, 'CS');
    const client = await f.client(cs, { legalName: 'PT Skenario Satu' });
    const [a, b, c] = [
      await f.product(cs, client.id, 'Produk A (disetujui)'),
      await f.product(cs, client.id, 'Produk B (revisi)'),
      await f.product(cs, client.id, 'Produk C (pengembangan)'),
    ];
    const run = async (id: string, actions: string[]) => {
      for (const act of actions)
        await f.transition(cs, 'products', id, act).expect(200);
    };
    const respond = (id: string, body: object) =>
      as(app, cs)
        .post(`${V}/products/${id}/samples/response`)
        .send(body)
        .expect(201);
    const sent = ['start_development', 'mark_ready', 'send_to_client'];

    // A: dikirim → disetujui dengan BA miliknya sendiri
    await run(a.id, sent);
    const baA = await f.document(
      cs,
      [{ entityType: 'products', entityId: a.id }],
      { docType: 'ba_persetujuan_sampel' },
    );
    await respond(a.id, {
      result: 'disetujui',
      clientResponseDate: '2026-12-01',
      approvalDocId: baA,
    });
    await run(a.id, ['approve']);

    // B: dikirim → revisi (iterasi 2 terbuka + task revisi)
    await run(b.id, sent);
    await respond(b.id, {
      result: 'revisi',
      clientResponseDate: '2026-12-02',
      revisionNotes: 'Aroma terlalu kuat',
    });
    await run(b.id, ['request_revision']);

    // C: baru pengembangan
    await run(c.id, ['start_development']);

    // status per produk
    const status = async (id: string) =>
      (await as(app, cs).get(`${V}/products/${id}`).expect(200)).body
        .sampleStatus;
    expect(await Promise.all([a.id, b.id, c.id].map(status))).toEqual([
      'disetujui',
      'revisi',
      'pengembangan',
    ]);

    // BA milik A tidak bisa dipakai untuk menyetujui B/C (dokumen harus tertaut ke produknya sendiri)
    await run(b.id, ['restart_development', 'mark_ready', 'send_to_client']);
    const stolen = await as(app, cs)
      .post(`${V}/products/${b.id}/samples/response`)
      .send({
        result: 'disetujui',
        clientResponseDate: '2026-12-03',
        approvalDocId: baA,
      })
      .expect(422);
    expect(stolen.body.code).toBe('APPROVAL_DOC_REQUIRED');

    // iterasi per produk tidak tercampur
    const its = async (id: string) =>
      (
        await as(app, cs).get(`${V}/products/${id}/samples`).expect(200)
      ).body.map((i: { iterationNo: number; result: string }) => [
        i.iterationNo,
        i.result,
      ]);
    expect(await its(a.id)).toEqual([[1, 'disetujui']]);
    expect(await its(b.id)).toEqual([
      [1, 'revisi'],
      [2, 'menunggu'],
    ]);
    expect(await its(c.id)).toEqual([]);

    // tugas per produk: hanya B yang punya task revisi
    const tasks = async (id: string) =>
      (
        await as(app, cs)
          .get(`${V}/tasks?entityType=products&entityId=${id}`)
          .expect(200)
      ).body.data;
    expect(await tasks(a.id)).toHaveLength(0);
    expect(await tasks(b.id)).toHaveLength(1);
    expect(await tasks(c.id)).toHaveLength(0);

    // dokumen: BA hanya muncul untuk produk A
    const docs = async (name: string) =>
      (
        await as(app, cs)
          .get(`${V}/documents?productName=${encodeURIComponent(name)}`)
          .expect(200)
      ).body.data.map((d: { id: string }) => d.id);
    expect(await docs('Produk A')).toEqual([baA]);
    expect(await docs('Produk B')).toEqual([]);

    // filter daftar per status
    for (const [st, id] of [
      ['disetujui', a.id],
      ['menunggu', b.id],
      ['pengembangan', c.id],
    ] as const) {
      const list = await as(app, cs)
        .get(`${V}/products?clientId=${client.id}&sampleStatus=${st}`)
        .expect(200);
      expect(list.body.data.map((p: { id: string }) => p.id)).toEqual([id]);
    }
    expect(
      (await as(app, cs).get(`${V}/products?clientId=${client.id}`).expect(200))
        .body.meta.total,
    ).toBe(3);
  });

  it('DITOLAK: nomor/status BPOM tidak bisa diisi di level klien (kolomnya tidak ada dan input diabaikan)', async () => {
    const { session: cs } = await loginAs(app, 'CS');
    const res = await as(app, cs)
      .post(`${V}/clients`)
      .send({
        legalName: 'PT Tanpa BPOM',
        entityType: 'badan_usaha',
        bpomNumber: 'NA1234567890',
        bpomStatus: 'terbit',
      })
      .expect(201);
    expect(res.body).not.toHaveProperty('bpomNumber');
    expect(res.body).not.toHaveProperty('bpomStatus');
    const got = await as(app, cs)
      .get(`${V}/clients/${res.body.id}`)
      .expect(200);
    expect(JSON.stringify(got.body)).not.toMatch(/NA1234567890/);
  });
});
