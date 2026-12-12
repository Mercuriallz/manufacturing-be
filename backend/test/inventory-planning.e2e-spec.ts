import { INestApplication } from '@nestjs/common';
import { z } from 'zod';
import * as R from '../src/contracts/responses';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { InventoryAlertsService } from '../src/modules/inventory/inventory-alerts.service';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs, uniq } from './support/helpers';

type Sess = Awaited<ReturnType<typeof loginAs>>['session'];
function conforms(schema: z.ZodType, body: unknown) {
  expect(JSON.parse(JSON.stringify(schema.parse(body)))).toEqual(body);
}
const codes = (b: { reasons?: { code: string }[] }) =>
  (b.reasons ?? []).map((r) => r.code);
const isoPlus = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Persediaan bagian 2: BOM, material-check, Purchase Request, stock opname, peringatan (FR-IN-05..07). */
describe('Persediaan bagian 2 (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;
  let prisma: PrismaService;
  let cs: Sess, legal: Sess, ops: Sess, dir: Sess;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
    prisma = app.get(PrismaService);
    cs = (await loginAs(app, 'CS')).session;
    legal = (await loginAs(app, 'LEGAL')).session;
    ops = (await loginAs(app, 'OPS')).session;
    dir = (await loginAs(app, 'DIR')).session;
  });
  afterAll(() => app.close());

  const get = (s: Sess, url: string) => as(app, s).get(`${V}${url}`);
  const post = (s: Sess, url: string, body: object = {}) =>
    as(app, s).post(`${V}${url}`).send(body);
  const put = (s: Sess, url: string, body: object) =>
    as(app, s).put(`${V}${url}`).send(body);
  const tr = (
    s: Sess,
    base: string,
    id: string,
    action: string,
    note?: string,
  ) => post(s, `${base}/${id}/transitions`, { action, note });

  const poTr = (s: Sess, id: string, action: string) =>
    post(s, `/purchase-orders/${id}/transitions`, { action });
  async function activePoItem(qty = '10') {
    const client = await f.client(cs);
    const product = await f.product(cs, client.id, 'Produk Plan');
    const po = (
      await post(cs, '/purchase-orders', {
        poType: 'sekaligus',
        clientId: client.id,
        items: [
          {
            productId: product.id,
            qtyOrdered: qty,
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
  const material = async (name: string, uom = 'kg') =>
    (
      await post(ops, '/raw-materials', {
        code: uniq('RM-'),
        name,
        uom,
      }).expect(201)
    ).body as { id: string; code: string };
  const location = async () =>
    (
      await post(ops, '/inventory/locations', {
        code: uniq('GD-'),
        name: 'Gudang uji',
      }).expect(201)
    ).body as { id: string };
  const receive = async (
    itemId: string,
    qty: string,
    extra: object = {},
    release = true,
  ) => {
    const lot = (
      await post(ops, '/inventory/lots', {
        itemType: 'raw_material',
        itemId,
        supplierLotNo: uniq('LOT-'),
        receivedDate: isoPlus(-1),
        qty,
        ...extra,
      }).expect(201)
    ).body as { id: string };
    if (release)
      await tr(ops, '/inventory/lots', lot.id, 'release').expect(200);
    return lot.id;
  };
  const lotOf = async (id: string) =>
    (await get(ops, `/inventory/lots/${id}`).expect(200)).body;

  it('BOM: ganti seluruh daftar; item ganda, satuan salah, dan peran tanpa izin ditolak', async () => {
    const { product } = await activePoItem();
    const rm = await material('Aqua', 'kg');
    const bom = (
      await put(ops, `/products/${product.id}/bom`, {
        lines: [
          {
            itemType: 'raw_material',
            itemId: rm.id,
            qtyPerUnit: '0.5',
            uom: 'kg',
          },
        ],
      }).expect(200)
    ).body;
    conforms(R.productBom, bom);
    expect(bom.lines).toHaveLength(1);
    expect(
      (await get(cs, `/products/${product.id}/bom`).expect(200)).body.lines,
    ).toHaveLength(1);

    const line = {
      itemType: 'raw_material',
      itemId: rm.id,
      qtyPerUnit: '1',
      uom: 'kg',
    };
    expect(
      codes(
        (
          await put(ops, `/products/${product.id}/bom`, {
            lines: [line, line],
          }).expect(422)
        ).body,
      ),
    ).toEqual(['BOM_DUPLICATE_ITEM']);
    expect(
      codes(
        (
          await put(ops, `/products/${product.id}/bom`, {
            lines: [{ ...line, uom: 'gram' }],
          }).expect(422)
        ).body,
      ),
    ).toEqual(['BOM_UOM_MISMATCH']);
    await put(legal, `/products/${product.id}/bom`, { lines: [] }).expect(403);
    // gagal tidak mengubah BOM yang ada
    expect(
      (await get(ops, `/products/${product.id}/bom`).expect(200)).body.lines,
    ).toHaveLength(1);
  });

  it('material-check: perlu_pembelian → PR → menunggu_penerimaan → tersedia → siap_digunakan', async () => {
    const { itemId, product } = await activePoItem('10');
    const rm = await material('Minyak', 'kg');
    await put(ops, `/products/${product.id}/bom`, {
      lines: [
        {
          itemType: 'raw_material',
          itemId: rm.id,
          qtyPerUnit: '0.5',
          uom: 'kg',
        },
      ],
    }).expect(200);

    // tanpa stok: kebutuhan 5 kg, perlu pembelian, sistem menawarkan PR
    let mc = (
      await get(ops, `/purchase-order-items/${itemId}/material-check`).expect(
        200,
      )
    ).body;
    conforms(R.materialCheck, mc);
    expect(mc.status).toBe('perlu_pembelian');
    expect(mc.lines[0]).toMatchObject({
      required: '5',
      shortage: '5',
      suggestedQty: '5',
    });
    expect(mc.suggestedPurchaseRequest.items).toEqual([
      { itemType: 'raw_material', itemId: rm.id, qty: '5' },
    ]);

    // PR dari usulan sistem
    const pr = (
      await post(ops, '/purchase-requests', mc.suggestedPurchaseRequest).expect(
        201,
      )
    ).body;
    conforms(R.purchaseRequest, pr);
    expect(pr.status).toBe('draft');
    expect(pr.prNo).toMatch(/^PR-\d{4}-\d{5}$/);
    mc = (
      await get(ops, `/purchase-order-items/${itemId}/material-check`).expect(
        200,
      )
    ).body;
    expect(mc.status).toBe('tidak_cukup');
    expect(mc.suggestedPurchaseRequest).toBeNull();

    // approval: Ops tidak berwenang menyetujui; Direktur menyetujui; isi tidak bisa diubah setelah diajukan
    await tr(ops, '/purchase-requests', pr.id, 'submit').expect(200);
    expect(
      codes(
        (
          await as(app, ops)
            .patch(`${V}/purchase-requests/${pr.id}`)
            .send({
              items: pr.items.map(
                (i: { itemType: string; itemId: string }) => ({
                  itemType: i.itemType,
                  itemId: i.itemId,
                  qty: '9',
                }),
              ),
            })
            .expect(422)
        ).body,
      ),
    ).toEqual(['PR_NOT_EDITABLE']);
    await tr(ops, '/purchase-requests', pr.id, 'approve').expect(403);
    await tr(dir, '/purchase-requests', pr.id, 'reject').expect(422); // catatan wajib
    await tr(dir, '/purchase-requests', pr.id, 'approve').expect(200);
    // pemesanan hanya setelah disetujui, dan penerimaan hanya setelah dipesan
    await tr(ops, '/purchase-requests', pr.id, 'receive', 'SJ-1').expect(422);
    mc = (
      await get(ops, `/purchase-order-items/${itemId}/material-check`).expect(
        200,
      )
    ).body;
    expect(mc.status).toBe('menunggu_penerimaan');
    await tr(ops, '/purchase-requests', pr.id, 'order').expect(200);
    await tr(ops, '/purchase-requests', pr.id, 'receive').expect(422); // catatan wajib
    await tr(ops, '/purchase-requests', pr.id, 'receive', 'SJ-1').expect(200);
    expect(
      (
        (await get(ops, `/purchase-requests/${pr.id}`).expect(200)).body as {
          status: string;
        }
      ).status,
    ).toBe('diterima');
    // status akhir tidak bisa dibatalkan
    await tr(ops, '/purchase-requests', pr.id, 'cancel', 'salah').expect(422);

    // barang datang: karantina belum dihitung tersedia; setelah lulus mutu → tersedia; alokasi → siap digunakan
    const lot = await receive(rm.id, '8', {}, false);
    mc = (
      await get(ops, `/purchase-order-items/${itemId}/material-check`).expect(
        200,
      )
    ).body;
    expect(mc.lines[0]).toMatchObject({ quarantine: '8', freeAvailable: '0' });
    expect(['perlu_pembelian', 'tidak_cukup']).toContain(mc.status);
    await tr(ops, '/inventory/lots', lot, 'release').expect(200);
    mc = (
      await get(ops, `/purchase-order-items/${itemId}/material-check`).expect(
        200,
      )
    ).body;
    expect(mc.status).toBe('tersedia');
    await post(ops, '/inventory/allocations', {
      inventoryBatchId: lot,
      poItemId: itemId,
      qty: '5',
    }).expect(201);
    mc = (
      await get(ops, `/purchase-order-items/${itemId}/material-check`).expect(
        200,
      )
    ).body;
    expect(mc.status).toBe('siap_digunakan');
    expect(mc.lines[0]).toMatchObject({ allocatedToItem: '5', shortage: '0' });
  });

  it('material-check tanpa BOM dilaporkan, PR: pembatalan wajib alasan, item ganda ditolak', async () => {
    const { itemId } = await activePoItem();
    const mc = (
      await get(ops, `/purchase-order-items/${itemId}/material-check`).expect(
        200,
      )
    ).body;
    expect(mc.status).toBe('bom_belum_ada');
    conforms(R.materialCheck, mc);
    await get(ops, '/purchase-order-items/999999999/material-check').expect(
      404,
    );

    const rm = await material('Gliserin');
    const item = { itemType: 'raw_material', itemId: rm.id, qty: '3' };
    expect(
      codes(
        (
          await post(ops, '/purchase-requests', { items: [item, item] }).expect(
            422,
          )
        ).body,
      ),
    ).toEqual(['PR_DUPLICATE_ITEM']);
    await post(ops, '/purchase-requests', { items: [] }).expect(400);
    const pr = (
      await post(ops, '/purchase-requests', { items: [item] }).expect(201)
    ).body;
    await post(legal, '/purchase-requests', { items: [item] }).expect(403);
    await tr(ops, '/purchase-requests', pr.id, 'cancel').expect(422);
    await tr(ops, '/purchase-requests', pr.id, 'cancel', 'tidak jadi').expect(
      200,
    );
    await tr(ops, '/purchase-requests', pr.id, 'submit').expect(422); // batal = status akhir
  });

  it('stock opname: selisih dihitung sistem, saldo berubah hanya setelah disetujui lewat transaksi opname', async () => {
    const loc = await location();
    const rm = await material('Opname RM');
    const lotA = await receive(rm.id, '100', { locationId: loc.id });
    const lotB = await receive(rm.id, '50', { locationId: loc.id });

    const op = (
      await post(ops, '/stock-opnames', {
        opnameDate: isoPlus(0),
        locationId: loc.id,
      }).expect(201)
    ).body;
    conforms(R.stockOpname, op);
    expect(op.status).toBe('draft');
    expect(op.lines).toHaveLength(2);
    // lot yang sedang dihitung tidak boleh ikut opname lain
    expect(
      codes(
        (
          await post(ops, '/stock-opnames', {
            opnameDate: isoPlus(0),
            locationId: loc.id,
          }).expect(422)
        ).body,
      ),
    ).toEqual(['OPNAME_LOT_IN_PROGRESS']);

    const lineA = op.lines.find(
      (l: { inventoryBatchId: string }) => l.inventoryBatchId === lotA,
    );
    const lineB = op.lines.find(
      (l: { inventoryBatchId: string }) => l.inventoryBatchId === lotB,
    );
    // belum semua dihitung → tidak bisa diajukan
    await put(ops, `/stock-opnames/${op.id}/counts`, {
      counts: [{ lineId: lineA.id, qtyCounted: '97' }],
    }).expect(200);
    expect(
      codes(
        (await tr(ops, '/stock-opnames', op.id, 'complete_count').expect(422))
          .body,
      ),
    ).toEqual(['OPNAME_UNCOUNTED']);
    const counted = (
      await put(ops, `/stock-opnames/${op.id}/counts`, {
        counts: [{ lineId: lineB.id, qtyCounted: '52.5' }],
      }).expect(200)
    ).body;
    expect(
      counted.lines.map((l: { variance: string }) => l.variance).sort(),
    ).toEqual(['-3', '2.5']);
    // selisih tidak diterima dari klien
    await put(ops, `/stock-opnames/${op.id}/counts`, {
      counts: [{ lineId: lineA.id, qtyCounted: '97', variance: '99' }],
    }).expect(400);

    await tr(ops, '/stock-opnames', op.id, 'complete_count').expect(200);
    // belum ada perubahan saldo sebelum disetujui
    expect((await lotOf(lotA)).qtyOnHand).toBe('100');
    // hasil hitung terkunci setelah diajukan; Ops tidak berwenang menyetujui
    await put(ops, `/stock-opnames/${op.id}/counts`, {
      counts: [{ lineId: lineA.id, qtyCounted: '1' }],
    }).expect(422);
    await tr(ops, '/stock-opnames', op.id, 'approve').expect(403);
    await tr(dir, '/stock-opnames', op.id, 'approve').expect(200);

    expect(await lotOf(lotA)).toMatchObject({ qtyOnHand: '97' });
    expect(await lotOf(lotB)).toMatchObject({ qtyOnHand: '52.5' });
    const txns = (
      await get(
        ops,
        `/inventory/transactions?inventoryBatchId=${lotA}&txnType=opname`,
      ).expect(200)
    ).body;
    expect(txns.data).toHaveLength(1);
    expect(txns.data[0]).toMatchObject({ txnType: 'opname', qty: '-3' });
    // jalur transaksi langsung tidak menerima jenis opname
    await post(ops, '/inventory/transactions', {
      inventoryBatchId: lotA,
      txnType: 'opname',
      qty: '1',
    }).expect(400);
    // opname disetujui tidak bisa diproses ulang
    await tr(dir, '/stock-opnames', op.id, 'approve').expect(422);
  });

  it('stock opname: saldo berubah sejak snapshot memblokir persetujuan; tolak mengembalikan ke draft dengan selisih baru; hitung di bawah alokasi ditolak', async () => {
    const loc = await location();
    const rm = await material('Opname RM2');
    const lot = await receive(rm.id, '40', { locationId: loc.id });
    const { itemId } = await activePoItem();
    await post(ops, '/inventory/allocations', {
      inventoryBatchId: lot,
      poItemId: itemId,
      qty: '30',
    }).expect(201);

    const op = (
      await post(ops, '/stock-opnames', {
        opnameDate: isoPlus(0),
        locationId: loc.id,
      }).expect(201)
    ).body;
    const line = op.lines[0];
    // hasil hitung di bawah alokasi (30) tidak dapat disetujui
    await put(ops, `/stock-opnames/${op.id}/counts`, {
      counts: [{ lineId: line.id, qtyCounted: '20' }],
    }).expect(200);
    await tr(ops, '/stock-opnames', op.id, 'complete_count').expect(200);
    const av = (
      await get(dir, `/stock-opnames/${op.id}/available-transitions`).expect(
        200,
      )
    ).body;
    expect(
      av.transitions
        .find((t: { action: string }) => t.action === 'approve')
        .reasons.map((r: { code: string }) => r.code),
    ).toEqual(['OPNAME_BELOW_ALLOCATED']);
    expect(
      codes(
        (await tr(dir, '/stock-opnames', op.id, 'approve').expect(422)).body,
      ),
    ).toEqual(['OPNAME_BELOW_ALLOCATED']);

    // saldo bergerak setelah snapshot (barang keluar 10) → hasil hitung lama basi
    await post(ops, '/inventory/transactions', {
      inventoryBatchId: lot,
      txnType: 'keluar',
      qty: '10',
    }).expect(201);
    const codesNow = codes(
      (await tr(dir, '/stock-opnames', op.id, 'approve').expect(422)).body,
    );
    expect(codesNow).toContain('OPNAME_STALE');
    // penolakan wajib catatan, lalu kembali ke draft dengan saldo sistem terbaru
    await tr(dir, '/stock-opnames', op.id, 'reject').expect(422);
    await tr(dir, '/stock-opnames', op.id, 'reject', 'hitung ulang').expect(
      200,
    );
    const back = (await get(ops, `/stock-opnames/${op.id}`).expect(200)).body;
    expect(back.status).toBe('draft');
    expect(back.lines[0]).toMatchObject({
      qtySystem: '30',
      qtyCounted: '20',
      variance: '-10',
    });
    expect((await lotOf(lot)).qtyOnHand).toBe('30'); // penolakan tidak mengubah stok
    // hitung ulang di atas alokasi → dapat disetujui
    await put(ops, `/stock-opnames/${op.id}/counts`, {
      counts: [{ lineId: line.id, qtyCounted: '31' }],
    }).expect(200);
    await tr(ops, '/stock-opnames', op.id, 'complete_count').expect(200);
    await tr(dir, '/stock-opnames', op.id, 'approve').expect(200);
    expect((await lotOf(lot)).qtyOnHand).toBe('31');
  });

  it('peringatan: di bawah minimum dan mendekati kedaluwarsa muncul; kemasan khusus tanpa PO aktif', async () => {
    const rm = (
      await post(ops, '/raw-materials', {
        code: uniq('RM-'),
        name: 'Alert RM',
        uom: 'kg',
        minStock: '50',
      }).expect(201)
    ).body as { id: string };
    const lot = await receive(rm.id, '10', { expiryDate: isoPlus(10) });
    const res = (await get(ops, '/inventory/alerts').expect(200)).body;
    conforms(R.stockAlerts, res);
    const mine = res.alerts.filter(
      (a: { ref: { id: string; type: string } }) =>
        (a.ref.type === 'raw_material' && a.ref.id === rm.id) ||
        (a.ref.type === 'inventory_batches' && a.ref.id === lot),
    );
    expect(mine.map((a: { type: string }) => a.type).sort()).toEqual([
      'below_min',
      'expiring_soon',
    ]);
    const only = (
      await get(ops, '/inventory/alerts?type=below_min').expect(200)
    ).body;
    expect(
      only.alerts.every((a: { type: string }) => a.type === 'below_min'),
    ).toBe(true);

    const { client } = await activePoItem();
    const other = await f.product(cs, client.id, 'Produk tanpa PO');
    const pk = (
      await post(ops, '/packaging-items', {
        code: uniq('PK-'),
        name: 'Dus khusus',
        isClientSpecific: true,
        clientId: client.id,
        productId: other.id,
      }).expect(201)
    ).body as { id: string };
    await post(ops, '/inventory/lots', {
      itemType: 'packaging',
      itemId: pk.id,
      supplierLotNo: uniq('L-'),
      receivedDate: isoPlus(-1),
      qty: '100',
    }).expect(201);
    const unused = (
      await get(ops, '/inventory/alerts?type=unused_special_packaging').expect(
        200,
      )
    ).body;
    expect(
      unused.alerts.some((a: { ref: { id: string } }) => a.ref.id === pk.id),
    ).toBe(true);
  });
  it('checklist kesiapan produksi: bahan dan kemasan dihitung otomatis dari BOM + alokasi; tanpa BOM tetap manual', async () => {
    const { itemId, product } = await activePoItem('10');
    const rm = await material('Bahan Kesiapan');
    const pk = (
      await post(ops, '/packaging-items', {
        code: uniq('PK-'),
        name: 'Botol',
      }).expect(201)
    ).body as { id: string };
    const open = async () =>
      (await post(ops, '/production-records', { poItemId: itemId }).expect(201))
        .body[0] as { id: string };
    const getRec = async (id: string) =>
      (await get(ops, `/production-records/${id}`).expect(200)).body;
    type Check = {
      code: string;
      id: string;
      isMet: boolean;
      source: string;
      canSetManually: boolean;
      metAt: string | null;
    };
    const chk = (rec: { checks: Check[] }, code: string) =>
      rec.checks.find((c) => c.code === code)!;

    // tanpa BOM: kebutuhan tidak bisa dihitung, prasyarat tetap manual
    const rec = await open();
    let g = await getRec(rec.id);
    expect(chk(g, 'raw_materials_available')).toMatchObject({
      isMet: false,
      canSetManually: true,
    });
    expect(chk(g, 'packaging_available').canSetManually).toBe(true);

    // dengan BOM: otomatis dan tidak bisa dicentang manual
    await put(ops, `/products/${product.id}/bom`, {
      lines: [
        {
          itemType: 'raw_material',
          itemId: rm.id,
          qtyPerUnit: '0.5',
          uom: 'kg',
        },
        { itemType: 'packaging', itemId: pk.id, qtyPerUnit: '1', uom: 'pcs' },
      ],
    }).expect(200);
    g = await getRec(rec.id);
    expect(chk(g, 'raw_materials_available')).toMatchObject({
      isMet: false,
      canSetManually: false,
    });
    const manual = await put(
      ops,
      `/production-records/${rec.id}/readiness/${chk(g, 'raw_materials_available').id}`,
      {
        met: true,
        metDate: isoPlus(-1),
      },
    ).expect(422);
    expect(codes(manual.body)).toEqual(['READINESS_AUTO_ONLY']);

    // BR-07: Siap Produksi ditolak karena bahan awal belum teralokasi
    const blocked = await tr(
      ops,
      '/production-records',
      rec.id,
      'mark_ready',
    ).expect(422);
    expect(codes(blocked.body)).toContain('MATERIAL_SHORTAGE');
    expect(JSON.stringify(blocked.body)).toContain(
      'Bahan Kesiapan kurang 5 kg',
    );
    expect(JSON.stringify(blocked.body)).toContain('Kemasan');

    // stok ada tetapi belum dialokasikan → belum terpenuhi (lot karantina pun tidak dihitung)
    const rmLot = await receive(rm.id, '8');
    g = await getRec(rec.id);
    expect(chk(g, 'raw_materials_available').isMet).toBe(false);
    // alokasi sebagian (4 dari 5 kg) → belum; setelah penuh → terpenuhi dengan tanggal alokasi
    const a1 = (
      await post(ops, '/inventory/allocations', {
        inventoryBatchId: rmLot,
        poItemId: itemId,
        qty: '4',
      }).expect(201)
    ).body;
    expect(chk(await getRec(rec.id), 'raw_materials_available').isMet).toBe(
      false,
    );
    await post(ops, '/inventory/allocations', {
      inventoryBatchId: rmLot,
      poItemId: itemId,
      qty: '1',
    }).expect(201);
    g = await getRec(rec.id);
    expect(chk(g, 'raw_materials_available')).toMatchObject({
      isMet: true,
      source: 'otomatis',
    });
    expect(chk(g, 'raw_materials_available').metAt).not.toBeNull();
    expect(chk(g, 'packaging_available').isMet).toBe(false); // kemasan tersendiri

    const pkLot = (
      await post(ops, '/inventory/lots', {
        itemType: 'packaging',
        itemId: pk.id,
        supplierLotNo: uniq('L-'),
        receivedDate: isoPlus(-1),
        qty: '20',
      }).expect(201)
    ).body.id as string;
    await tr(ops, '/inventory/lots', pkLot, 'release').expect(200);
    await post(ops, '/inventory/allocations', {
      inventoryBatchId: pkLot,
      poItemId: itemId,
      qty: '10',
    }).expect(201);
    expect(chk(await getRec(rec.id), 'packaging_available').isMet).toBe(true);

    // alokasi dilepas → kembali belum terpenuhi (selama belum siap produksi)
    await post(ops, `/inventory/allocations/${a1.id}/release`, {}).expect(200);
    expect(chk(await getRec(rec.id), 'raw_materials_available').isMet).toBe(
      false,
    );
  });
  it('job harian peringatan stok: Ops diberi tahu sekali, tidak berulang dalam jeda, dan diingatkan lagi setelah jeda', async () => {
    const job = app.get(InventoryAlertsService);
    const code = uniq('RM-');
    const rm = (
      await post(ops, '/raw-materials', {
        code,
        name: 'Job RM',
        uom: 'kg',
        minStock: '500',
      }).expect(201)
    ).body as { id: string };
    await receive(rm.id, '10');
    const mine = async (s: Sess) =>
      (
        (await get(s, '/notifications?pageSize=100').expect(200)).body.data as {
          id: string;
          message: string;
          entityType: string;
          entityId: string;
        }[]
      ).filter((n) => n.message.includes(code));

    const first = await job.runDaily();
    expect(first.notificationsCreated).toBeGreaterThanOrEqual(1);
    const got = await mine(ops);
    expect(got).toHaveLength(1);
    expect(got[0].message).toMatch(/^Stok di bawah minimum: /);
    expect(got[0]).toMatchObject({
      entityType: 'raw_materials',
      entityId: rm.id,
    });
    // peringatan stok hanya untuk Manager Operasional
    expect(await mine(cs)).toHaveLength(0);
    expect(await mine(dir)).toHaveLength(0);

    // dijalankan ulang di hari yang sama: tidak ada notifikasi baru
    expect((await job.runDaily()).notificationsCreated).toBe(0);
    expect(await mine(ops)).toHaveLength(1);

    // masih berlaku setelah jeda (7 hari) → diingatkan lagi, sekali
    // hanya notifikasi milik akun Ops ini: akun Ops dari suite lain di DB bersama tidak ikut diingatkan ulang
    await prisma.raw.notification.updateMany({
      where: { id: { in: (await mine(ops)).map((n) => BigInt(n.id)) } },
      data: { sentAt: new Date(Date.now() - 8 * 86_400_000) },
    });
    expect((await job.runDaily()).notificationsCreated).toBe(1);
    expect(await mine(ops)).toHaveLength(2);

    // sudah tidak berlaku (stok dipenuhi) → tidak ada peringatan baru untuk item ini
    await receive(rm.id, '600');
    await prisma.raw.notification.updateMany({
      where: { entityType: 'raw_materials', entityId: BigInt(rm.id) },
      data: { sentAt: new Date(Date.now() - 30 * 86_400_000) },
    });
    await job.runDaily();
    expect(await mine(ops)).toHaveLength(2);
  });
  it('pilihan item PO untuk alokasi: hanya PO aktif yang BOM-nya memuat bahan lot, sisa kebutuhan dihitung, lot tak dikenal ditolak', async () => {
    const { itemId, product } = await activePoItem('10');
    const rm = await material('Bahan Pilihan');
    const other = await material('Bahan Lain');
    await put(ops, `/products/${product.id}/bom`, {
      lines: [
        {
          itemType: 'raw_material',
          itemId: rm.id,
          qtyPerUnit: '0.5',
          uom: 'kg',
        },
      ],
    }).expect(200);
    const lot = await receive(rm.id, '100');
    const lotOther = await receive(other.id, '100');

    let r = await get(
      ops,
      `/purchase-order-items/allocation-targets?inventoryBatchId=${lot}`,
    ).expect(200);
    conforms(R.allocationTargets, r.body);
    const row = r.body.items.find(
      (i: { poItemId: string }) => i.poItemId === itemId,
    );
    expect(row).toMatchObject({
      qtyOrdered: '10',
      required: '5',
      allocated: '0',
      remaining: '5',
    });

    await post(ops, '/inventory/allocations', {
      inventoryBatchId: lot,
      poItemId: itemId,
      qty: '2',
    }).expect(201);
    r = await get(
      ops,
      `/purchase-order-items/allocation-targets?inventoryBatchId=${lot}`,
    ).expect(200);
    expect(
      r.body.items.find((i: { poItemId: string }) => i.poItemId === itemId),
    ).toMatchObject({ allocated: '2', remaining: '3' });

    // bahan yang tidak ada di BOM produk apa pun: daftar kosong
    r = await get(
      ops,
      `/purchase-order-items/allocation-targets?inventoryBatchId=${lotOther}`,
    ).expect(200);
    expect(r.body.items).toEqual([]);

    // negatif: lot tidak ada, parameter wajib,
    await get(
      ops,
      '/purchase-order-items/allocation-targets?inventoryBatchId=999999999',
    ).expect(404);
    await get(ops, '/purchase-order-items/allocation-targets').expect(400);
  });
});
