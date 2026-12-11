import { Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import { day, err } from '../finance/finance.util';
import {
  CreateAllocationDto,
  CreateTransactionDto,
  ListAllocationsDto,
  ListLotsDto,
  ListTransactionsDto,
  ReceiveStockDto,
} from './inventory.dto';
import { LotCtx, LotQuality } from './lot.state';

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
/** Jenis yang menambah saldo, mengurangi, atau tidak mengubah. `penyesuaian` bertanda dari input. */
const SIGN: Record<string, 1 | -1 | 0 | 'input'> = {
  masuk: 1,
  retur: 1,
  keluar: -1,
  pakai: -1,
  rusak: -1,
  kedaluwarsa: -1,
  pindah: 0,
  penyesuaian: 'input',
};

const lotInclude = {
  location: { select: { id: true, code: true, name: true } },
} satisfies Prisma.InventoryBatchInclude;
type LotRow = Prisma.InventoryBatchGetPayload<{ include: typeof lotInclude }>;

/**
 * Stok per lot (FR-IN-02..04, BR-17). Saldo `qty_on_hand` hanya berubah lewat `inventory_transactions` di transaksi
 * database yang sama dengan `SELECT … FOR UPDATE` pada lot. Alokasi ke PO mengurangi stok *tersedia*, bukan *fisik*.
 */
@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
  ) {}

  private lotWhere(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'InventoryBatch',
    ) as Prisma.InventoryBatchWhereInput;
  }

  // ---- item (polimorfik) ----

  async itemInfo(tx: DbTx | PrismaService['client'], type: string, id: bigint) {
    if (type === 'raw_material') {
      const r = await tx.rawMaterial.findFirst({
        where: { id, deletedAt: null },
        select: { id: true, code: true, name: true, uom: true },
      });
      return r;
    }
    const p = await tx.packagingItem.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, code: true, name: true },
    });
    return p && { ...p, uom: 'pcs' };
  }

  async itemsFor(rows: { itemType: string; itemId: bigint }[]) {
    const raw = [
      ...new Set(
        rows.filter((r) => r.itemType === 'raw_material').map((r) => r.itemId),
      ),
    ];
    const pack = [
      ...new Set(
        rows.filter((r) => r.itemType === 'packaging').map((r) => r.itemId),
      ),
    ];
    const [rm, pk] = await Promise.all([
      this.prisma.client.rawMaterial.findMany({
        where: { id: { in: raw } },
        select: { id: true, code: true, name: true, uom: true },
      }),
      this.prisma.client.packagingItem.findMany({
        where: { id: { in: pack } },
        select: { id: true, code: true, name: true },
      }),
    ]);
    const map = new Map<
      string,
      { id: bigint; code: string; name: string; uom: string }
    >();
    for (const r of rm) map.set(`raw_material:${r.id}`, r);
    for (const p of pk) map.set(`packaging:${p.id}`, { ...p, uom: 'pcs' });
    return map;
  }

  private present(
    row: LotRow,
    items: Map<string, { id: bigint; code: string; name: string; uom: string }>,
  ) {
    const { location, ...rest } = row;
    const it = items.get(`${row.itemType}:${row.itemId}`);
    const today = this.clock.today();
    return {
      ...rest,
      qtyAvailable: row.qtyOnHand.minus(row.qtyAllocated).toString(),
      isExpired: !!row.expiryDate && row.expiryDate <= today,
      item: it
        ? { id: it.id, code: it.code, name: it.name, uom: it.uom }
        : { id: row.itemId, code: '?', name: '(item dihapus)', uom: '' },
      location,
    };
  }

  // ---- lot ----

  async listLots(q: ListLotsDto, ability: AppAbility) {
    const filters: Prisma.InventoryBatchWhereInput[] = [
      this.lotWhere(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.itemType) filters.push({ itemType: q.itemType });
    if (q.itemId) filters.push({ itemId: BigInt(q.itemId) });
    if (q.qualityStatus) filters.push({ qualityStatus: q.qualityStatus });
    if (q.locationId) filters.push({ locationId: BigInt(q.locationId) });
    if (q.expiringInDays !== undefined) {
      const limit = new Date(this.clock.today());
      limit.setUTCDate(limit.getUTCDate() + q.expiringInDays);
      filters.push({ expiryDate: { lte: limit } });
    }
    if (q.q)
      filters.push({
        supplierLotNo: { contains: q.q, mode: 'insensitive' },
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.inventoryBatch.findMany({
        where,
        include: lotInclude,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.inventoryBatch.count({ where }),
    ]);
    const items = await this.itemsFor(rows);
    return paginated(
      rows.map((r) => this.present(r, items)),
      total,
      q,
    );
  }

  async getLot(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.inventoryBatch.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.lotWhere(ability, 'read')],
      },
      include: lotInclude,
    });
    if (!row) return notFound('Lot');
    return this.present(row, await this.itemsFor([row]));
  }

  private async lockLot(tx: DbTx, id: bigint) {
    await tx.$queryRaw`SELECT id FROM inventory_batches WHERE id = ${id} FOR UPDATE`;
  }

  /** Penerimaan: lot baru berstatus karantina + transaksi `masuk`. */
  async receive(dto: ReceiveStockDto, user: AuthUser, ability: AppAbility) {
    const id = await this.prisma.client.$transaction(async (tx) => {
      const itemRef = { type: dto.itemType, id: dto.itemId };
      const item = await this.itemInfo(tx, dto.itemType, BigInt(dto.itemId));
      if (!item) return notFound('Item persediaan');
      const received = day(dto.receivedDate);
      if (received > this.clock.today())
        throw err(
          'RECEIVED_DATE_IN_FUTURE',
          'Tanggal terima tidak boleh di masa depan.',
          itemRef,
        );
      if (dto.expiryDate && day(dto.expiryDate) <= received)
        throw err(
          'EXPIRY_BEFORE_RECEIVED',
          'Tanggal kedaluwarsa harus setelah tanggal terima.',
          itemRef,
        );
      if (dto.supplierLotNo) {
        const dup = await tx.inventoryBatch.count({
          where: {
            itemType: dto.itemType,
            itemId: item.id,
            supplierLotNo: dto.supplierLotNo,
            deletedAt: null,
          },
        });
        if (dup)
          throw err(
            'LOT_DUPLICATE',
            `Nomor lot ${dto.supplierLotNo} sudah tercatat untuk item ini; gunakan transaksi masuk pada lot tersebut.`,
            itemRef,
          );
      }
      if (dto.locationId)
        await this.assertLocation(tx, BigInt(dto.locationId), itemRef);
      await this.assertRefs(tx, dto, itemRef);
      const lot = await tx.inventoryBatch.create({
        data: {
          itemType: dto.itemType,
          itemId: item.id,
          supplierLotNo: dto.supplierLotNo ?? null,
          receivedDate: received,
          expiryDate: dto.expiryDate ? day(dto.expiryDate) : null,
          locationId: dto.locationId ? BigInt(dto.locationId) : null,
          qualityStatus: 'karantina',
        },
      });
      await this.post(tx, lot.id, {
        txnType: 'masuk',
        delta: D(dto.qty),
        uom: item.uom,
        poId: dto.poId ? BigInt(dto.poId) : null,
        evidenceDocId: dto.evidenceDocId ? BigInt(dto.evidenceDocId) : null,
        notes: dto.notes ?? null,
        userId: user.id,
      });
      await this.activity.record(
        {
          entityType: 'inventory_batches',
          entityId: lot.id,
          action: 'inventory.received',
          after: { itemType: dto.itemType, itemId: item.id, qty: dto.qty },
        },
        tx,
      );
      return lot.id;
    });
    return this.getLot(id, ability);
  }

  private async assertLocation(
    tx: DbTx,
    id: bigint,
    ref: { type: string; id: string },
  ) {
    const loc = await tx.inventoryLocation.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!loc)
      throw err(
        'LOCATION_NOT_FOUND',
        'Lokasi penyimpanan tidak ditemukan.',
        ref,
      );
  }

  private async assertRefs(
    tx: DbTx,
    d: { poId?: string; evidenceDocId?: string },
    ref: { type: string; id: string },
  ) {
    if (d.poId) {
      const po = await tx.purchaseOrder.findFirst({
        where: { id: BigInt(d.poId), deletedAt: null },
        select: { id: true },
      });
      if (!po) throw err('PO_NOT_FOUND', 'PO tidak ditemukan.', ref);
    }
    if (d.evidenceDocId) {
      const doc = await tx.document.findFirst({
        where: { id: BigInt(d.evidenceDocId) },
        select: { id: true },
      });
      if (!doc)
        throw err('INVALID_EVIDENCE', 'Dokumen bukti tidak ditemukan.', ref);
    }
  }

  // ---- transaksi ----

  async listTransactions(q: ListTransactionsDto, ability: AppAbility) {
    const filters: Prisma.InventoryTransactionWhereInput[] = [
      accessibleWhere(ability, 'read', 'InventoryTransaction'),
    ];
    if (q.inventoryBatchId)
      filters.push({ inventoryBatchId: BigInt(q.inventoryBatchId) });
    if (q.txnType) filters.push({ txnType: q.txnType });
    if (q.poId) filters.push({ poId: BigInt(q.poId) });
    if (q.productionBatchId)
      filters.push({ productionBatchId: BigInt(q.productionBatchId) });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.inventoryTransaction.findMany({
        where,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.inventoryTransaction.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  /**
   * Menerapkan satu transaksi stok pada lot yang sudah dikunci: hitung saldo baru, konsumsi alokasi (untuk `pakai`),
   * tolak bila fisik < teralokasi, tulis baris transaksi (append-only), lalu perbarui saldo lot.
   */
  private async post(
    tx: DbTx,
    lotId: bigint,
    p: {
      txnType: string;
      delta: Prisma.Decimal;
      uom: string;
      poId?: bigint | null;
      productionBatchId?: bigint | null;
      evidenceDocId?: bigint | null;
      notes?: string | null;
      userId: bigint;
      toLocationId?: bigint | null;
    },
  ) {
    await this.lockLot(tx, lotId);
    const lot = await tx.inventoryBatch.findFirstOrThrow({
      where: { id: lotId },
    });
    const ref = { type: 'inventory_batches', id: String(lotId) };
    let allocated = lot.qtyAllocated;
    // pakai: alokasi PO yang bersangkutan terpakai lebih dulu (FIFO)
    if (p.txnType === 'pakai' && p.poId) {
      let remaining = p.delta.abs();
      const allocs = await tx.stockAllocation.findMany({
        where: {
          inventoryBatchId: lotId,
          status: 'aktif',
          deletedAt: null,
          poItem: { poId: p.poId },
        },
        orderBy: { id: 'asc' },
      });
      for (const a of allocs) {
        if (remaining.lte(0)) break;
        const use = Prisma.Decimal.min(a.qty, remaining);
        remaining = remaining.minus(use);
        allocated = allocated.minus(use);
        await tx.stockAllocation.update({
          where: { id: a.id },
          data: use.eq(a.qty)
            ? { status: 'dipakai' }
            : { qty: a.qty.minus(use) },
        });
      }
    }
    const onHand = lot.qtyOnHand.plus(p.delta);
    if (onHand.lt(0))
      throw err(
        'STOCK_INSUFFICIENT',
        `Stok fisik lot tidak cukup (tersedia ${lot.qtyOnHand.toString()}, diminta ${p.delta.abs().toString()}).`,
        ref,
      );
    if (onHand.lt(allocated))
      throw err(
        'STOCK_ALLOCATED',
        `Sisa stok (${onHand.toString()}) di bawah qty yang sudah dialokasikan (${allocated.toString()}); lepaskan alokasi lebih dulu.`,
        ref,
      );
    await tx.inventoryTransaction.create({
      data: {
        inventoryBatchId: lotId,
        txnDate: this.clock.now(),
        txnType: p.txnType,
        qty: p.delta,
        uom: p.uom,
        poId: p.poId ?? null,
        productionBatchId: p.productionBatchId ?? null,
        picUserId: p.userId,
        evidenceDocId: p.evidenceDocId ?? null,
        notes: p.notes ?? null,
        createdBy: p.userId,
      },
    });
    await tx.inventoryBatch.update({
      where: { id: lotId },
      data: {
        qtyOnHand: onHand,
        qtyAllocated: allocated,
        ...(p.toLocationId && { locationId: p.toLocationId }),
      },
    });
  }

  /**
   * Menerapkan selisih stock opname yang sudah disetujui sebagai transaksi `opname` (satu-satunya pembuat jenis ini).
   * Dipanggil dari persetujuan opname di dalam transaksi database yang sama.
   */
  async applyOpnameVariance(
    tx: DbTx,
    lotId: bigint,
    delta: Prisma.Decimal,
    userId: bigint,
    opnameId: bigint,
  ) {
    const lot = await tx.inventoryBatch.findFirstOrThrow({
      where: { id: lotId },
      select: { itemType: true, itemId: true },
    });
    const item = await this.itemInfo(tx, lot.itemType, lot.itemId);
    await this.post(tx, lotId, {
      txnType: 'opname',
      delta,
      uom: item?.uom ?? 'pcs',
      notes: `Stock opname #${opnameId}`,
      userId,
    });
  }

  async createTransaction(
    dto: CreateTransactionDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    const lotId = BigInt(dto.inventoryBatchId);
    await this.prisma.client.$transaction(async (tx) => {
      await this.lockLot(tx, lotId);
      const lot = await tx.inventoryBatch.findFirst({
        where: {
          AND: [
            { id: lotId },
            { deletedAt: null },
            this.lotWhere(ability, 'update'),
          ],
        },
      });
      if (!lot) return notFound('Lot');
      const ref = { type: 'inventory_batches', id: dto.inventoryBatchId };
      const item = await this.itemInfo(tx, lot.itemType, lot.itemId);
      if (!item) return notFound('Item persediaan');
      const type = dto.txnType;
      const sign = SIGN[type];
      const q = D(dto.qty);
      if (sign !== 'input' && q.lt(0))
        throw err(
          'QTY_MUST_BE_POSITIVE',
          'Qty harus positif; arah mutasi ditentukan jenis transaksi.',
          ref,
        );
      const delta = sign === 'input' ? q : sign === 0 ? D(0) : q.mul(sign);
      const today = this.clock.today();
      const expired = !!lot.expiryDate && lot.expiryDate <= today;

      if (
        (type === 'keluar' || type === 'pakai') &&
        lot.qualityStatus !== 'lulus'
      )
        throw err(
          'LOT_NOT_RELEASED',
          `Lot berstatus "${lot.qualityStatus}"; hanya lot yang lulus mutu yang dapat dikeluarkan atau dipakai.`,
          ref,
        );
      if ((type === 'keluar' || type === 'pakai') && expired)
        throw err(
          'LOT_EXPIRED',
          'Lot sudah melewati tanggal kedaluwarsa.',
          ref,
        );
      if (
        type === 'masuk' &&
        ['ditolak', 'kedaluwarsa'].includes(lot.qualityStatus)
      )
        throw err(
          'LOT_CLOSED',
          `Lot berstatus "${lot.qualityStatus}" tidak dapat menerima stok.`,
          ref,
        );
      if (type === 'kedaluwarsa' && lot.qualityStatus !== 'kedaluwarsa')
        throw err(
          'LOT_NOT_MARKED_EXPIRED',
          'Tandai lot kedaluwarsa lebih dulu sebelum menghapus stoknya.',
          ref,
        );
      if (type === 'penyesuaian' && (!dto.notes?.trim() || !dto.evidenceDocId))
        throw err(
          'ADJUSTMENT_NEEDS_EVIDENCE',
          'Penyesuaian wajib disertai alasan (catatan) dan dokumen bukti.',
          ref,
        );
      let productionBatchId: bigint | null = null;
      let poId = dto.poId ? BigInt(dto.poId) : null;
      if (type === 'pakai') {
        if (!dto.productionBatchId && !poId)
          throw err(
            'USAGE_NEEDS_TARGET',
            'Pemakaian bahan wajib mencatat Batch produksi atau PO tujuan.',
            ref,
          );
        if (dto.productionBatchId) {
          const pb = await tx.productionBatch.findFirst({
            where: { id: BigInt(dto.productionBatchId), deletedAt: null },
            select: {
              id: true,
              productionRecord: {
                select: { poItem: { select: { poId: true } } },
              },
            },
          });
          if (!pb)
            throw err(
              'BATCH_NOT_FOUND',
              'Batch produksi tidak ditemukan.',
              ref,
            );
          productionBatchId = pb.id;
          poId = poId ?? pb.productionRecord.poItem.poId;
        }
      }
      let toLocationId: bigint | null = null;
      let notes = dto.notes ?? null;
      if (type === 'pindah') {
        if (!dto.toLocationId)
          throw err('LOCATION_REQUIRED', 'Lokasi tujuan wajib diisi.', ref);
        toLocationId = BigInt(dto.toLocationId);
        if (toLocationId === lot.locationId)
          throw err(
            'LOCATION_SAME',
            'Lot sudah berada di lokasi tersebut.',
            ref,
          );
        await this.assertLocation(tx, toLocationId, ref);
        notes = [
          `Pindah lokasi ${lot.locationId ?? '-'} → ${toLocationId}`,
          notes,
        ]
          .filter(Boolean)
          .join('. ');
      }
      await this.assertRefs(tx, dto, ref);
      await this.post(tx, lotId, {
        txnType: type,
        delta,
        uom: item.uom,
        poId,
        productionBatchId,
        evidenceDocId: dto.evidenceDocId ? BigInt(dto.evidenceDocId) : null,
        notes,
        userId: user.id,
        toLocationId,
      });
      await this.activity.record(
        {
          entityType: 'inventory_batches',
          entityId: lotId,
          action: `inventory.${type}`,
          after: {
            qty: delta.toString(),
            poId,
            productionBatchId,
            by: user.id,
          },
        },
        tx,
      );
    });
    return this.getLot(lotId, ability);
  }

  // ---- transisi mutu lot ----

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.inventoryBatch.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!found) return notFound('Lot');
    await this.lockLot(tx, id);
    const lot = await tx.inventoryBatch.findFirstOrThrow({ where: { id } });
    const ctx: LotCtx = {
      lotId: id,
      expiryDate: lot.expiryDate
        ? lot.expiryDate.toISOString().slice(0, 10)
        : null,
      today: this.clock.today().toISOString().slice(0, 10),
      qtyAllocated: lot.qtyAllocated.toString(),
    };
    return {
      status: lot.qualityStatus as LotQuality,
      ctx,
      record: lot as unknown as Record<string, unknown>,
    };
  }

  async persistTransition(
    id: bigint,
    to: LotQuality,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    if (input.action === 'reject' && !input.note?.trim())
      throw err(
        'REJECT_NOTE_REQUIRED',
        'Penolakan lot wajib disertai alasan.',
        {
          type: 'inventory_batches',
          id: String(id),
        },
      );
    return tx.inventoryBatch.update({
      where: { id },
      data: { qualityStatus: to },
    });
  }

  // ---- alokasi ----

  private allocWhere(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'StockAllocation',
    ) as Prisma.StockAllocationWhereInput;
  }

  async listAllocations(q: ListAllocationsDto, ability: AppAbility) {
    const filters: Prisma.StockAllocationWhereInput[] = [
      this.allocWhere(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.inventoryBatchId)
      filters.push({ inventoryBatchId: BigInt(q.inventoryBatchId) });
    if (q.poItemId) filters.push({ poItemId: BigInt(q.poItemId) });
    if (q.status) filters.push({ status: q.status });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.stockAllocation.findMany({
        where,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.stockAllocation.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async getAllocation(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.stockAllocation.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.allocWhere(ability, 'read')],
      },
    });
    if (!row) return notFound('Alokasi');
    return row;
  }

  /** Alokasi hanya dari lot lulus mutu dan belum kedaluwarsa, sebesar sisa tersedia (FR-IN-02/04). */
  async allocate(
    dto: CreateAllocationDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    const id = await this.prisma.client.$transaction(async (tx) => {
      const lotId = BigInt(dto.inventoryBatchId);
      await this.lockLot(tx, lotId);
      const lot = await tx.inventoryBatch.findFirst({
        where: { id: lotId, deletedAt: null },
      });
      if (!lot) return notFound('Lot');
      const ref = { type: 'inventory_batches', id: dto.inventoryBatchId };
      if (lot.qualityStatus !== 'lulus')
        throw err(
          'LOT_NOT_RELEASED',
          `Lot berstatus "${lot.qualityStatus}" tidak dapat dialokasikan; hanya lot yang lulus mutu.`,
          ref,
        );
      if (lot.expiryDate && lot.expiryDate <= this.clock.today())
        throw err(
          'LOT_EXPIRED',
          'Lot sudah melewati tanggal kedaluwarsa.',
          ref,
        );
      const item = await tx.purchaseOrderItem.findFirst({
        where: { id: BigInt(dto.poItemId), deletedAt: null },
        include: { po: { select: { status: true } } },
      });
      if (!item) return notFound('Item PO');
      if (item.po.status !== 'aktif')
        throw err(
          'PO_NOT_ACTIVE',
          `PO berstatus "${item.po.status}"; stok hanya dialokasikan ke PO aktif.`,
          { type: 'purchase_order_items', id: dto.poItemId },
        );
      const q = D(dto.qty);
      const available = lot.qtyOnHand.minus(lot.qtyAllocated);
      if (q.gt(available))
        throw err(
          'STOCK_INSUFFICIENT',
          `Stok tersedia lot ${available.toString()}, diminta ${q.toString()}.`,
          ref,
        );
      const created = await tx.stockAllocation.create({
        data: {
          inventoryBatchId: lotId,
          poItemId: item.id,
          qty: q,
          status: 'aktif',
        },
      });
      await tx.inventoryBatch.update({
        where: { id: lotId },
        data: { qtyAllocated: lot.qtyAllocated.plus(q) },
      });
      await this.activity.record(
        {
          entityType: 'inventory_batches',
          entityId: lotId,
          action: 'inventory.allocated',
          after: {
            allocationId: created.id,
            poItemId: item.id,
            qty: dto.qty,
            by: user.id,
          },
        },
        tx,
      );
      return created.id;
    });
    return this.getAllocation(id, ability);
  }

  async release(id: bigint, user: AuthUser, ability: AppAbility) {
    await this.prisma.client.$transaction(async (tx) => {
      const a = await tx.stockAllocation.findFirst({
        where: {
          AND: [
            { id },
            { deletedAt: null },
            this.allocWhere(ability, 'update'),
          ],
        },
      });
      if (!a) return notFound('Alokasi');
      await this.lockLot(tx, a.inventoryBatchId);
      const cur = await tx.stockAllocation.findFirstOrThrow({ where: { id } });
      if (cur.status !== 'aktif')
        throw err(
          'ALLOCATION_NOT_ACTIVE',
          `Alokasi berstatus "${cur.status}" tidak dapat dilepas.`,
          { type: 'stock_allocations', id: String(id) },
        );
      const lot = await tx.inventoryBatch.findFirstOrThrow({
        where: { id: cur.inventoryBatchId },
      });
      await tx.stockAllocation.update({
        where: { id },
        data: { status: 'dilepas' },
      });
      await tx.inventoryBatch.update({
        where: { id: lot.id },
        data: { qtyAllocated: lot.qtyAllocated.minus(cur.qty) },
      });
      await this.activity.record(
        {
          entityType: 'inventory_batches',
          entityId: lot.id,
          action: 'inventory.allocation_released',
          after: { allocationId: id, qty: cur.qty.toString(), by: user.id },
        },
        tx,
      );
    });
    return this.getAllocation(id, ability);
  }
}
