import { INestApplication } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { SettingsService } from '../src/common/settings/settings.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
type Result = {
  columns: { key: string; label: string; type?: string }[];
  rows: Record<string, string | number | null>[];
  meta: { total: number };
};
/** Tanggal kalender Asia/Jakarta, sama dengan `ClockService.today()` yang dipakai laporan. */
const isoDay = (offset: number) =>
  formatInTimeZone(
    new Date(Date.now() + offset * 86_400_000),
    'Asia/Jakarta',
    'yyyy-MM-dd',
  );
const D = (offset: number) => new Date(`${isoDay(offset)}T00:00:00.000Z`);

/** RP-05 keuangan, RP-06 Deposit, RP-07 produksi: isi, cakupan data, hak per peran, ekspor Excel. */
describe('Laporan keuangan, Deposit, dan produksi (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let prisma: PrismaService;
  let cs: Sess, csUserId: bigint, fin: Sess, dir: Sess, ops: Sess, legal: Sess;
  let pic: Sess;
  const tag = () => String(Date.now() + Math.random()).replace(/\D/g, '');

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    prisma = app.get(PrismaService);
    const c = await loginAs(app, 'CS');
    cs = c.session;
    csUserId = c.user.id;
    fin = (await loginAs(app, 'FINANCE')).session;
    dir = (await loginAs(app, 'DIR')).session;
    ops = (await loginAs(app, 'OPS')).session;
    legal = (await loginAs(app, 'LEGAL')).session;
    pic = (await loginAs(app, 'PIC_TEKNIS')).session;
  });
  afterAll(() => app.close());

  const report = async (s: Sess, code: string, qs = '') =>
    (await as(app, s).get(`${V}/reports/${code}?pageSize=200${qs}`).expect(200))
      .body as Result;
  const mkPo = async (clientId: string, productId: string, over = {}) =>
    (
      await as(app, cs)
        .post(`${V}/purchase-orders`)
        .send({
          poType: 'sekaligus',
          clientId,
          items: [
            { productId, qtyOrdered: '100', uom: 'pcs', unitPrice: '1000' },
          ],
          ...over,
        })
        .expect(201)
    ).body as { id: string };

  it('RP-05: per invoice dengan sisa tagihan dan aging; draft/batal tidak dihitung; angka uang tetap string', async () => {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, `P-${tag()}`);
    const po = await mkPo(client.id, product.id);
    const inv = (
      status: string,
      amount: string,
      paid: string,
      due: number | null,
      createdBy?: bigint,
    ) =>
      prisma.raw.invoice.create({
        data: {
          invoiceNo: `INV-R5-${tag()}`,
          poId: BigInt(po.id),
          clientId: BigInt(client.id),
          invoiceType: 'pelunasan',
          amount,
          paidAmount: paid,
          outstanding: (Number(amount) - Number(paid)).toFixed(2),
          status,
          issueDate: D(-60),
          dueDate: due === null ? null : D(due),
          createdBy,
        },
      });
    const paidInv = await inv('lunas', '1000.00', '1000.00', -30);
    const late = await inv('terlambat', '5000.00', '2000.00', -45);
    const future = await inv('menunggu', '3000.00', '0.00', 10, csUserId);
    await inv('draft', '9999.00', '0.00', 5);
    await inv('batal', '8888.00', '0.00', 5);

    const q = `&clientId=${client.id}`;
    const r = await report(fin, 'RP-05', q);
    expect(r.meta.total).toBe(3); // draft dan batal tidak dihitung
    const by = (no: string) => r.rows.find((x) => x.invoiceNo === no)!;
    const l = by(late.invoiceNo);
    expect(l).toMatchObject({
      amount: '5000',
      paid: '2000',
      outstanding: '3000',
      poValue: '100000',
      daysOverdue: 45,
      aging: '31–60 hari',
      status: 'Terlambat',
    });
    expect(typeof l.outstanding).toBe('string'); // uang tidak pernah number (aturan emas #9)
    expect(by(paidInv.invoiceNo)).toMatchObject({
      aging: 'Lunas',
      daysOverdue: 0,
    });
    expect(by(future.invoiceNo)).toMatchObject({
      aging: 'Belum jatuh tempo',
      daysOverdue: 0,
    });
    expect(r.columns.find((c) => c.key === 'outstanding')?.type).toBe('money');

    // filter status
    const only = await report(fin, 'RP-05', `${q}&status=lunas`);
    expect(only.rows.map((x) => x.invoiceNo)).toEqual([paidInv.invoiceNo]);

    // CS hanya invoice miliknya (cakupan di query), Direktur semuanya
    const mine = await report(cs, 'RP-05', q);
    expect(mine.rows.map((x) => x.invoiceNo)).toEqual([future.invoiceNo]);
    expect((await report(dir, 'RP-05', q)).meta.total).toBe(3);
  });

  it('RP-05: batas aging dibaca dari konfigurasi, bukan kode', async () => {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, `P-${tag()}`);
    const po = await mkPo(client.id, product.id);
    const invoice = await prisma.raw.invoice.create({
      data: {
        invoiceNo: `INV-R5C-${tag()}`,
        poId: BigInt(po.id),
        clientId: BigInt(client.id),
        invoiceType: 'pelunasan',
        amount: '100.00',
        outstanding: '100.00',
        status: 'terlambat',
        issueDate: D(-60),
        dueDate: D(-45),
      },
    });
    const settings = app.get(SettingsService);
    const key = 'reports.aging_days';
    const before = await prisma.raw.systemSetting.findUnique({
      where: { key },
    });
    try {
      await prisma.raw.systemSetting.upsert({
        where: { key },
        update: { value: [10, 20] },
        create: { key, value: [10, 20] },
      });
      settings.invalidate(key);
      const r = await report(fin, 'RP-05', `&clientId=${client.id}`);
      expect(r.rows.find((x) => x.invoiceNo === invoice.invoiceNo)?.aging).toBe(
        '> 20 hari',
      );
    } finally {
      if (before)
        await prisma.raw.systemSetting.update({
          where: { key },
          data: { value: before.value as never },
        });
      else await prisma.raw.systemSetting.delete({ where: { key } });
      settings.invalidate(key);
    }
  });

  it('RP-06: Deposit per klien, status dikuasai, dan sisa hari pengembalian dihitung sistem', async () => {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, `P-${tag()}`);
    const po1 = await mkPo(client.id, product.id, { poType: 'induk' });
    const po2 = await mkPo(client.id, product.id, { poType: 'induk' });
    const held = await prisma.raw.deposit.create({
      data: {
        masterPoId: BigInt(po1.id),
        amount: '30000.00',
        status: 'siap_kembali',
        receivedDate: D(-40),
        commitmentCompletedDate: D(-10),
        refundDueDate: D(-3),
      },
    });
    await prisma.raw.deposit.create({
      data: {
        masterPoId: BigInt(po2.id),
        amount: '12000.00',
        status: 'dikembalikan',
        receivedDate: D(-90),
        refundDueDate: D(-50),
      },
    });
    const q = `&clientId=${client.id}`;
    const r = await report(legal, 'RP-06', q);
    expect(r.meta.total).toBe(2);
    const heldPo = await prisma.raw.purchaseOrder.findFirstOrThrow({
      where: { id: held.masterPoId },
    });
    const a = r.rows.find((x) => x.po === heldPo.poNo)!;
    expect(a).toMatchObject({
      amount: '30000',
      status: 'Siap dikembalikan',
      held: 'Ya',
      daysToRefund: -3, // negatif = terlewat
    });
    const done = r.rows.find((x) => x.status === 'Dikembalikan')!;
    expect(done).toMatchObject({ held: 'Tidak', daysToRefund: null });
    expect(
      (await report(fin, 'RP-06', `${q}&status=dikembalikan`)).meta.total,
    ).toBe(1);
    expect((await report(dir, 'RP-06', q)).meta.total).toBe(2);
  });

  it('RP-07: Batch dengan qty rencana vs aktual, hasil QC terakhir, dan sisa komitmen PO Induk untuk item Parsial', async () => {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, `P-${tag()}`);
    const induk = await mkPo(client.id, product.id, {
      poType: 'induk',
      items: [
        {
          productId: product.id,
          qtyOrdered: '20000',
          uom: 'pcs',
          unitPrice: '10',
        },
      ],
    });
    await prisma.raw.purchaseOrder.update({
      where: { id: BigInt(induk.id) },
      data: { status: 'aktif' },
    });
    const parsial = await mkPo(client.id, product.id, {
      poType: 'parsial',
      parentPoId: induk.id,
      items: [
        {
          productId: product.id,
          qtyOrdered: '5000',
          uom: 'pcs',
          unitPrice: '10',
        },
      ],
    });
    const item = await prisma.raw.purchaseOrderItem.findFirstOrThrow({
      where: { poId: BigInt(parsial.id) },
    });
    const rec = await prisma.raw.productionRecord.create({
      data: { poItemId: item.id },
    });
    const batch = await prisma.raw.productionBatch.create({
      data: {
        batchNo: `R7-${tag()}`,
        productionRecordId: rec.id,
        productId: BigInt(product.id),
        qtyPlanned: '5000',
        qtyActual: '4800',
        productionDate: D(-5),
        status: 'lulus',
      },
    });
    await prisma.raw.qcRecord.createMany({
      data: [
        {
          batchId: batch.id,
          attemptNo: 1,
          status: 'tidak_lulus',
          qcDate: D(-4),
        },
        { batchId: batch.id, attemptNo: 2, status: 'lulus', qcDate: D(-2) },
      ],
    });
    const q = `&clientId=${client.id}`;
    const r = await report(ops, 'RP-07', q);
    expect(r.meta.total).toBe(1);
    expect(r.rows[0]).toMatchObject({
      batchNo: batch.batchNo,
      poType: 'Parsial',
      status: 'Lulus QC',
      qtyPlanned: '5000',
      qtyActual: '4800',
      qtyDiff: '-200',
      qcAttempts: 2,
      qcLast: 'Lulus',
      qcDate: isoDay(-2),
      commitmentRemaining: '15000', // 20.000 Induk − 5.000 Parsial
    });
    expect(r.rows[0].parentPo).toMatch(/^PO-/);
    const filtered = await report(ops, 'RP-07', `${q}&status=gagal`);
    expect(filtered.meta.total).toBe(0);
    expect((await report(dir, 'RP-07', q)).meta.total).toBe(1);
  });

  it('DITOLAK: laporan di luar peran', async () => {
    for (const [s, code] of [
      [ops, 'RP-05'],
      [legal, 'RP-05'],
      [cs, 'RP-06'],
      [ops, 'RP-06'],
      [cs, 'RP-07'],
      [fin, 'RP-07'],
      [legal, 'RP-07'],
    ] as [Sess, string][]) {
      await as(app, s).get(`${V}/reports/${code}`).expect(403);
      await as(app, s).get(`${V}/reports/${code}/export`).expect(403);
    }
    await as(app, pic).get(`${V}/reports/RP-05`).expect(403);
  });

  it('ekspor Excel: uang dan qty berformat angka, ekspor dicatat di riwayat aktivitas', async () => {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, `P-${tag()}`);
    const po = await mkPo(client.id, product.id);
    await prisma.raw.invoice.create({
      data: {
        invoiceNo: `INV-X-${tag()}`,
        poId: BigInt(po.id),
        clientId: BigInt(client.id),
        invoiceType: 'uang_muka',
        amount: '1250000.50',
        outstanding: '1250000.50',
        status: 'menunggu',
        issueDate: D(-1),
        dueDate: D(5),
      },
    });
    const res = await request(app.getHttpServer())
      .get(`${V}/reports/RP-05/export?clientId=${client.id}`)
      .set('Cookie', fin.cookie)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.getWorksheet('RP-05')!;
    const header = (ws.getRow(1).values as string[]).slice(1);
    const col = header.indexOf('Nilai invoice (Rp)') + 1;
    expect(ws.getRow(2).getCell(col).value).toBe(1250000.5);
    expect(ws.getColumn(col).numFmt).toBe('#,##0.00');
    expect(
      await prisma.raw.activityLog.count({
        where: { entityType: 'reports', action: 'report.exported' },
      }),
    ).toBeGreaterThan(0);
  });
});
