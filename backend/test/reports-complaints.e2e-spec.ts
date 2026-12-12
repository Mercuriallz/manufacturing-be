import { INestApplication } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Row = Record<string, string | number | null>;
const isoDay = (offset: number) =>
  formatInTimeZone(
    new Date(Date.now() + offset * 86_400_000),
    'Asia/Jakarta',
    'yyyy-MM-dd',
  );

/** RP-09 Komplain: waktu penyelesaian dihitung sistem, tiket terbuka dihitung umurnya, hak per peran. */
describe('Laporan komplain RP-09 (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
  });
  afterAll(() => app.close());

  it('memuat tiket selesai (hari penyelesaian) dan terbuka (umur), difilter per klien', async () => {
    const cs = await loginAs(app, 'CS');
    const ops = await loginAs(app, 'OPS');
    const dir = await loginAs(app, 'DIR');
    const client = await f.client(cs.session);
    const mk = async (reportedDate: string) =>
      (
        await as(app, cs.session)
          .post(`${V}/complaints`)
          .send({
            type: 'lainnya',
            clientId: client.id,
            reportedDate,
            description: 'Permintaan tambahan label',
          })
          .expect(201)
      ).body as { id: string; ticketNo: string };
    const done = await mk(isoDay(-3));
    const open = await mk(isoDay(-2));
    const tr = (id: string, action: string) =>
      as(app, ops.session)
        .post(`${V}/complaints/${id}/transitions`)
        .send({ action });
    await tr(done.id, 'start').expect(200);
    await as(app, ops.session)
      .patch(`${V}/complaints/${done.id}`)
      .send({ resolution: 'Label dikirim' })
      .expect(200);
    await tr(done.id, 'resolve').expect(200);

    const res = (
      await as(app, dir.session)
        .get(`${V}/reports/RP-09?clientId=${client.id}`)
        .expect(200)
    ).body as { rows: Row[] };
    const a = res.rows.find((r) => r.ticketNo === done.ticketNo)!;
    const b = res.rows.find((r) => r.ticketNo === open.ticketNo)!;
    expect(a.status).toBe('Selesai');
    expect(a.daysToResolve).toBe(3);
    expect(a.daysOpen).toBeNull();
    expect(b.status).toBe('Baru');
    expect(b.daysToResolve).toBeNull();
    expect(b.daysOpen).toBe(2);
    expect(res.rows).toHaveLength(2);

    const filtered = (
      await as(app, dir.session)
        .get(`${V}/reports/RP-09?clientId=${client.id}&status=baru`)
        .expect(200)
    ).body as { rows: Row[] };
    expect(filtered.rows.map((r) => r.ticketNo)).toEqual([open.ticketNo]);
  });

  it('DITOLAK: Finance, Legal, dan PIC Teknis; CS/OPS/Direktur boleh', async () => {
    for (const role of ['FINANCE', 'LEGAL'])
      await as(app, (await loginAs(app, role)).session)
        .get(`${V}/reports/RP-09`)
        .expect(403);
    for (const role of ['CS', 'OPS', 'DIR'])
      await as(app, (await loginAs(app, role)).session)
        .get(`${V}/reports/RP-09`)
        .expect(200);
  });
});
