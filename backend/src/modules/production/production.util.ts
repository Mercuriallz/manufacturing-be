import { DbTx } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';

/** Batch yang hasilnya dihitung ke qty produksi: sudah selesai diproduksi dan tidak gagal QC. */
const COUNTED = ['selesai', 'menunggu_qc', 'lulus'];

/**
 * Ringkasan qty item PO dari Batch-nya (FR-OP-04). Selisih = aktual − qty PO; kekurangan menghasilkan rekonsiliasi,
 * kelebihan menunggu persetujuan klien (BR-08). Semua angka desimal dikirim sebagai string.
 */
export async function quantities(tx: DbTx, recordId: bigint) {
  const rec = await tx.productionRecord.findFirstOrThrow({
    where: { id: recordId },
    select: {
      poItem: { select: { qtyOrdered: true, tolerancePct: true } },
      productionBatchesByProductionRecord: {
        where: { deletedAt: null },
        select: {
          qtyPlanned: true,
          qtyActual: true,
          status: true,
          excessClientApproved: true,
        },
      },
    },
  });
  const ordered = rec.poItem.qtyOrdered;
  const batches = rec.productionBatchesByProductionRecord;
  const sum = (xs: (Prisma.Decimal | null)[]) =>
    xs.reduce<Prisma.Decimal>(
      (a, b) => (b ? a.plus(b) : a),
      new Prisma.Decimal(0),
    );
  const planned = sum(batches.map((b) => b.qtyPlanned));
  const actual = sum(
    batches.filter((b) => COUNTED.includes(b.status)).map((b) => b.qtyActual),
  );
  const diff = actual.minus(ordered);
  const pct = ordered.gt(0)
    ? diff.abs().div(ordered).mul(100)
    : new Prisma.Decimal(0);
  return {
    ordered: ordered.toString(),
    planned: planned.toString(),
    actual: actual.toString(),
    shortage: diff.lt(0) ? diff.abs().toString() : '0',
    excess: diff.gt(0) ? diff.toString() : '0',
    tolerancePct: rec.poItem.tolerancePct.toString(),
    outsideTolerance: pct.gt(rec.poItem.tolerancePct),
    excessApproved: batches.some((b) => b.excessClientApproved),
  };
}

/** Semua Batch (tak terhapus) sudah lulus QC; syarat Item PO "siap diserahkan" (BR-09). */
export async function allBatchesPassed(tx: DbTx, recordId: bigint) {
  const rows = await tx.productionBatch.findMany({
    where: { productionRecordId: recordId, deletedAt: null },
    select: { status: true },
  });
  return rows.length > 0 && rows.every((b) => b.status === 'lulus');
}

/**
 * Bahan/kemasan BOM yang belum tertutup untuk item PO: alokasi aktif ke item PO lebih kecil dari kebutuhan
 * (qty BOM × qty PO − yang sudah terpakai). Mengembalikan pesan per bahan (bahasa Indonesia) untuk alasan penolakan.
 * Produk tanpa BOM mengembalikan daftar kosong: kebutuhan tidak dapat dihitung, sehingga tidak ada yang diblokir.
 */
export async function materialShortages(
  tx: DbTx,
  poItemId: bigint,
): Promise<string[]> {
  const item = await tx.purchaseOrderItem.findFirstOrThrow({
    where: { id: poItemId },
    select: { productId: true, qtyOrdered: true },
  });
  const bom = await tx.productBom.findMany({
    where: { productId: item.productId, deletedAt: null },
    orderBy: { id: 'asc' },
  });
  if (!bom.length) return [];
  const allocs = await tx.stockAllocation.findMany({
    where: {
      poItemId,
      deletedAt: null,
      status: { in: ['aktif', 'dipakai'] },
    },
    select: {
      qty: true,
      status: true,
      inventoryBatch: { select: { itemType: true, itemId: true } },
    },
  });
  const [raws, packs] = await Promise.all([
    tx.rawMaterial.findMany({
      where: {
        id: {
          in: bom
            .filter((b) => b.itemType === 'raw_material')
            .map((b) => b.itemId),
        },
      },
      select: { id: true, code: true, name: true },
    }),
    tx.packagingItem.findMany({
      where: {
        id: {
          in: bom
            .filter((b) => b.itemType === 'packaging')
            .map((b) => b.itemId),
        },
      },
      select: { id: true, code: true, name: true },
    }),
  ]);
  const names = new Map<string, string>([
    ...raws.map(
      (r) => [`raw_material:${r.id}`, `${r.code} ${r.name}`] as const,
    ),
    ...packs.map((p) => [`packaging:${p.id}`, `${p.code} ${p.name}`] as const),
  ]);
  const out: string[] = [];
  for (const b of bom) {
    const mine = allocs.filter(
      (a) =>
        a.inventoryBatch.itemType === b.itemType &&
        a.inventoryBatch.itemId === b.itemId,
    );
    const sum = (st: string) =>
      mine
        .filter((a) => a.status === st)
        .reduce((x, a) => x.plus(a.qty), new Prisma.Decimal(0));
    const need = Prisma.Decimal.max(
      b.qtyPerUnit.mul(item.qtyOrdered).minus(sum('dipakai')),
      0,
    );
    const short = need.minus(sum('aktif'));
    if (short.gt(0))
      out.push(
        `${b.itemType === 'packaging' ? 'Kemasan' : 'Bahan'} ${names.get(`${b.itemType}:${b.itemId}`) ?? `#${b.itemId}`} kurang ${short.toString()} ${b.uom}; tunggu stok diisi ulang, luluskan mutunya, lalu alokasikan ke PO ini.`,
      );
  }
  return out;
}
