import { INestApplication } from '@nestjs/common';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, http, loginAs, uniq } from './support/helpers';

/** Peran ber-scope `assigned` mengerjakan record yang ditugaskan; tidak boleh membuat data induk baru. */
describe('Pembuatan data induk oleh peran scope assigned (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
  });
  afterAll(() => app.close());

  it('PIC Teknis ditolak membuat klien, produk, proyek, dan perjanjian — walau klien terlihat olehnya', async () => {
    const cs = await loginAs(app, 'CS');
    const pic = await loginAs(app, 'PIC_TEKNIS');
    const ops = await loginAs(app, 'OPS');
    const client = await f.client(cs.session);
    // klien menjadi terlihat bagi PIC lewat tugas, seperti di data demo
    await as(app, ops.session)
      .post(`${V}/tasks`)
      .send({
        entityType: 'clients',
        entityId: client.id,
        title: 'Siapkan sampel',
        picUserId: pic.user.id.toString(),
        evidenceRequired: false,
      })
      .expect(201);
    // PIC tidak lagi punya modul Klien (hanya lihat, tanpa aksi): membuat tetap ditolak
    await as(app, pic.session).get(`${V}/clients/${client.id}`).expect(403);

    const denied = (r: string, body: object) =>
      as(app, pic.session).post(`${V}/${r}`).send(body).expect(403);
    await denied('clients', {
      legalName: uniq('PT '),
      entityType: 'badan_usaha',
    });
    await denied('products', { clientId: client.id, name: 'Tidak boleh' });
    await denied('projects', { clientId: client.id, name: 'Tidak boleh' });
    await denied('agreements', { projectId: '1', agreementNo: uniq('A-') });
  });

  it('/me tidak mengiklankan aksi create data induk untuk PIC, tetapi tetap untuk CS', async () => {
    const pic = await loginAs(app, 'PIC_TEKNIS');
    const cs = await loginAs(app, 'CS');
    type Me = { abilities: unknown[][] };
    const can = (me: Me, action: string, subject: string) =>
      me.abilities.some((r) => r[0] === action && r[1] === subject);
    const meOf = async (s: typeof pic.session) =>
      (await as(app, s).get(`${V}/me`).expect(200)).body as Me;
    const picMe = await meOf(pic.session);
    expect(can(picMe, 'create', 'Product')).toBe(false);
    expect(can(picMe, 'update', 'Product')).toBe(true);
    expect(can(await meOf(cs.session), 'create', 'Product')).toBe(true);
    void http;
  });
});
