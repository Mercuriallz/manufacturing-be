import { Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { notFound } from '../../common/http/ids';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../../common/settings/settings.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import { err } from '../finance/finance.util';
import { ReplaceBomDto } from './planning.dto';
import { StockService } from './stock.service';

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
const ZERO = D(0);

export type MaterialStatus =
  | 'siap_digunakan'
  | 'tersedia'
  | 'menunggu_penerimaan'
  | 'tidak_cukup'
  | 'perlu_pembelian';

/** Urutan keparahan: status keseluruhan PO item = yang terburuk dari semua baris BOM. */
const SEVERITY: MaterialStatus[] = [
  'siap_digunakan',
  'tersedia',
  'menunggu_penerimaan',
  'tidak_cukup',
  'perlu_pembelian',
];

/** PR yang barangnya sudah dipastikan datang (disetujui/dipesan) vs yang masih berupa usulan (draft/diajukan). */
const PR_COMMITTED = ['disetujui', 'dipesan'];
const PR_OPEN = ['draft', 'diajukan'];

/**
 * BOM per produk dan perbandingan kebutuhan vs stok per PO (FR-IN-05), serta peringatan stok (FR-IN-07).
 * Semua angka dihitung sistem dari lot, alokasi, dan Purchase Request; tidak ada yang diketik pengguna.
 */
@Injectable()
export class PlanningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly stock: StockService,
  ) {}

  // ---- BOM ----

  /** Filter scope dari ability; tanpa ability (job sistem) tidak ada pembatasan. */
  private scope<T>(ability: AppAbility | undefined, subject: string): T {
    return (ability ? accessibleWhere(ability, 'read', subject) : {}) as T;
  }

  private productWhere(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'Product',
    ) as Prisma.ProductWhereInput;
  }

  async getBom(productId: bigint, ability: AppAbility) {
    const product = await this.prisma.client.product.findFirst({
      where: {
        AND: [
          { id: productId },
          { deletedAt: null },
          this.productWhere(ability, 'read'),
        ],
      },
      select: { id: true },
    });
    if (!product) return notFound('Produk');
    return this.presentBom(this.prisma.client, productId);
  }

  private async presentBom(tx: DbTx | PrismaService['client'], id: bigint) {
    const rows = await tx.productBom.findMany({
      where: { productId: id, deletedAt: null },
      orderBy: { id: 'asc' },
    });
    const items = await this.stock.itemsFor(rows);
    return {
      productId: id,
      lines: rows.map((r) => {
        const it = items.get(`${r.itemType}:${r.itemId}`);
        return {
          id: r.id,
          itemType: r.itemType,
          itemId: r.itemId,
          qtyPerUnit: r.qtyPerUnit.toString(),
          uom: r.uom,
          item: it
            ? { id: it.id, code: it.code, name: it.name, uom: it.uom }
            : { id: r.itemId, code: '?', name: '(item dihapus)', uom: '' },
        };
      }),
    };
  }

  /**
   * Mengganti seluruh BOM. Item harus ada, tidak boleh ganda, dan satuan harus sama dengan satuan master
   * (kemasan selalu `pcs`), supaya perbandingan dengan stok tidak perlu konversi satuan.
   */
  async replaceBom(
    productId: bigint,
    dto: ReplaceBomDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: {
          AND: [
            { id: productId },
            { deletedAt: null },
            this.productWhere(ability, 'update'),
          ],
        },
        select: { id: true },
      });
      if (!product) return notFound('Produk');
      const ref = { type: 'products', id: String(productId) };
      const seen = new Set<string>();
      for (const l of dto.lines) {
        const key = `${l.itemType}:${l.itemId}`;
        if (seen.has(key))
          throw err(
            'BOM_DUPLICATE_ITEM',
            'Satu bahan/kemasan hanya boleh muncul sekali dalam BOM.',
            ref,
          );
        seen.add(key);
        const item = await this.stock.itemInfo(
          tx,
          l.itemType,
          BigInt(l.itemId),
        );
        if (!item)
          throw err(
            'BOM_ITEM_NOT_FOUND',
            'Bahan baku atau kemasan pada BOM tidak ditemukan.',
            { type: l.itemType, id: l.itemId },
          );
        if (item.uom !== l.uom)
          throw err(
            'BOM_UOM_MISMATCH',
            `Satuan ${item.code} adalah "${item.uom}", bukan "${l.uom}".`,
            { type: l.itemType, id: l.itemId },
          );
      }
      const before = await this.presentBom(tx, productId);
      const now = this.clock.now();
      await tx.productBom.updateMany({
        where: { productId, deletedAt: null },
        data: { deletedAt: now, updatedBy: user.id },
      });
      if (dto.lines.length)
        await tx.productBom.createMany({
          data: dto.lines.map((l) => ({
            productId,
            itemType: l.itemType,
            itemId: BigInt(l.itemId),
            qtyPerUnit: D(l.qtyPerUnit),
            uom: l.uom,
            createdBy: user.id,
          })),
        });
      await this.activity.record(
        {
          entityType: 'products',
          entityId: productId,
          action: 'product.bom_replaced',
          before: {
            lines: before.lines.map((l) => ({
              itemType: l.itemType,
              itemId: l.itemId,
              qtyPerUnit: l.qtyPerUnit,
            })),
          },
          after: { lines: dto.lines, by: user.id },
        },
        tx,
      );
      return this.presentBom(tx, productId);
    });
  }

  // ---- material check ----

  /**
   * Kebutuhan = qty BOM × qty PO − yang sudah terpakai dari alokasi PO item ini.
   * - `siap_digunakan`: alokasi ke PO item ini sudah menutup kebutuhan.
   * - `tersedia`: alokasi + stok bebas (lot lulus, belum kedaluwarsa) menutup kebutuhan; tinggal dialokasikan.
   * - `menunggu_penerimaan`: kurang, tetapi Purchase Request yang disetujui/dipesan menutup kekurangannya.
   * - `tidak_cukup`: kurang, dan sudah ada usulan PR (draft/diajukan) yang belum final.
   * - `perlu_pembelian`: kurang dan belum ada PR sama sekali; sistem menawarkan PR untuk kekurangannya.
   */
  async allocationTargets(lotId: bigint, ability: AppAbility) {
    const c = this.prisma.client;
    const lot = await c.inventoryBatch.findFirst({
      where: {
        AND: [
          { id: lotId, deletedAt: null },
          this.scope<Prisma.InventoryBatchWhereInput>(
            ability,
            'InventoryBatch',
          ),
        ],
      },
      select: { itemType: true, itemId: true },
    });
    if (!lot) return notFound('Lot');
    const boms = await c.productBom.findMany({
      where: { itemType: lot.itemType, itemId: lot.itemId, deletedAt: null },
      select: { productId: true, qtyPerUnit: true },
    });
    if (!boms.length) return { items: [] };
    const perUnit = new Map(boms.map((b) => [b.productId, b.qtyPerUnit]));
    const items = await c.purchaseOrderItem.findMany({
      where: {
        deletedAt: null,
        productId: { in: [...perUnit.keys()] },
        po: {
          AND: [
            { deletedAt: null, status: 'aktif' },
            this.scope<Prisma.PurchaseOrderWhereInput>(
              ability,
              'PurchaseOrder',
            ),
          ],
        },
      },
      include: {
        po: { select: { id: true, poNo: true } },
        product: { select: { id: true, productCode: true, name: true } },
      },
      orderBy: { id: 'asc' },
      take: 200,
    });
    const allocs = await c.stockAllocation.findMany({
      where: {
        deletedAt: null,
        status: 'aktif',
        poItemId: { in: items.map((i) => i.id) },
        inventoryBatch: {
          itemType: lot.itemType,
          itemId: lot.itemId,
          deletedAt: null,
        },
      },
      select: { poItemId: true, qty: true },
    });
    const done = new Map<string, Prisma.Decimal>();
    for (const a of allocs)
      done.set(
        String(a.poItemId),
        (done.get(String(a.poItemId)) ?? new Prisma.Decimal(0)).plus(a.qty),
      );
    return {
      items: items.map((i) => {
        const required = (perUnit.get(i.productId) as Prisma.Decimal).mul(
          i.qtyOrdered,
        );
        const allocated = done.get(String(i.id)) ?? new Prisma.Decimal(0);
        const remaining = Prisma.Decimal.max(
          required.minus(allocated),
          new Prisma.Decimal(0),
        );
        return {
          poItemId: i.id,
          po: i.po,
          product: i.product,
          qtyOrdered: i.qtyOrdered.toString(),
          uom: i.uom,
          required: required.toString(),
          allocated: allocated.toString(),
          remaining: remaining.toString(),
        };
      }),
    };
  }

  async materialCheck(poItemId: bigint, ability?: AppAbility) {
    const c = this.prisma.client;
    const item = await c.purchaseOrderItem.findFirst({
      where: {
        id: poItemId,
        deletedAt: null,
        po: {
          AND: [
            { deletedAt: null },
            this.scope<Prisma.PurchaseOrderWhereInput>(
              ability,
              'PurchaseOrder',
            ),
          ],
        },
      },
      include: {
        po: { select: { id: true, poNo: true, status: true } },
        product: { select: { id: true, productCode: true, name: true } },
      },
    });
    if (!item) return notFound('Item PO');
    const bom = await c.productBom.findMany({
      where: { productId: item.productId, deletedAt: null },
      orderBy: { id: 'asc' },
    });
    const base = {
      poItemId: item.id,
      po: item.po,
      product: item.product,
      qtyOrdered: item.qtyOrdered.toString(),
    };
    if (!bom.length)
      return {
        ...base,
        status: 'bom_belum_ada' as const,
        lines: [],
        suggestedPurchaseRequest: null,
      };
    const names = await this.stock.itemsFor(bom);
    const today = this.clock.today();
    const lines = [];
    for (const b of bom) {
      const [lots, allocs, prItems] = await Promise.all([
        c.inventoryBatch.findMany({
          where: {
            itemType: b.itemType,
            itemId: b.itemId,
            deletedAt: null,
            qtyOnHand: { gt: 0 },
          },
          select: {
            qtyOnHand: true,
            qtyAllocated: true,
            qualityStatus: true,
            expiryDate: true,
          },
        }),
        c.stockAllocation.findMany({
          where: {
            poItemId,
            deletedAt: null,
            status: { in: ['aktif', 'dipakai'] },
            inventoryBatch: { itemType: b.itemType, itemId: b.itemId },
          },
          select: { qty: true, status: true },
        }),
        c.purchaseRequestItem.findMany({
          where: {
            itemType: b.itemType,
            itemId: b.itemId,
            deletedAt: null,
            purchaseRequest: {
              poItemId,
              deletedAt: null,
              status: { in: [...PR_COMMITTED, ...PR_OPEN] },
            },
          },
          select: { qty: true, purchaseRequest: { select: { status: true } } },
        }),
      ]);
      const sum = (xs: Prisma.Decimal[]) =>
        xs.reduce((a, x) => a.plus(x), ZERO);
      const physical = sum(lots.map((l) => l.qtyOnHand));
      const free = sum(
        lots
          .filter(
            (l) =>
              l.qualityStatus === 'lulus' &&
              !(l.expiryDate && l.expiryDate <= today),
          )
          .map((l) => Prisma.Decimal.max(l.qtyOnHand.minus(l.qtyAllocated), 0)),
      );
      const quarantine = sum(
        lots
          .filter((l) => l.qualityStatus === 'karantina')
          .map((l) => l.qtyOnHand),
      );
      const allocated = sum(
        allocs.filter((a) => a.status === 'aktif').map((a) => a.qty),
      );
      const used = sum(
        allocs.filter((a) => a.status === 'dipakai').map((a) => a.qty),
      );
      const ordered = sum(
        prItems
          .filter((p) => PR_COMMITTED.includes(p.purchaseRequest.status))
          .map((p) => p.qty),
      );
      const proposed = sum(
        prItems
          .filter((p) => PR_OPEN.includes(p.purchaseRequest.status))
          .map((p) => p.qty),
      );
      const required = b.qtyPerUnit.mul(item.qtyOrdered);
      const need = Prisma.Decimal.max(required.minus(used), 0);
      const shortage = Prisma.Decimal.max(need.minus(allocated).minus(free), 0);
      let status: MaterialStatus;
      if (need.eq(0) || allocated.gte(need)) status = 'siap_digunakan';
      else if (shortage.eq(0)) status = 'tersedia';
      else if (ordered.gte(shortage)) status = 'menunggu_penerimaan';
      else if (proposed.gt(0)) status = 'tidak_cukup';
      else status = 'perlu_pembelian';
      const it = names.get(`${b.itemType}:${b.itemId}`);
      lines.push({
        itemType: b.itemType,
        itemId: b.itemId,
        item: it
          ? { id: it.id, code: it.code, name: it.name, uom: it.uom }
          : { id: b.itemId, code: '?', name: '(item dihapus)', uom: '' },
        qtyPerUnit: b.qtyPerUnit.toString(),
        required: required.toString(),
        used: used.toString(),
        physical: physical.toString(),
        allocatedToItem: allocated.toString(),
        freeAvailable: free.toString(),
        quarantine: quarantine.toString(),
        onOrder: ordered.toString(),
        proposed: proposed.toString(),
        shortage: shortage.toString(),
        status,
        /** Hanya bila belum ada PR sama sekali: sisa kekurangan setelah memperhitungkan yang sudah dipesan. */
        suggestedQty:
          status === 'perlu_pembelian'
            ? shortage.minus(ordered).toString()
            : null,
      });
    }
    const status = lines.reduce<MaterialStatus>(
      (worst, l) =>
        SEVERITY.indexOf(l.status) > SEVERITY.indexOf(worst) ? l.status : worst,
      'siap_digunakan',
    );
    const toBuy = lines.filter((l) => l.suggestedQty !== null);
    return {
      ...base,
      status,
      lines,
      suggestedPurchaseRequest: toBuy.length
        ? {
            poItemId: item.id,
            items: toBuy.map((l) => ({
              itemType: l.itemType,
              itemId: l.itemId,
              qty: l.suggestedQty as string,
            })),
          }
        : null,
    };
  }

  // ---- peringatan (FR-IN-07) ----

  async alerts(type: string | undefined, ability?: AppAbility) {
    const [expiryDays, horizonDays] = await Promise.all([
      this.settings.get<number>('inventory.expiry_warning_days', 30),
      this.settings.get<number>('inventory.plan_horizon_days', 30),
    ]);
    const today = this.clock.today();
    const plus = (d: number) => {
      const x = new Date(today);
      x.setUTCDate(x.getUTCDate() + d);
      return x;
    };
    const want = (t: string) => !type || type === t;
    const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    const alerts: {
      type: string;
      severity: 'peringatan' | 'kritis';
      message: string;
      ref: { type: string; id: string };
      detail: Record<string, string | null>;
    }[] = [];
    const lotWhere = this.scope<Prisma.InventoryBatchWhereInput>(
      ability,
      'InventoryBatch',
    );
    const c = this.prisma.client;

    if (want('expiring_soon') || want('expired_with_stock')) {
      const lots = await c.inventoryBatch.findMany({
        where: {
          AND: [
            lotWhere,
            { deletedAt: null, qtyOnHand: { gt: 0 } },
            { expiryDate: { lte: plus(expiryDays) } },
            { qualityStatus: { not: 'ditolak' } },
          ],
        },
        orderBy: { expiryDate: 'asc' },
      });
      const names = await this.stock.itemsFor(lots);
      for (const l of lots) {
        const it = names.get(`${l.itemType}:${l.itemId}`);
        const label = `${it?.code ?? '?'} lot ${l.supplierLotNo ?? l.id}`;
        const expired = !!l.expiryDate && l.expiryDate <= today;
        if (expired && want('expired_with_stock'))
          alerts.push({
            type: 'expired_with_stock',
            severity: 'kritis',
            message: `${label} sudah kedaluwarsa (${iso(l.expiryDate)}) tetapi masih bersaldo ${l.qtyOnHand.toString()}.`,
            ref: { type: 'inventory_batches', id: String(l.id) },
            detail: {
              expiryDate: iso(l.expiryDate),
              qtyOnHand: l.qtyOnHand.toString(),
            },
          });
        if (!expired && want('expiring_soon'))
          alerts.push({
            type: 'expiring_soon',
            severity: 'peringatan',
            message: `${label} kedaluwarsa ${iso(l.expiryDate)} (dalam ${expiryDays} hari).`,
            ref: { type: 'inventory_batches', id: String(l.id) },
            detail: {
              expiryDate: iso(l.expiryDate),
              qtyOnHand: l.qtyOnHand.toString(),
            },
          });
      }
    }

    if (want('below_min')) {
      for (const itemType of ['raw_material', 'packaging'] as const) {
        const items =
          itemType === 'raw_material'
            ? await c.rawMaterial.findMany({
                where: { deletedAt: null, minStock: { not: null } },
                select: { id: true, code: true, name: true, minStock: true },
              })
            : await c.packagingItem.findMany({
                where: { deletedAt: null, minStock: { not: null } },
                select: { id: true, code: true, name: true, minStock: true },
              });
        if (!items.length) continue;
        const lots = await c.inventoryBatch.findMany({
          where: {
            AND: [
              lotWhere,
              {
                deletedAt: null,
                itemType,
                itemId: { in: items.map((i) => i.id) },
                qualityStatus: 'lulus',
              },
            ],
          },
          select: {
            itemId: true,
            qtyOnHand: true,
            qtyAllocated: true,
            expiryDate: true,
          },
        });
        for (const i of items) {
          const avail = lots
            .filter(
              (l) =>
                l.itemId === i.id && !(l.expiryDate && l.expiryDate <= today),
            )
            .reduce((a, l) => a.plus(l.qtyOnHand.minus(l.qtyAllocated)), ZERO);
          if (avail.lt(i.minStock as Prisma.Decimal))
            alerts.push({
              type: 'below_min',
              severity: avail.lte(0) ? 'kritis' : 'peringatan',
              message: `${i.code} ${i.name}: stok tersedia ${avail.toString()} di bawah minimum ${(i.minStock as Prisma.Decimal).toString()}.`,
              ref: { type: itemType, id: String(i.id) },
              detail: {
                available: avail.toString(),
                minStock: (i.minStock as Prisma.Decimal).toString(),
              },
            });
        }
      }
    }

    if (want('unused_special_packaging')) {
      const specials = await c.packagingItem.findMany({
        where: { deletedAt: null, isClientSpecific: true },
        select: { id: true, code: true, name: true, productId: true },
      });
      for (const p of specials) {
        const lots = await c.inventoryBatch.findMany({
          where: {
            AND: [
              lotWhere,
              {
                deletedAt: null,
                itemType: 'packaging',
                itemId: p.id,
                qtyOnHand: { gt: 0 },
              },
            ],
          },
          select: { qtyOnHand: true },
        });
        if (!lots.length) continue;
        const demand = await c.purchaseOrderItem.count({
          where: {
            deletedAt: null,
            productId: p.productId as bigint,
            po: { status: 'aktif', deletedAt: null },
            status: { notIn: ['diserahkan'] },
          },
        });
        if (demand === 0) {
          const qty = lots.reduce((a, l) => a.plus(l.qtyOnHand), ZERO);
          alerts.push({
            type: 'unused_special_packaging',
            severity: 'peringatan',
            message: `Kemasan khusus ${p.code} ${p.name} bersaldo ${qty.toString()} tetapi tidak ada PO aktif yang membutuhkannya.`,
            ref: { type: 'packaging', id: String(p.id) },
            detail: { qtyOnHand: qty.toString() },
          });
        }
      }
    }

    if (want('insufficient_for_plan')) {
      const items = await c.purchaseOrderItem.findMany({
        where: {
          deletedAt: null,
          status: 'menunggu',
          plannedProductionDate: { not: null, lte: plus(horizonDays) },
          po: {
            AND: [
              { status: 'aktif', deletedAt: null },
              this.scope<Prisma.PurchaseOrderWhereInput>(
                ability,
                'PurchaseOrder',
              ),
            ],
          },
        },
        select: {
          id: true,
          plannedProductionDate: true,
          po: { select: { poNo: true } },
        },
        orderBy: { plannedProductionDate: 'asc' },
        take: 200,
      });
      for (const it of items) {
        const mc = await this.materialCheck(it.id, ability);
        if (mc.status === 'perlu_pembelian' || mc.status === 'tidak_cukup')
          alerts.push({
            type: 'insufficient_for_plan',
            severity: mc.status === 'perlu_pembelian' ? 'kritis' : 'peringatan',
            message: `${it.po.poNo}: bahan/kemasan belum cukup untuk rencana produksi ${iso(it.plannedProductionDate)} (${mc.status.replace('_', ' ')}).`,
            ref: { type: 'purchase_order_items', id: String(it.id) },
            detail: {
              plannedProductionDate: iso(it.plannedProductionDate),
              materialStatus: mc.status,
            },
          });
      }
    }
    return { generatedAt: this.clock.now().toISOString(), alerts };
  }
}
