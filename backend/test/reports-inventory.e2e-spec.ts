import { INestApplication } from '@nestjs/common';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs, uniq } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
type Row = Record<string, string | number | null>;

/** RP-08 Persediaan: stok per lot (saldo, teralokasi, tersedia, kedaluwarsa, kemasan khusus) dan hasil opname. */
describe('Laporan persediaan RP-08 (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let ops: Sess, dir: Sess, cs: Sess;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    ops = (await loginAs(app, 'OPS')).session;
    dir = (await loginAs(app, 'DIR')).session;
    cs = (await loginAs(app, 'CS')).session;
  });
  afterAll(() => app.close());

  const post = (s: Sess, url: string, body: object) =>
    as(app, s).post(`${V}${url}`).send(body);
  const report = async (s: Sess, qs: string) =>
    (await as(app, s).get(`${V}/reports/RP-08?${qs}`).expect(200)).body as {
      rows: Row[];
    };

  it('stok per lot: tersedia = saldo − teralokasi, kemasan khusus klien dan filter jenis/status', async () => {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, 'Produk RP08');
    const loc = (
      await post(ops, '/inventory/locations', {
        code: uniq('GR-'),
        name: 'Gudang R',
      }).expect(201)
    ).body;
    const rm = (
      await post(ops, '/raw-materials', {
        code: uniq('RM-'),
        name: 'Bahan RP08',
        uom: 'kg',
      }).expect(201)
    ).body;
    const pk = (
      await post(ops, '/packaging-items', {
        code: uniq('PK-'),
        name: 'Dus khusus RP08',
        isClientSpecific: true,
        clientId: client.id,
        productId: product.id,
      }).expect(201)
    ).body;
    const lot = async (itemType: string, itemId: string, qty: string) =>
      (
        await post(ops, '/inventory/lots', {
          itemType,
          itemId,
          supplierLotNo: uniq('L-'),
          receivedDate: '2026-12-01',
          expiryDate: '2027-12-01',
          locationId: loc.id,
          qty,
        }).expect(201)
      ).body as { id: string; supplierLotNo: string };
    const rmLot = await lot('raw_material', rm.id, '100');
    const pkLot = await lot('packaging', pk.id, '40');

    const all = await report(dir, 'view=lot');
    const a = all.rows.find((r) => r.supplierLot === rmLot.supplierLotNo)!;
    expect(a).toMatchObject({
      itemType: 'Bahan baku',
      item: 'Bahan RP08',
      quality: 'Karantina',
      qtyOnHand: '100',
      qtyAllocated: '0',
      qtyAvailable: '100',
      clientSpecific: null,
    });
    expect(typeof a.daysToExpiry).toBe('number');

    const special = await report(dir, 'itemType=packaging_client');
    const b = special.rows.find((r) => r.supplierLot === pkLot.supplierLotNo)!;
    expect(typeof b.clientSpecific).toBe('string');
    expect(special.rows.every((r) => r.clientSpecific !== null)).toBe(true);
    expect(
      special.rows.some((r) => r.supplierLot === rmLot.supplierLotNo),
    ).toBe(false);

    const quarantine = await report(
      ops,
      'status=karantina&itemType=raw_material',
    );
    expect(
      quarantine.rows.every(
        (r) => r.quality === 'Karantina' && r.itemType === 'Bahan baku',
      ),
    ).toBe(true);
    await as(app, dir)
      .get(`${V}/reports/RP-08?status=bukan_status`)
      .expect(400);
  });

  it('hasil opname: selisih per lot dari opname', async () => {
    const loc = (
      await post(ops, '/inventory/locations', {
        code: uniq('GO-'),
        name: 'Gudang O',
      }).expect(201)
    ).body;
    const rm = (
      await post(ops, '/raw-materials', {
        code: uniq('RM-'),
        name: 'Bahan Opname RP08',
        uom: 'kg',
      }).expect(201)
    ).body;
    const lotId = (
      await post(ops, '/inventory/lots', {
        itemType: 'raw_material',
        itemId: rm.id,
        receivedDate: '2026-12-01',
        locationId: loc.id,
        qty: '100',
      }).expect(201)
    ).body.id as string;
    const op = (
      await post(ops, '/stock-opnames', {
        opnameDate: '2026-12-12',
        locationId: loc.id,
      }).expect(201)
    ).body;
    const line = op.lines.find(
      (l: { inventoryBatchId: string }) => l.inventoryBatchId === lotId,
    );
    await as(app, ops)
      .put(`${V}/stock-opnames/${op.id}/counts`)
      .send({ counts: [{ lineId: line.id, qtyCounted: '97' }] })
      .expect(200);

    const res = await report(dir, 'view=opname&itemType=raw_material');
    const r = res.rows.find(
      (x) => x.opnameId === String(op.id) && x.item === 'Bahan Opname RP08',
    )!;
    expect(r).toMatchObject({
      status: 'Draft',
      qtySystem: '100',
      qtyCounted: '97',
      variance: '-3',
    });
    const approved = await report(dir, 'view=opname&status=disetujui');
    expect(approved.rows.some((x) => x.opnameId === String(op.id))).toBe(false);
  });

  it('DITOLAK: CS, Finance, Legal, dan PIC Teknis', async () => {
    for (const role of ['CS', 'FINANCE', 'LEGAL', 'PIC_TEKNIS'])
      await as(app, (await loginAs(app, role)).session)
        .get(`${V}/reports/RP-08`)
        .expect(403);
  });
});
