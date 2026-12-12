import { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Catalog = { data: { code: string }[]; pending: { code: string }[] };
type Result = {
  columns: { key: string; label: string }[];
  rows: Record<string, string | number | null>[];
  meta: { total: number };
};

/** BRD §36 no. 12: laporan RP-01..04 dan RP-10 dengan ekspor Excel; hak per laporan dan cakupan data ditegakkan di API. */
describe('Laporan dan ekspor (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
  });
  afterAll(() => app.close());

  it('katalog mengikuti peran; laporan yang menunggu modulnya ditandai', async () => {
    const dir = await loginAs(app, 'DIR');
    const cs = await loginAs(app, 'CS');
    const d = (await as(app, dir.session).get(`${V}/reports`).expect(200))
      .body as Catalog;
    expect(d.data.map((r) => r.code)).toEqual([
      'RP-01',
      'RP-02',
      'RP-03',
      'RP-04',
      'RP-05',
      'RP-06',
      'RP-07',
      'RP-08',
      'RP-09',
      'RP-10',
    ]);
    expect(d.pending.map((r) => r.code)).toEqual([]);
    const c = (await as(app, cs.session).get(`${V}/reports`).expect(200))
      .body as Catalog;
    expect(c.data.map((r) => r.code)).toEqual([
      'RP-01',
      'RP-03',
      'RP-05',
      'RP-09',
    ]);
  });

  it('DITOLAK: laporan di luar peran, dan PIC Teknis tanpa akses laporan', async () => {
    const cs = await loginAs(app, 'CS');
    const legal = await loginAs(app, 'LEGAL');
    const pic = await loginAs(app, 'PIC_TEKNIS');
    await as(app, cs.session).get(`${V}/reports/RP-02`).expect(403);
    await as(app, cs.session)
      .get(`${V}/reports/RP-10?table=clients`)
      .expect(403);
    await as(app, cs.session).get(`${V}/reports/RP-04/export`).expect(403);
    await as(app, legal.session).get(`${V}/reports/RP-03`).expect(403);
    await as(app, pic.session).get(`${V}/reports`).expect(403);
    await as(app, legal.session).get(`${V}/reports/RP-99`).expect(404);
  });

  it('RP-01 hanya menampilkan tugas milik sendiri bagi CS, semuanya bagi Direktur', async () => {
    const cs1 = await loginAs(app, 'CS');
    const cs2 = await loginAs(app, 'CS');
    const dir = await loginAs(app, 'DIR');
    const client = await f.client(cs1.session);
    const mk = async (pic: string, title: string) => {
      const r = await as(app, cs1.session)
        .post(`${V}/tasks`)
        .send({
          entityType: 'clients',
          entityId: client.id,
          title,
          picUserId: pic,
          evidenceRequired: false,
        })
        .expect(201);
      const id = (r.body as { id: string }).id;
      await app.get(PrismaService).raw.task.update({
        where: { id: BigInt(id) },
        data: { status: 'menunggu_klien' },
      });
      return id;
    };
    const mine = await mk(cs1.user.id.toString(), 'Tugas CS satu');
    await as(app, cs2.session).get(`${V}/reports/RP-01`).expect(200);
    const own = (
      await as(app, cs1.session)
        .get(`${V}/reports/RP-01?pageSize=200`)
        .expect(200)
    ).body as Result;
    expect(own.rows.map((r) => r.id)).toContain(mine);
    const other = (
      await as(app, cs2.session)
        .get(`${V}/reports/RP-01?pageSize=200`)
        .expect(200)
    ).body as Result;
    expect(other.rows.map((r) => r.id)).not.toContain(mine);
    const all = (
      await as(app, dir.session)
        .get(`${V}/reports/RP-01?pageSize=200`)
        .expect(200)
    ).body as Result;
    expect(all.rows.map((r) => r.id)).toContain(mine);
    const row = all.rows.find((r) => r.id === mine)!;
    expect(row.party).toBe('Belum dicatat');
    expect(row.entity).toContain(client.clientCode);
  });

  it('ekspor Excel: berkas valid, isi sesuai pratinjau, dan tercatat di riwayat', async () => {
    const dir = await loginAs(app, 'DIR');
    const res = await as(app, dir.session)
      .get(`${V}/reports/RP-02/export`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toMatch(
      /laporan-rp-02-\d{8}\.xlsx/,
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['RP-02', 'Info']);
    expect(wb.getWorksheet('RP-02')!.getRow(1).getCell(1).value).toBe('PIC');
    const log = await app.get(PrismaService).raw.activityLog.findFirst({
      where: { action: 'report.exported' },
      orderBy: { id: 'desc' },
    });
    expect(log?.entityType).toBe('reports');
  });

  it('RP-10: wajib pilih tabel; id keluar sebagai string; RP-04 dan RP-03 berjalan', async () => {
    const dir = await loginAs(app, 'DIR');
    await as(app, dir.session).get(`${V}/reports/RP-10`).expect(400);
    await as(app, dir.session)
      .get(`${V}/reports/RP-10?table=hacker`)
      .expect(400);
    const raw = (
      await as(app, dir.session)
        .get(`${V}/reports/RP-10?table=clients`)
        .expect(200)
    ).body as Result;
    expect(raw.columns.map((c) => c.key)).toContain('clientCode');
    expect(typeof raw.rows[0].id).toBe('string');
    await as(app, dir.session)
      .get(`${V}/reports/RP-04?status=terlewat`)
      .expect(200);
    await as(app, dir.session).get(`${V}/reports/RP-03`).expect(200);
    await request(app.getHttpServer()).get(`${V}/reports`).expect(401);
  });
});
