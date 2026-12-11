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
import { ApprovalsService } from '../approvals/approvals.service';
import { day, err, notify } from '../finance/finance.util';
import {
  CreateStockOpnameDto,
  ListStockOpnamesDto,
  RecordCountsDto,
} from './planning.dto';
import { StockService } from './stock.service';
import {
  OpnameApprovalStatus,
  StockOpnameCtx,
  StockOpnameStatus,
} from './stock-opname.state';

const include = {
  location: { select: { id: true, code: true, name: true } },
  approvalRequest: { select: { id: true, status: true, currentStep: true } },
  stockOpnameLinesByStockOpname: {
    where: { deletedAt: null },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.StockOpnameInclude;
type Row = Prisma.StockOpnameGetPayload<{ include: typeof include }>;

/**
 * Stock opname (FR-IN-06, BR-17): saldo sistem di-snapshot per lot, hasil hitung dicatat, selisih dihitung sistem.
 * Saldo hanya berubah setelah persetujuan, lewat transaksi `opname` pada `StockService`.
 */
@Injectable()
export class StockOpnamesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly approvals: ApprovalsService,
    private readonly stock: StockService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'StockOpname',
    ) as Prisma.StockOpnameWhereInput;
  }

  private async present(row: Row) {
    const {
      stockOpnameLinesByStockOpname: lines,
      approvalRequest,
      ...rest
    } = row;
    const lots = await this.prisma.client.inventoryBatch.findMany({
      where: { id: { in: lines.map((l) => l.inventoryBatchId) } },
      select: {
        id: true,
        itemType: true,
        itemId: true,
        supplierLotNo: true,
        qtyOnHand: true,
      },
    });
    const names = await this.stock.itemsFor(lots);
    const lotById = new Map(lots.map((l) => [l.id, l]));
    return {
      ...rest,
      approval: approvalRequest,
      lines: lines.map((l) => {
        const lot = lotById.get(l.inventoryBatchId);
        const it = lot && names.get(`${lot.itemType}:${lot.itemId}`);
        return {
          id: l.id,
          inventoryBatchId: l.inventoryBatchId,
          supplierLotNo: lot?.supplierLotNo ?? null,
          item: it
            ? { id: it.id, code: it.code, name: it.name, uom: it.uom }
            : null,
          qtySystem: l.qtySystem.toString(),
          qtyCounted: l.qtyCounted?.toString() ?? null,
          variance: l.variance?.toString() ?? null,
        };
      }),
    };
  }

  async list(q: ListStockOpnamesDto, ability: AppAbility) {
    const filters: Prisma.StockOpnameWhereInput[] = [
      this.where(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.status) filters.push({ status: q.status });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.stockOpname.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.stockOpname.count({ where }),
    ]);
    return paginated(
      await Promise.all(rows.map((r) => this.present(r))),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.stockOpname.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.where(ability, 'read')],
      },
      include,
    });
    if (!row) return notFound('Stock opname');
    return this.present(row);
  }

  /** Snapshot semua lot bersaldo (di lokasi terpilih) yang belum ikut opname lain yang sedang berjalan. */
  async create(dto: CreateStockOpnameDto, user: AuthUser, ability: AppAbility) {
    const id = await this.prisma.client.$transaction(async (tx) => {
      const date = day(dto.opnameDate);
      const ref = { type: 'stock_opname', id: '0' };
      if (date > this.clock.today())
        throw err(
          'OPNAME_DATE_IN_FUTURE',
          'Tanggal opname tidak boleh di masa depan.',
          ref,
        );
      const locationId = dto.locationId ? BigInt(dto.locationId) : null;
      if (locationId) {
        const loc = await tx.inventoryLocation.findFirst({
          where: { id: locationId, deletedAt: null },
          select: { id: true },
        });
        if (!loc)
          throw err(
            'LOCATION_NOT_FOUND',
            'Lokasi penyimpanan tidak ditemukan.',
            ref,
          );
      }
      const lots = await tx.inventoryBatch.findMany({
        where: {
          AND: [
            accessibleWhere(
              ability,
              'read',
              'InventoryBatch',
            ) as Prisma.InventoryBatchWhereInput,
            {
              deletedAt: null,
              qtyOnHand: { gt: 0 },
              ...(locationId && { locationId }),
            },
          ],
        },
        select: { id: true, qtyOnHand: true },
        orderBy: { id: 'asc' },
      });
      if (!lots.length)
        throw err(
          'OPNAME_NO_LOTS',
          'Tidak ada lot bersaldo yang dapat dihitung pada lokasi ini.',
          ref,
        );
      const busy = await tx.stockOpnameLine.count({
        where: {
          deletedAt: null,
          inventoryBatchId: { in: lots.map((l) => l.id) },
          stockOpname: {
            deletedAt: null,
            status: { in: ['draft', 'dihitung'] },
          },
        },
      });
      if (busy)
        throw err(
          'OPNAME_LOT_IN_PROGRESS',
          `${busy} lot sudah ikut stock opname lain yang belum selesai.`,
          ref,
        );
      const row = await tx.stockOpname.create({
        data: {
          opnameDate: date,
          locationId,
          status: 'draft',
          createdBy: user.id,
          stockOpnameLinesByStockOpname: {
            create: lots.map((l) => ({
              inventoryBatchId: l.id,
              qtySystem: l.qtyOnHand,
              createdBy: user.id,
            })),
          },
        },
      });
      await this.activity.record(
        {
          entityType: 'stock_opname',
          entityId: row.id,
          action: 'stock_opname.created',
          after: { locationId, lots: lots.length, by: user.id },
        },
        tx,
      );
      return row.id;
    });
    return this.get(id, ability);
  }

  /** Mencatat hasil hitung per baris. Hanya saat draft; selisih = hasil hitung − saldo sistem (dihitung sistem). */
  async recordCounts(
    id: bigint,
    dto: RecordCountsDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM stock_opname WHERE id = ${id} FOR UPDATE`;
      const op = await tx.stockOpname.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!op) return notFound('Stock opname');
      const ref = { type: 'stock_opname', id: String(id) };
      if (op.status !== 'draft')
        throw err(
          'OPNAME_NOT_EDITABLE',
          'Hasil hitung hanya dapat diubah saat opname berstatus draft.',
          ref,
        );
      for (const c of dto.counts) {
        const line = await tx.stockOpnameLine.findFirst({
          where: {
            id: BigInt(c.lineId),
            stockOpnameId: id,
            deletedAt: null,
          },
        });
        if (!line)
          throw err(
            'OPNAME_LINE_NOT_FOUND',
            'Baris opname tidak ditemukan pada opname ini.',
            { type: 'stock_opname_lines', id: c.lineId },
          );
        const counted = new Prisma.Decimal(c.qtyCounted);
        await tx.stockOpnameLine.update({
          where: { id: line.id },
          data: {
            qtyCounted: counted,
            variance: counted.minus(line.qtySystem),
            updatedBy: user.id,
          },
        });
      }
      await this.activity.record(
        {
          entityType: 'stock_opname',
          entityId: id,
          action: 'stock_opname.counts_recorded',
          after: { lines: dto.counts.length, by: user.id },
        },
        tx,
      );
    });
    return this.get(id, ability);
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.stockOpname.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!found) return notFound('Stock opname');
    await tx.$queryRaw`SELECT id FROM stock_opname WHERE id = ${id} FOR UPDATE`;
    const op = await tx.stockOpname.findFirstOrThrow({
      where: { id },
      include: {
        approvalRequest: { select: { status: true } },
        stockOpnameLinesByStockOpname: { where: { deletedAt: null } },
      },
    });
    const lines = op.stockOpnameLinesByStockOpname;
    const lots = await tx.inventoryBatch.findMany({
      where: { id: { in: lines.map((l) => l.inventoryBatchId) } },
      select: { id: true, qtyOnHand: true, qtyAllocated: true },
    });
    const lot = new Map(lots.map((l) => [l.id, l]));
    let stale = 0;
    const below: string[] = [];
    for (const l of lines) {
      const cur = lot.get(l.inventoryBatchId);
      if (!cur) continue;
      if (!cur.qtyOnHand.eq(l.qtySystem)) stale++;
      if (l.qtyCounted && l.qtyCounted.lt(cur.qtyAllocated))
        below.push(String(l.inventoryBatchId));
    }
    const ctx: StockOpnameCtx = {
      opnameId: id,
      lineCount: lines.length,
      uncounted: lines.filter((l) => l.qtyCounted === null).length,
      staleLines: stale,
      belowAllocated: below,
      approvalStatus: (op.approvalRequest?.status ??
        null) as OpnameApprovalStatus,
    };
    return {
      status: op.status as StockOpnameStatus,
      ctx,
      record: op as unknown as Record<string, unknown>,
    };
  }

  async persistTransition(
    id: bigint,
    to: StockOpnameStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const { action, note, user } = input;
    const key = { entityType: 'stock_opname', entityId: id };
    const ref = { type: 'stock_opname', id: String(id) };
    const data: Prisma.StockOpnameUncheckedUpdateInput = {
      status: to,
      updatedBy: user.id,
    };
    switch (action) {
      case 'complete_count': {
        const req = await this.approvals.submit(tx, {
          transactionType: 'stock_opname',
          ...key,
          proposerId: user.id,
        });
        data.approvalRequestId = req.id;
        await notify(
          tx,
          this.clock,
          { role: 'DIR' },
          { type: 'stock_opname', id },
          'Hasil stock opname menunggu persetujuan penyesuaian.',
        );
        break;
      }
      case 'approve': {
        const { outcome } = await this.approvals.decide(tx, {
          ...key,
          decision: 'setuju',
          notes: note?.trim(),
          user,
        });
        if (outcome !== 'approved')
          throw err(
            'APPROVAL_STEP_PENDING',
            'Persetujuan stock opname belum final.',
            ref,
          );
        const lines = await tx.stockOpnameLine.findMany({
          where: { stockOpnameId: id, deletedAt: null },
          orderBy: { id: 'asc' },
        });
        for (const l of lines) {
          if (!l.variance || l.variance.eq(0)) continue;
          await this.stock.applyOpnameVariance(
            tx,
            l.inventoryBatchId,
            l.variance,
            user.id,
            id,
          );
        }
        break;
      }
      case 'reject': {
        const n = note?.trim();
        if (!n)
          throw err(
            'NOTE_REQUIRED',
            'Catatan wajib diisi untuk penolakan.',
            ref,
          );
        await this.approvals.decide(tx, {
          ...key,
          decision: 'tolak',
          notes: n,
          user,
        });
        // saldo sistem diperbarui supaya hitung ulang memakai angka terbaru; hasil hitung dipertahankan
        const lines = await tx.stockOpnameLine.findMany({
          where: { stockOpnameId: id, deletedAt: null },
        });
        for (const l of lines) {
          const lot = await tx.inventoryBatch.findFirstOrThrow({
            where: { id: l.inventoryBatchId },
            select: { qtyOnHand: true },
          });
          await tx.stockOpnameLine.update({
            where: { id: l.id },
            data: {
              qtySystem: lot.qtyOnHand,
              variance: l.qtyCounted ? l.qtyCounted.minus(lot.qtyOnHand) : null,
            },
          });
        }
        break;
      }
      default:
        break;
    }
    return tx.stockOpname.update({ where: { id }, data });
  }
}
