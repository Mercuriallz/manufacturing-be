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
