import { INestApplication } from '@nestjs/common';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

/** BRD v1.0 §4A: Direktur menetapkan atau mengubah PIC. Peran tanpa wewenang itu ditolak. */
describe('Penetapan dan pengalihan PIC task (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
  });
  afterAll(() => app.close());

  it('Direktur membuat task untuk PIC lain lalu mengalihkannya; CS dan Legal ditolak mengalihkan', async () => {
    const dir = await loginAs(app, 'DIR');
    const cs = await loginAs(app, 'CS');
    const legal = await loginAs(app, 'LEGAL');
    const client = await f.client(cs.session);

    const created = await as(app, dir.session)
      .post(`${V}/tasks`)
      .send({
        entityType: 'clients',
        entityId: client.id,
        title: 'Hubungi klien',
        picUserId: cs.user.id.toString(),
        evidenceRequired: false,
      })
      .expect(201);
    const taskId = (created.body as { id: string }).id;

    await as(app, dir.session)
      .post(`${V}/tasks/${taskId}/assign`)
      .send({
        assigneeId: legal.user.id.toString(),
        note: 'Dialihkan ke Legal',
      })
      .expect(201);

    await as(app, cs.session)
      .post(`${V}/tasks/${taskId}/assign`)
      .send({ assigneeId: cs.user.id.toString() })
      .expect(403);
    await as(app, legal.session)
      .post(`${V}/tasks/${taskId}/assign`)
      .send({ assigneeId: cs.user.id.toString() })
      .expect(403);
  });

  it('CS hanya boleh membuat task untuk dirinya sendiri, bukan untuk PIC lain', async () => {
    const cs = await loginAs(app, 'CS');
    const legal = await loginAs(app, 'LEGAL');
    const client = await f.client(cs.session);
    const body = (pic: string) => ({
      entityType: 'clients',
      entityId: client.id,
      title: 'Follow-up',
      picUserId: pic,
      evidenceRequired: false,
    });
    await as(app, cs.session)
      .post(`${V}/tasks`)
      .send(body(cs.user.id.toString()))
      .expect(201);
    await as(app, cs.session)
      .post(`${V}/tasks`)
      .send(body(legal.user.id.toString()))
      .expect(403);
  });
});
