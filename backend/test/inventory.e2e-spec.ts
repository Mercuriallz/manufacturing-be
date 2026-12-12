import { INestApplication } from '@nestjs/common';
import { z } from 'zod';
import * as R from '../src/contracts/responses';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs, uniq } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
function conforms(schema: z.ZodType, body: unknown) {
  expect(JSON.parse(JSON.stringify(schema.parse(body)))).toEqual(body);
}
const codes = (b: { reasons?: { code: string }[] }) =>
  (b.reasons ?? []).map((r) => r.code);

/** Persediaan: master, lot, transaksi, alokasi (FR-IN-01..04, BR-17). */
describe('Persediaan (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let prisma: PrismaService;
  let cs: Sess, legal: Sess, ops: Sess, dir: Sess, fin: Sess;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    prisma = app.get(PrismaService);
    cs = (await loginAs(app, 'CS')).session;
    legal = (await loginAs(app, 'LEGAL')).session;
    ops = (await loginAs(app, 'OPS')).session;
    dir = (await loginAs(app, 'DIR')).session;
    fin = (await loginAs(app, 'FINANCE')).session;
  });
  afterAll(() => app.close());

  const poTr = (s: Sess, id: string, action: string) =>
    as(app, s).post(`${V}/purchase-orders/${id}/transitions`).send({ action });
  const post = (s: Sess, url: string, body: object) =>
    as(app, s).post(`${V}${url}`).send(body);
  const txn = (lotId: string, txnType: string, qty: string, extra = {}) =>
    post(ops, '/inventory/transactions', {
      inventoryBatchId: lotId,
      txnType,
      qty,
      ...extra,
    });
  const lotTr = (id: string, action: string, note?: string) =>
    post(ops, `/inventory/lots/${id}/transitions`, { action, note });
  const getLot = async (id: string) =>
    (await as(app, ops).get(`${V}/inventory/lots/${id}`).expect(200)).body;

  async function activePoItem() {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, 'Produk Stok');
    const po = (
      await post(cs, '/purchase-orders', {
        poType: 'sekaligus',
        clientId: client.id,
        items: [
          {
            productId: product.id,
            qtyOrdered: '10',
            uom: 'pcs',
            unitPrice: '1000000',
          },
        ],
      }).expect(201)
    ).body as { id: string };
    await poTr(cs, po.id, 'submit').expect(200);
    await poTr(legal, po.id, 'verify_legal').expect(200);
    await poTr(ops, po.id, 'verify_ops').expect(200);
    await poTr(cs, po.id, 'verify_ok').expect(200);
    await poTr(dir, po.id, 'approve').expect(200);
    await as(app, cs)
      .patch(`${V}/purchase-orders/${po.id}`)
      .send({ clientSignedDate: '2026-11-02' })
      .expect(200);
    await f.document(cs, [{ entityType: 'purchase_orders', entityId: po.id }]);
    await poTr(cs, po.id, 'client_signed').expect(200);
    const item = await prisma.raw.purchaseOrderItem.findFirstOrThrow({
      where: { poId: BigInt(po.id) },
    });
    return { po, client, product, itemId: String(item.id) };
  }

  it('master: kode unik, kemasan khusus wajib klien + produk', async () => {
    const sup = (
      await post(ops, '/suppliers', { name: uniq('Pemasok ') }).expect(201)
    ).body;
    conforms(R.supplier, sup);
    const code = uniq('RM-');
    const rm = (
      await post(ops, '/raw-materials', {
        code,
        name: 'Niacinamide',
        uom: 'kg',
        defaultSupplierId: sup.id,
        minStock: '5',
      }).expect(201)
    ).body;
    conforms(R.rawMaterial, rm);
    expect(rm.stock).toEqual({ physical: '0', allocated: '0', available: '0' });
    expect(
      codes(
        (
          await post(ops, '/raw-materials', {
            code,
            name: 'X',
            uom: 'kg',
          }).expect(422)
        ).body,
      ),
    ).toEqual(['CODE_DUPLICATE']);

    const { client, product } = await activePoItem();
    expect(
      codes(
        (
          await post(ops, '/packaging-items', {
            code: uniq('PK-'),
            name: 'Dus khusus',
            isClientSpecific: true,
          }).expect(422)
        ).body,
      ),
    ).toEqual(['PACKAGING_CLIENT_PRODUCT_REQUIRED']);
    const pk = (
      await post(ops, '/packaging-items', {
        code: uniq('PK-'),
        name: 'Dus khusus',
        isClientSpecific: true,
        clientId: client.id,
        productId: product.id,
      }).expect(201)
    ).body;
    conforms(R.packagingItem, pk);
    const loc = (
      await post(ops, '/inventory/locations', {
        code: uniq('GD-'),
        name: 'Gudang A',
      }).expect(201)
    ).body;
    conforms(R.inventoryLocation, loc);
  });

  it('alur stok: terima → karantina → rilis → alokasi → pakai; semua aturan penolakan', async () => {
    const { po, itemId } = await activePoItem();
    const rm = (
      await post(ops, '/raw-materials', {
        code: uniq('RM-'),
        name: 'Gliserin',
        uom: 'kg',
      }).expect(201)
    ).body;
    const locA = (
      await post(ops, '/inventory/locations', {
        code: uniq('GA-'),
        name: 'A',
      }).expect(201)
    ).body;
    const locB = (
      await post(ops, '/inventory/locations', {
        code: uniq('GB-'),
        name: 'B',
      }).expect(201)
    ).body;
    const lotNo = uniq('LOT-');

    const recv = (
      await post(ops, '/inventory/lots', {
        itemType: 'raw_material',
        itemId: rm.id,
        supplierLotNo: lotNo,
        receivedDate: '2026-12-01',
        expiryDate: '2027-12-01',
        locationId: locA.id,
        qty: '100',
      }).expect(201)
    ).body;
    conforms(R.inventoryLot, recv);
    expect(recv).toMatchObject({
      qualityStatus: 'karantina',
      qtyOnHand: '100',
      qtyAllocated: '0',
      qtyAvailable: '100',
    });
    const lot = recv.id as string;

    // saldo hanya dari transaksi: field saldo tidak diterima, lot ganda ditolak
    await post(ops, '/inventory/lots', {
      itemType: 'raw_material',
      itemId: rm.id,
      receivedDate: '2026-12-01',
      qty: '1',
      qtyOnHand: '999',
    }).expect(400);
    expect(
      codes(
        (
          await post(ops, '/inventory/lots', {
            itemType: 'raw_material',
            itemId: rm.id,
            supplierLotNo: lotNo,
            receivedDate: '2026-12-01',
            qty: '5',
          }).expect(422)
        ).body,
      ),
    ).toEqual(['LOT_DUPLICATE']);
    const t0 = (
      await as(app, ops)
        .get(`${V}/inventory/transactions?inventoryBatchId=${lot}`)
        .expect(200)
    ).body;
    expect(t0.data).toHaveLength(1);
    expect(t0.data[0]).toMatchObject({
      txnType: 'masuk',
      qty: '100',
      uom: 'kg',
    });

    // karantina: tidak bisa dipakai atau dialokasikan
    expect(
      codes((await txn(lot, 'pakai', '5', { poId: po.id }).expect(422)).body),
    ).toEqual(['LOT_NOT_RELEASED']);
    expect(
      codes(
        (
          await post(ops, '/inventory/allocations', {
            inventoryBatchId: lot,
            poItemId: itemId,
            qty: '10',
          }).expect(422)
        ).body,
      ),
    ).toEqual(['LOT_NOT_RELEASED']);
    await lotTr(lot, 'release').expect(200);
    expect((await getLot(lot)).qualityStatus).toBe('lulus');

    // alokasi mengurangi tersedia, bukan fisik
    const al = (
      await post(ops, '/inventory/allocations', {
        inventoryBatchId: lot,
        poItemId: itemId,
        qty: '30',
      }).expect(201)
    ).body;
    conforms(R.stockAllocation, al);
    expect(await getLot(lot)).toMatchObject({
      qtyOnHand: '100',
      qtyAllocated: '30',
      qtyAvailable: '70',
    });
    expect(
      codes(
        (
          await post(ops, '/inventory/allocations', {
            inventoryBatchId: lot,
            poItemId: itemId,
            qty: '80',
          }).expect(422)
        ).body,
      ),
    ).toEqual(['STOCK_INSUFFICIENT']);
    // stok fisik tidak boleh turun di bawah teralokasi
    expect(codes((await txn(lot, 'keluar', '80').expect(422)).body)).toEqual([
      'STOCK_ALLOCATED',
    ]);
    expect(codes((await txn(lot, 'keluar', '-5').expect(422)).body)).toEqual([
      'QTY_MUST_BE_POSITIVE',
    ]);
    expect(codes((await txn(lot, 'keluar', '500').expect(422)).body)).toEqual([
      'STOCK_INSUFFICIENT',
    ]);
    await txn(lot, 'keluar', '70').expect(201);
    expect(await getLot(lot)).toMatchObject({
      qtyOnHand: '30',
      qtyAllocated: '30',
      qtyAvailable: '0',
    });

    // pemakaian wajib bertujuan dan memakai alokasi PO itu
    expect(codes((await txn(lot, 'pakai', '10').expect(422)).body)).toEqual([
      'USAGE_NEEDS_TARGET',
    ]);
    await txn(lot, 'pakai', '10', { poId: po.id }).expect(201);
    expect(await getLot(lot)).toMatchObject({
      qtyOnHand: '20',
      qtyAllocated: '20',
    });
    const allocs = (
      await as(app, ops)
        .get(`${V}/inventory/allocations?inventoryBatchId=${lot}`)
        .expect(200)
    ).body;
    expect(allocs.data[0]).toMatchObject({ qty: '20', status: 'aktif' });

    // lepas alokasi
    await post(ops, `/inventory/allocations/${al.id}/release`, {}).expect(200);
    expect(await getLot(lot)).toMatchObject({
      qtyOnHand: '20',
      qtyAllocated: '0',
      qtyAvailable: '20',
    });
    expect(
      codes(
        (
          await post(ops, `/inventory/allocations/${al.id}/release`, {}).expect(
            422,
          )
        ).body,
      ),
    ).toEqual(['ALLOCATION_NOT_ACTIVE']);

    // penyesuaian butuh alasan + bukti; pindah lokasi
    expect(
      codes((await txn(lot, 'penyesuaian', '-2').expect(422)).body),
    ).toEqual(['ADJUSTMENT_NEEDS_EVIDENCE']);
    const ev = await f.document(ops, [
      { entityType: 'inventory_batches', entityId: lot },
    ]);
    await txn(lot, 'penyesuaian', '-2', {
      notes: 'Selisih timbang',
      evidenceDocId: ev,
    }).expect(201);
    expect((await getLot(lot)).qtyOnHand).toBe('18');
    expect(codes((await txn(lot, 'pindah', '1').expect(422)).body)).toEqual([
      'LOCATION_REQUIRED',
    ]);
    await txn(lot, 'pindah', '1', { toLocationId: locB.id }).expect(201);
    expect((await getLot(lot)).location.id).toBe(locB.id);

    // ringkasan stok per item: fisik / teralokasi / tersedia
    const item = (
      await as(app, ops).get(`${V}/raw-materials/${rm.id}`).expect(200)
    ).body;
    expect(item.stock).toEqual({
      physical: '18',
      allocated: '0',
      available: '18',
    });

    // riwayat transaksi utuh dan append-only
    const hist = (
      await as(app, ops)
        .get(`${V}/inventory/transactions?inventoryBatchId=${lot}`)
        .expect(200)
    ).body;
    expect(hist.data.map((t: { txnType: string }) => t.txnType).sort()).toEqual(
      ['keluar', 'masuk', 'pakai', 'penyesuaian', 'pindah'],
    );
  });

  it('kedaluwarsa dan penolakan lot', async () => {
    const rm = (
      await post(ops, '/raw-materials', {
        code: uniq('RM-'),
        name: 'Pewangi',
        uom: 'kg',
      }).expect(201)
    ).body;
    const lot = (
      await post(ops, '/inventory/lots', {
        itemType: 'raw_material',
        itemId: rm.id,
        receivedDate: '2026-01-01',
        expiryDate: '2026-06-01',
        qty: '10',
      }).expect(201)
    ).body.id as string;
    expect(codes((await lotTr(lot, 'release').expect(422)).body)).toEqual([
      'LOT_EXPIRED',
    ]);
    expect(
      codes((await txn(lot, 'kedaluwarsa', '10').expect(422)).body),
    ).toEqual(['LOT_NOT_MARKED_EXPIRED']);
    await lotTr(lot, 'mark_expired').expect(200);
    await txn(lot, 'kedaluwarsa', '10').expect(201);
    expect(await getLot(lot)).toMatchObject({
      qualityStatus: 'kedaluwarsa',
      qtyOnHand: '0',
      isExpired: true,
    });
    expect(codes((await txn(lot, 'masuk', '1').expect(422)).body)).toEqual([
      'LOT_CLOSED',
    ]);

    const rm2 = (
      await post(ops, '/raw-materials', {
        code: uniq('RM-'),
        name: 'Pengawet',
        uom: 'kg',
      }).expect(201)
    ).body;
    const lot2 = (
      await post(ops, '/inventory/lots', {
        itemType: 'raw_material',
        itemId: rm2.id,
        receivedDate: '2026-12-01',
        expiryDate: '2027-12-01',
        qty: '4',
      }).expect(201)
    ).body.id as string;
    expect(codes((await lotTr(lot2, 'mark_expired').expect(422)).body)).toEqual(
      ['LOT_NOT_EXPIRED'],
    );
    expect(codes((await lotTr(lot2, 'reject').expect(422)).body)).toEqual([
      'REJECT_NOTE_REQUIRED',
    ]);
    await lotTr(lot2, 'reject', 'Tidak sesuai COA').expect(200);
    expect((await getLot(lot2)).qualityStatus).toBe('ditolak');
    expect(codes((await txn(lot2, 'keluar', '1').expect(422)).body)).toEqual([
      'LOT_NOT_RELEASED',
    ]);
  });

  it('hak akses: Ops menulis, Direktur hanya membaca, CS/Legal/Finance tanpa akses', async () => {
    const rm = (
      await post(ops, '/raw-materials', {
        code: uniq('RM-'),
        name: 'Alkohol',
        uom: 'l',
      }).expect(201)
    ).body;
    await as(app, dir).get(`${V}/raw-materials/${rm.id}`).expect(200);
    await as(app, dir).get(`${V}/inventory/lots`).expect(200);
    for (const s of [cs, legal, fin]) {
      // tanpa aksi pada persediaan: modul tidak diberikan
      await as(app, s).get(`${V}/raw-materials/${rm.id}`).expect(403);
      await as(app, s).get(`${V}/inventory/lots`).expect(403);
    }
    for (const s of [cs, legal, dir, fin]) {
      await post(s, '/raw-materials', {
        code: uniq('X-'),
        name: 'X',
        uom: 'kg',
      }).expect(403);
      await post(s, '/inventory/lots', {
        itemType: 'raw_material',
        itemId: rm.id,
        receivedDate: '2026-12-01',
        qty: '1',
      }).expect(403);
      await post(s, '/inventory/transactions', {
        inventoryBatchId: '1',
        txnType: 'masuk',
        qty: '1',
      }).expect(403);
    }
  });
});
