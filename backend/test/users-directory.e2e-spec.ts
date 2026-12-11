import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Dir = { data: { id: string; name: string; roles: string[] }[] };

/** Direktori nama untuk memilih PIC: terbuka bagi peran non-admin, tanpa data sensitif, bisa disaring per peran. */
describe('Direktori pengguna untuk PIC (e2e)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(() => app.close());

  it('CS (tanpa izin membaca User) tetap dapat daftar nama, hanya field aman', async () => {
    const { session: cs } = await loginAs(app, 'CS');
    await loginAs(app, 'LEGAL');
    await as(app, cs).get(`${V}/users`).expect(403);
    const res = await as(app, cs).get(`${V}/users/directory`).expect(200);
    const rows = (res.body as Dir).data;
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(rows[0]).sort()).toEqual(['id', 'name', 'roles']);
  });

  it('filter role menyaring, dan tanpa sesi ditolak', async () => {
    const { session: cs } = await loginAs(app, 'CS');
    const res = await as(app, cs)
      .get(`${V}/users/directory?role=LEGAL`)
      .expect(200);
    const rows = (res.body as Dir).data;
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => r.roles.includes('LEGAL'))).toBe(true);
    await request(app.getHttpServer()).get(`${V}/users/directory`).expect(401);
  });
});
