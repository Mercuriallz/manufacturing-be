import { ForbiddenException, Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../../common/settings/settings.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import { ApprovalsService } from '../approvals/approvals.service';
import {
  AddItemDto,
  CreatePoDto,
  CreateStageDto,
  ListPoDto,
  UpdateItemDto,
  UpdatePoDto,
} from './purchase-orders.dto';
import {
  ITEM_PO_TYPES,
  PoCtx,
  PoStatus,
  PoType,
} from './purchase-orders.state';

const D = Prisma.Decimal;
const ZERO = new D(0);
const day = (s?: string | null) =>
  s ? new Date(`${s}T00:00:00Z`) : s === null ? null : undefined;

function err(
  code: string,
  message: string,
  ref?: { type: string; id: string },
) {
  return new BusinessRuleError(code, message, [{ code, message, ref }]);
}
const poRef = (id: bigint) => ({ type: 'purchase_orders', id: String(id) });

const detailInclude = {
  client: { select: { id: true, legalName: true } },
  parentPo: { select: { id: true, poNo: true, status: true } },
  purchaseOrderItemsByPo: {
    where: { deletedAt: null },
    orderBy: { id: 'asc' as const },
    include: {
      product: { select: { id: true, name: true, productCode: true } },
    },
  },
  productionStagesByMasterPo: {
    where: { deletedAt: null },
    orderBy: { stageNo: 'asc' as const },
  },
  purchaseOrdersByParentPo: {
    where: { deletedAt: null },
    orderBy: { id: 'asc' as const },
    select: {
      id: true,
      poNo: true,
      status: true,
      stageNo: true,
      totalValue: true,
    },
  },
} satisfies Prisma.PurchaseOrderInclude;

/** Purchase Order: jenis, item, PO Induk/Parsial dengan komitmen, tahap produksi (FR-PO-01..06, BR-06, BR-14). */
@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly approvals: ApprovalsService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'PurchaseOrder',
    ) as Prisma.PurchaseOrderWhereInput;
  }

  private subtotal(qtyOrdered: Prisma.Decimal, price?: string | null) {
    return price ? qtyOrdered.mul(new D(price)).toDecimalPlaces(2) : null;
  }

  // ───────── komitmen PO Induk (FR-PO-03/04)

  /** Per item Induk: dipesan, sudah dialokasikan ke PO Parsial yang tidak batal, sisa. */
  async commitment(tx: DbTx, parentId: bigint, excludePoId?: bigint) {
    const items = await tx.purchaseOrderItem.findMany({
      where: { poId: parentId, deletedAt: null },
      orderBy: { id: 'asc' },
      include: { product: { select: { name: true } } },
    });
    const used = await tx.purchaseOrderItem.groupBy({
      by: ['parentItemId'],
      where: {
        deletedAt: null,
        parentItemId: { in: items.map((i) => i.id) },
        po: {
          deletedAt: null,
          status: { not: 'batal' },
          ...(excludePoId && { id: { not: excludePoId } }),
        },
      },
      _sum: { qtyOrdered: true },
    });
    const usedBy = new Map(
      used.map((u) => [u.parentItemId, u._sum.qtyOrdered ?? ZERO]),
    );
    return items.map((i) => {
      const allocated = usedBy.get(i.id) ?? ZERO;
      return {
        itemId: i.id,
        productId: i.productId,
        productName: i.product.name,
        uom: i.uom,
        ordered: i.qtyOrdered,
        allocated,
        remaining: i.qtyOrdered.minus(allocated),
      };
    });
  }

  private async commitmentRemaining(tx: DbTx, parentId: bigint) {
    const rows = await this.commitment(tx, parentId);
    return rows.reduce((s, r) => s.plus(r.remaining), ZERO);
  }

  async getCommitment(id: bigint, ability: AppAbility) {
    const po = await this.prisma.client.purchaseOrder.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
    });
    if (!po) return notFound('PO');
    if (po.poType !== 'induk')
      throw err(
        'NOT_MASTER_PO',
        'Komitmen hanya ada pada PO Induk.',
        poRef(id),
      );
    const rows = await this.commitment(this.prisma.client, id);
    const sum = (k: 'ordered' | 'allocated' | 'remaining') =>
      rows.reduce((s, r) => s.plus(r[k]), ZERO);
    return {
      poId: id,
      frozen: po.frozen,
      totals: {
        ordered: sum('ordered'),
        allocated: sum('allocated'),
        remaining: sum('remaining'),
      },
      items: rows,
    };
  }

  // ───────── parent / item validasi

  private async loadUsableParent(
    tx: DbTx,
    parentId: bigint,
    clientId: bigint,
    ability: AppAbility,
  ) {
    const parent = await tx.purchaseOrder.findFirst({
      where: { AND: [{ id: parentId }, this.where(ability, 'read')] },
    });
    if (!parent) return notFound('PO Induk');
    if (parent.poType !== 'induk')
      throw err(
        'PARENT_NOT_MASTER',
        'PO Induk harus berjenis Induk.',
        poRef(parent.id),
      );
    if (parent.clientId !== clientId)
      throw err(
        'PARENT_CLIENT_MISMATCH',
        'PO Induk milik klien yang berbeda.',
        poRef(parent.id),
      );
    if (parent.frozen)
      throw err(
        'PO_FROZEN',
        'PO Induk sedang dibekukan (pembatalan), PO Parsial baru tidak dapat dibuat sampai ada keputusan.',
        poRef(parent.id),
      );
    if (parent.status !== 'aktif')
      throw err(
        'PARENT_NOT_ACTIVE',
        `PO Induk berstatus "${parent.status}". PO Parsial hanya dapat dibuat untuk PO Induk yang aktif.`,
        poRef(parent.id),
      );
    return parent;
  }

  /** Cocokkan item parsial ke item Induk (eksplisit atau lewat produk) dan pastikan total tidak melebihi komitmen. */
  private async resolveParentItems(
    tx: DbTx,
    parentId: bigint,
    items: { productId: string; parentItemId?: string; qtyOrdered: string }[],
    excludePoId?: bigint,
  ) {
    const commit = await this.commitment(tx, parentId, excludePoId);
    const remaining = new Map(commit.map((c) => [c.itemId, c.remaining]));
    const resolved: bigint[] = [];
    for (const it of items) {
      const pid = BigInt(it.productId);
      let target = it.parentItemId
        ? commit.find((c) => c.itemId === BigInt(it.parentItemId!))
        : undefined;
      if (it.parentItemId && !target)
        throw err(
          'PARENT_ITEM_INVALID',
          'Item PO Induk tidak ditemukan pada PO Induk ini.',
        );
      if (!target) {
        const byProduct = commit.filter((c) => c.productId === pid);
        if (byProduct.length !== 1)
          throw err(
            'PARENT_ITEM_REQUIRED',
            byProduct.length === 0
              ? 'Produk ini tidak ada dalam komitmen PO Induk.'
              : 'Produk ini muncul lebih dari sekali di PO Induk; sebutkan item Induknya.',
          );
        target = byProduct[0];
      }
      if (target.productId !== pid)
        throw err(
          'PARENT_ITEM_PRODUCT_MISMATCH',
          'Produk item tidak sama dengan produk item PO Induk.',
        );
      const left = (remaining.get(target.itemId) ?? ZERO).minus(
        new D(it.qtyOrdered),
      );
      if (left.lt(0))
        throw err(
          'COMMITMENT_EXCEEDED',
          `Qty melebihi sisa komitmen PO Induk untuk ${target.productName} (sisa ${(remaining.get(target.itemId) ?? ZERO).toString()} ${target.uom}).`,
          { type: 'purchase_order_items', id: String(target.itemId) },
        );
      remaining.set(target.itemId, left);
      resolved.push(target.itemId);
    }
    return resolved;
  }

  private async assertProducts(tx: DbTx, clientId: bigint, ids: string[]) {
    const uniq = [...new Set(ids)].map((i) => BigInt(i));
    if (!uniq.length) return;
    const found = await tx.product.count({
      where: { id: { in: uniq }, clientId },
    });
    if (found !== uniq.length)
      throw err(
        'PRODUCT_INVALID',
        'Ada produk yang tidak ada atau bukan milik klien PO ini.',
      );
  }

  // ───────── CRUD

  async create(dto: CreatePoDto, ability: AppAbility) {
    const clientId = BigInt(dto.clientId);
    if (dto.poType === 'parsial' && !dto.parentPoId)
      throw err(
        'PARENT_PO_REQUIRED',
        'PO Parsial wajib menunjuk PO Induk (BR-06).',
      );
    if (dto.poType !== 'parsial' && (dto.parentPoId || dto.stageNo))
      throw err(
        'PARENT_PO_NOT_ALLOWED',
        'Hanya PO Parsial yang boleh menunjuk PO Induk atau nomor tahap.',
      );
    if (dto.items.length && !ITEM_PO_TYPES.includes(dto.poType))
      throw err(
        'PO_ITEMS_NOT_ALLOWED',
        'PO jenis ini tidak memuat item produk; isi nilai total saja.',
      );
    if (
      !dto.items.length &&
      dto.totalValue === undefined &&
      !ITEM_PO_TYPES.includes(dto.poType)
    )
      throw err('PO_TOTAL_REQUIRED', 'Isi nilai total untuk PO jenis ini.');

    return this.prisma.client.$transaction(async (tx) => {
      const client = await tx.client.findFirst({
        where: {
          AND: [
            { id: clientId },
            accessibleWhere(
              ability,
              'read',
              'Client',
            ) as Prisma.ClientWhereInput,
          ],
        },
        select: { id: true },
      });
      if (!client) return notFound('Klien');
      if (dto.projectId) {
        const p = await tx.project.findFirst({
          where: { id: BigInt(dto.projectId), clientId },
          select: { id: true },
        });
        if (!p)
          throw err(
            'PROJECT_INVALID',
            'Proyek tidak ada atau bukan milik klien ini.',
          );
      }
      if (dto.agreementId) {
        const a = await tx.agreement.findFirst({
          where: { id: BigInt(dto.agreementId), project: { clientId } },
          select: { id: true },
        });
        if (!a)
          throw err(
            'AGREEMENT_INVALID',
            'Perjanjian tidak ada atau bukan milik klien ini.',
          );
      }
      await this.assertProducts(
        tx,
        clientId,
        dto.items.map((i) => i.productId),
      );

      let parentItemIds: bigint[] = [];
      let stage: { id: bigint } | null = null;
      if (dto.poType === 'parsial') {
        await this.loadUsableParent(
          tx,
          BigInt(dto.parentPoId!),
          clientId,
          ability,
        );
        parentItemIds = await this.resolveParentItems(
          tx,
          BigInt(dto.parentPoId!),
          dto.items,
        );
        if (dto.stageNo) {
          stage = await tx.productionStage.findFirst({
            where: {
              masterPoId: BigInt(dto.parentPoId!),
              stageNo: dto.stageNo,
            },
            select: { id: true, status: true, partialPoId: true },
          });
          if (!stage)
            throw err(
              'STAGE_NOT_FOUND',
              `Tahap ${dto.stageNo} tidak ada pada rencana PO Induk.`,
            );
          const s = stage as unknown as {
            status: string;
            partialPoId: bigint | null;
          };
          if (s.status !== 'rencana' || s.partialPoId)
            throw err(
              'STAGE_NOT_AVAILABLE',
              `Tahap ${dto.stageNo} sudah dibuatkan PO atau tidak dapat dipakai (status ${s.status}).`,
            );
        }
      }

      // default persen dari konfigurasi (aturan emas #8), bukan konstanta
      const depositPct =
        dto.depositPct ??
        (dto.poType === 'induk'
          ? String(
              await this.settings.get<number>('po.default_deposit_pct', 30),
            )
          : undefined);
      const dpPct =
        dto.dpPct ??
        (dto.poType === 'sekaligus'
          ? String(await this.settings.get<number>('po.default_dp_pct', 50))
          : undefined);
      const tolerance = String(
        await this.settings.get<number>('po.default_tolerance_pct', 10),
      );

      const itemRows = dto.items.map((i, n) => {
        const q = new D(i.qtyOrdered);
        return {
          productId: BigInt(i.productId),
          parentItemId: parentItemIds[n] ?? null,
          qtyOrdered: q,
          uom: i.uom,
          unitPrice: i.unitPrice ? new D(i.unitPrice) : null,
          subtotal: this.subtotal(q, i.unitPrice),
          tolerancePct: new D(i.tolerancePct ?? tolerance),
          plannedProductionDate: day(i.plannedProductionDate) ?? null,
          plannedDeliveryDate: day(i.plannedDeliveryDate) ?? null,
        };
      });
      const total = itemRows.length
        ? itemRows.reduce((s, r) => s.plus(r.subtotal ?? ZERO), ZERO)
        : new D(dto.totalValue ?? '0');

      const tmp = await tx.purchaseOrder.create({
        data: {
          poNo: `TMP-${crypto.randomUUID()}`,
          poType: dto.poType,
          clientId,
          projectId: dto.projectId ? BigInt(dto.projectId) : null,
          agreementId: dto.agreementId ? BigInt(dto.agreementId) : null,
          parentPoId: dto.parentPoId ? BigInt(dto.parentPoId) : null,
          stageNo: dto.stageNo ?? null,
          paymentTerms: dto.paymentTerms,
          depositPct: depositPct ? new D(depositPct) : null,
          dpPct: dpPct ? new D(dpPct) : null,
          totalValue: total,
          purchaseOrderItemsByPo: { create: itemRows },
        },
      });
      const po = await tx.purchaseOrder.update({
        where: { id: tmp.id },
        data: { poNo: `PO-${String(tmp.id).padStart(5, '0')}` },
      });
      if (stage)
        await tx.productionStage.update({
          where: { id: stage.id },
          data: { partialPoId: po.id, status: 'po_dibuat' },
        });
      await this.activity.record(
        {
          entityType: 'purchase_orders',
          entityId: po.id,
          action: 'po.created',
          after: po,
        },
        tx,
      );
      return tx.purchaseOrder.findFirstOrThrow({
        where: { id: po.id },
        include: detailInclude,
      });
    });
  }

  async list(q: ListPoDto, ability: AppAbility) {
    const filters: Prisma.PurchaseOrderWhereInput[] = [
      this.where(ability, 'read'),
    ];
    if (q.clientId) filters.push({ clientId: BigInt(q.clientId) });
    if (q.poType) filters.push({ poType: q.poType });
    if (q.status) filters.push({ status: q.status });
    if (q.parentPoId) filters.push({ parentPoId: BigInt(q.parentPoId) });
    if (q.q) filters.push({ poNo: { contains: q.q, mode: 'insensitive' } });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.purchaseOrder.findMany({
        where,
        include: { client: { select: { id: true, legalName: true } } },
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.purchaseOrder.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const po = await this.prisma.client.purchaseOrder.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
      include: detailInclude,
    });
    if (!po) return notFound('PO');
    const db = this.prisma.client;
    const [documentCount, verifiers, commitment] = await Promise.all([
      this.documentCount(db, id),
      db.user.findMany({
        where: {
          id: {
            in: [po.legalVerifiedBy, po.opsVerifiedBy].filter(
              (x): x is bigint => !!x,
            ),
          },
        },
        select: { id: true, name: true },
      }),
      po.poType === 'induk'
        ? this.getCommitmentTotals(db, id)
        : Promise.resolve(null),
    ]);
    const name = new Map(verifiers.map((u) => [u.id, u.name]));
    return {
      ...po,
      documentCount,
      verifications: {
        legal: po.legalVerifiedAt
          ? {
              by: po.legalVerifiedBy,
              byName: name.get(po.legalVerifiedBy!) ?? null,
              at: po.legalVerifiedAt,
            }
          : null,
        ops: po.opsVerifiedAt
          ? {
              by: po.opsVerifiedBy,
              byName: name.get(po.opsVerifiedBy!) ?? null,
              at: po.opsVerifiedAt,
            }
          : null,
      },
      commitment,
    };
  }

  private async getCommitmentTotals(tx: DbTx, id: bigint) {
    const rows = await this.commitment(tx, id);
    const sum = (k: 'ordered' | 'allocated' | 'remaining') =>
      rows.reduce((s, r) => s.plus(r[k]), ZERO);
    return {
      ordered: sum('ordered'),
      allocated: sum('allocated'),
      remaining: sum('remaining'),
    };
  }

  private documentCount(tx: DbTx, id: bigint) {
    return tx.documentLink.count({
      where: {
        entityType: 'purchase_orders',
        entityId: id,
        deletedAt: null,
        document: { deletedAt: null },
      },
    });
  }

  /** PO yang boleh diubah user dan dalam status yang mengizinkan perubahan. */
  private async editable(
    tx: DbTx,
    id: bigint,
    ability: AppAbility,
    statuses: PoStatus[],
  ) {
    const po = await tx.purchaseOrder.findFirst({
      where: {
        AND: [
          { id },
          this.where(ability, 'read'),
          this.where(ability, 'update'),
        ],
      },
    });
    if (!po) return notFound('PO');
    if (!statuses.includes(po.status as PoStatus))
      throw err(
        'PO_LOCKED',
        po.status === 'draft'
          ? 'PO tidak dapat diubah.'
          : `PO berstatus "${po.status}" dan tidak dapat diubah. Minta revisi agar kembali ke draft.`,
        poRef(id),
      );
    return po;
  }

  async update(id: bigint, dto: UpdatePoDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const before = await this.editable(tx, id, ability, [
        'draft',
        'menunggu_ttd_klien',
      ]);
      const keys = Object.keys(dto);
      if (
        before.status === 'menunggu_ttd_klien' &&
        keys.some((k) => k !== 'clientSignedDate')
      )
        throw err(
          'PO_LOCKED',
          'Setelah disetujui hanya tanggal TTD klien yang dapat diisi.',
          poRef(id),
        );
      if (dto.totalValue !== undefined) {
        const items = await tx.purchaseOrderItem.count({
          where: { poId: id, deletedAt: null },
        });
        if (items > 0 || ITEM_PO_TYPES.includes(before.poType as PoType))
          throw err(
            'PO_TOTAL_DERIVED',
            'Nilai total PO beritem dihitung dari item dan tidak dapat diisi manual.',
            poRef(id),
          );
      }
      if (dto.projectId) {
        const p = await tx.project.findFirst({
          where: { id: BigInt(dto.projectId), clientId: before.clientId },
          select: { id: true },
        });
        if (!p)
          throw err(
            'PROJECT_INVALID',
            'Proyek tidak ada atau bukan milik klien ini.',
          );
      }
      if (dto.agreementId) {
        const a = await tx.agreement.findFirst({
          where: {
            id: BigInt(dto.agreementId),
            project: { clientId: before.clientId },
          },
          select: { id: true },
        });
        if (!a)
          throw err(
            'AGREEMENT_INVALID',
            'Perjanjian tidak ada atau bukan milik klien ini.',
          );
      }
      const after = await tx.purchaseOrder.update({
        where: { id },
        data: {
          ...(dto.projectId !== undefined && {
            projectId: dto.projectId ? BigInt(dto.projectId) : null,
          }),
          ...(dto.agreementId !== undefined && {
            agreementId: dto.agreementId ? BigInt(dto.agreementId) : null,
          }),
          ...(dto.paymentTerms !== undefined && {
            paymentTerms: dto.paymentTerms,
          }),
          ...(dto.depositPct !== undefined && {
            depositPct: dto.depositPct ? new D(dto.depositPct) : null,
          }),
          ...(dto.dpPct !== undefined && {
            dpPct: dto.dpPct ? new D(dto.dpPct) : null,
          }),
          ...(dto.totalValue !== undefined && {
            totalValue: new D(dto.totalValue),
          }),
          ...(dto.clientSignedDate !== undefined && {
            clientSignedDate: day(dto.clientSignedDate),
          }),
        },
      });
      await this.activity.record(
        {
          entityType: 'purchase_orders',
          entityId: id,
          action: 'po.updated',
          before,
          after,
        },
        tx,
      );
      return tx.purchaseOrder.findFirstOrThrow({
        where: { id },
        include: detailInclude,
      });
    });
  }

  private async recomputeTotal(tx: DbTx, poId: bigint) {
    const agg = await tx.purchaseOrderItem.aggregate({
      where: { poId, deletedAt: null },
      _sum: { subtotal: true },
    });
    await tx.purchaseOrder.update({
      where: { id: poId },
      data: { totalValue: agg._sum.subtotal ?? ZERO },
    });
  }

  async addItem(id: bigint, dto: AddItemDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const po = await this.editable(tx, id, ability, ['draft']);
      if (!ITEM_PO_TYPES.includes(po.poType as PoType))
        throw err(
          'PO_ITEMS_NOT_ALLOWED',
          'PO jenis ini tidak memuat item produk.',
          poRef(id),
        );
      await this.assertProducts(tx, po.clientId, [dto.productId]);
      let parentItemId: bigint | null = null;
      if (po.poType === 'parsial') {
        [parentItemId] = await this.resolveParentItems(
          tx,
          po.parentPoId!,
          [dto],
          id,
        );
        // item parsial lain pada PO ini ikut terhitung terhadap komitmen
        const mine = await tx.purchaseOrderItem.findMany({
          where: { poId: id, deletedAt: null },
        });
        await this.resolveParentItems(
          tx,
          po.parentPoId!,
          [
            ...mine.map((m) => ({
              productId: String(m.productId),
              parentItemId: String(m.parentItemId),
              qtyOrdered: m.qtyOrdered.toString(),
            })),
            dto,
          ],
          id,
        );
      }
      const q = new D(dto.qtyOrdered);
      const tolerance = String(
        await this.settings.get<number>('po.default_tolerance_pct', 10),
      );
      const item = await tx.purchaseOrderItem.create({
        data: {
          poId: id,
          productId: BigInt(dto.productId),
          parentItemId,
          qtyOrdered: q,
          uom: dto.uom,
          unitPrice: dto.unitPrice ? new D(dto.unitPrice) : null,
          subtotal: this.subtotal(q, dto.unitPrice),
          tolerancePct: new D(dto.tolerancePct ?? tolerance),
          plannedProductionDate: day(dto.plannedProductionDate) ?? null,
          plannedDeliveryDate: day(dto.plannedDeliveryDate) ?? null,
        },
      });
      await this.recomputeTotal(tx, id);
      await this.activity.record(
        {
          entityType: 'purchase_orders',
          entityId: id,
          action: 'po.item_added',
          after: item,
        },
        tx,
      );
      return item;
    });
  }

  async updateItem(
    id: bigint,
    itemId: bigint,
    dto: UpdateItemDto,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      const po = await this.editable(tx, id, ability, ['draft']);
      const before = await tx.purchaseOrderItem.findFirst({
        where: { id: itemId, poId: id },
      });
      if (!before) return notFound('Item PO');
      const qtyOrdered = dto.qtyOrdered
        ? new D(dto.qtyOrdered)
        : before.qtyOrdered;
      if (po.poType === 'parsial' && dto.qtyOrdered) {
        const mine = await tx.purchaseOrderItem.findMany({
          where: { poId: id, deletedAt: null },
        });
        await this.resolveParentItems(
          tx,
          po.parentPoId!,
          mine.map((m) => ({
            productId: String(m.productId),
            parentItemId: String(m.parentItemId),
            qtyOrdered: (m.id === itemId
              ? qtyOrdered
              : m.qtyOrdered
            ).toString(),
          })),
          id,
        );
      }
      const price =
        dto.unitPrice !== undefined
          ? dto.unitPrice
          : before.unitPrice?.toString();
      const after = await tx.purchaseOrderItem.update({
        where: { id: itemId },
        data: {
          qtyOrdered,
          ...(dto.uom && { uom: dto.uom }),
          ...(dto.unitPrice !== undefined && {
            unitPrice: new D(dto.unitPrice),
          }),
          subtotal: this.subtotal(qtyOrdered, price),
          ...(dto.tolerancePct && { tolerancePct: new D(dto.tolerancePct) }),
          ...(dto.plannedProductionDate !== undefined && {
            plannedProductionDate: day(dto.plannedProductionDate),
          }),
          ...(dto.plannedDeliveryDate !== undefined && {
            plannedDeliveryDate: day(dto.plannedDeliveryDate),
          }),
        },
      });
      await this.recomputeTotal(tx, id);
      await this.activity.record(
        {
          entityType: 'purchase_orders',
          entityId: id,
          action: 'po.item_updated',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  async removeItem(id: bigint, itemId: bigint, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.editable(tx, id, ability, ['draft']);
      const item = await tx.purchaseOrderItem.findFirst({
        where: { id: itemId, poId: id },
      });
      if (!item) return notFound('Item PO');
      await tx.purchaseOrderItem.delete({ where: { id: itemId } }); // soft delete lewat extension
      await this.recomputeTotal(tx, id);
      await this.activity.record(
        {
          entityType: 'purchase_orders',
          entityId: id,
          action: 'po.item_removed',
          before: item,
        },
        tx,
      );
    });
  }

  // ───────── tahap produksi (rencana di PO Induk, FR-PO-04)

  async addStage(id: bigint, dto: CreateStageDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const po = await this.editable(tx, id, ability, [
        'draft',
        'verifikasi',
        'menunggu_approval',
        'menunggu_ttd_klien',
        'aktif',
        'dalam_pembatalan',
      ]);
      if (po.poType !== 'induk')
        throw err(
          'NOT_MASTER_PO',
          'Rencana tahap hanya ada pada PO Induk.',
          poRef(id),
        );
      if (po.frozen)
        throw err(
          'PO_FROZEN',
          'PO Induk dibekukan; tahap baru tidak dapat dibuat sampai ada keputusan (BR-14).',
          poRef(id),
        );
      const dup = await tx.productionStage.findFirst({
        where: { masterPoId: id, stageNo: dto.stageNo },
      });
      if (dup)
        throw err('STAGE_EXISTS', `Tahap ${dto.stageNo} sudah ada.`, poRef(id));
      const totals = await this.getCommitmentTotals(tx, id);
      const planned = await tx.productionStage.aggregate({
        where: { masterPoId: id, deletedAt: null, status: { not: 'batal' } },
        _sum: { plannedQty: true },
      });
      const after = (planned._sum.plannedQty ?? ZERO).plus(
        new D(dto.plannedQty),
      );
      if (after.gt(totals.ordered))
        throw err(
          'STAGE_PLAN_EXCEEDS_COMMITMENT',
          `Total rencana tahap (${after.toString()}) melebihi komitmen PO Induk (${totals.ordered.toString()}).`,
          poRef(id),
        );
      const stage = await tx.productionStage.create({
        data: {
          masterPoId: id,
          stageNo: dto.stageNo,
          plannedQty: new D(dto.plannedQty),
          plannedDate: day(dto.plannedDate) ?? null,
        },
      });
      await this.activity.record(
        {
          entityType: 'purchase_orders',
          entityId: id,
          action: 'po.stage_added',
          after: stage,
        },
        tx,
      );
      return stage;
    });
  }

  // ───────── state machine

  async loadForTransition(id: bigint, tx: DbTx) {
    const po = await tx.purchaseOrder.findFirst({ where: { id } });
    if (!po) return notFound('PO');
    const items = await tx.purchaseOrderItem.findMany({
      where: { poId: id, deletedAt: null },
      select: { unitPrice: true, status: true },
    });
    const parent = po.parentPoId
      ? await tx.purchaseOrder.findFirst({
          where: { id: po.parentPoId },
          select: { status: true, frozen: true },
        })
      : null;
    const isMaster = po.poType === 'induk';
    const partials = isMaster
      ? await tx.purchaseOrder.findMany({
          where: { parentPoId: id, status: { not: 'batal' } },
          select: { status: true },
        })
      : [];
    const required = await this.settings.get<string[]>(
      'po.required_verifications',
      ['legal', 'ops'],
    );
    const ctx: PoCtx = {
      poId: id,
      poType: po.poType as PoType,
      parentPoId: po.parentPoId,
      totalValue: po.totalValue.toString(),
      itemCount: items.length,
      unpricedItems: items.filter((i) => !i.unitPrice).length,
      parentUsable: !!parent && parent.status === 'aktif' && !parent.frozen,
      requiredVerifications: required,
      legalVerified: !!po.legalVerifiedAt,
      opsVerified: !!po.opsVerifiedAt,
      clientSignedDate: po.clientSignedDate,
      documentCount: await this.documentCount(tx, id),
      undeliveredItems: items.filter((i) => i.status !== 'diserahkan').length,
      commitmentRemaining: isMaster
        ? (await this.commitmentRemaining(tx, id)).toString()
        : '0',
      openPartials: partials.filter((p) => p.status !== 'selesai').length,
      partialCount: partials.length,
    };
    return {
      status: po.status as PoStatus,
      ctx,
      record: po as unknown as Record<string, unknown>,
    };
  }

  private needNote(note: string | undefined, what: string) {
    if (!note?.trim())
      throw err('NOTE_REQUIRED', `Catatan wajib diisi untuk ${what}.`);
  }

  /** Efek samping transisi di dalam transaksi yang sama; satu-satunya tempat kolom status PO berubah. */
  async persistTransition(
    id: bigint,
    to: PoStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const { action, note, user } = input;
    const po = await tx.purchaseOrder.findFirstOrThrow({ where: { id } });
    const key = { entityType: 'purchase_orders', entityId: id };
    const data: Prisma.PurchaseOrderUncheckedUpdateInput = { status: to };
    const now = this.clock.now();

    if (action === 'verify_legal' || action === 'verify_ops') {
      const role = action === 'verify_legal' ? 'LEGAL' : 'OPS';
      if (!user.roles.includes(role))
        throw new ForbiddenException(
          role === 'LEGAL'
            ? 'Hanya Legal yang dapat memverifikasi kesesuaian perjanjian.'
            : 'Hanya Manager Operasional yang dapat memverifikasi kapasitas.',
        );
      if (action === 'verify_legal')
        Object.assign(data, { legalVerifiedBy: user.id, legalVerifiedAt: now });
      else Object.assign(data, { opsVerifiedBy: user.id, opsVerifiedAt: now });
    }
    if (action === 'request_revision') {
      this.needNote(note, 'permintaan revisi');
      // PO kembali ke draft: verifikasi lama tidak berlaku lagi untuk isi yang akan berubah
      Object.assign(data, {
        legalVerifiedBy: null,
        legalVerifiedAt: null,
        opsVerifiedBy: null,
        opsVerifiedAt: null,
      });
      if (po.status === 'menunggu_approval')
        await this.approvals.decide(tx, {
          ...key,
          decision: 'revisi',
          notes: note,
          user,
        });
    }
    if (action === 'verify_ok') {
      const req = await this.approvals.submit(tx, {
        transactionType: 'po',
        ...key,
        proposerId: user.id,
        amount: po.totalValue,
      });
      data.approvalRequestId = req.id;
    }
    if (action === 'approve' || action === 'reject') {
      // BR-16: pemeriksa (Legal/Ops yang memverifikasi) tidak boleh menjadi penyetuju pada PO yang sama
      if (user.id === po.legalVerifiedBy || user.id === po.opsVerifiedBy)
        throw err(
          'CHECKER_CANNOT_APPROVE',
          'Pemeriksa tidak boleh menjadi penyetuju pada PO yang sama (pemisahan tugas).',
          poRef(id),
        );
      if (action === 'reject') this.needNote(note, 'penolakan');
      const { outcome } = await this.approvals.decide(tx, {
        ...key,
        decision: action === 'approve' ? 'setuju' : 'tolak',
        notes: note,
        user,
      });
      if (outcome === 'pending')
        throw err(
          'APPROVAL_STEP_PENDING',
          'Alur persetujuan PO punya lebih dari satu langkah; hanya satu langkah yang didukung transisi ini.',
          poRef(id),
        );
      if (action === 'approve') data.approvedDate = this.clock.today();
    }
    if (action === 'request_cancel' && po.poType === 'induk') {
      // BR-14: pembatalan Induk membekukan pembuatan tahap/PO Parsial baru sampai ada keputusan
      data.frozen = true;
      await tx.productionStage.updateMany({
        where: { masterPoId: id, status: 'rencana' },
        data: { status: 'dibekukan' },
      });
    }
    if (action === 'director_decided') {
      if (!user.roles.includes('DIR'))
        throw new ForbiddenException(
          'Keputusan pembatalan PO hanya oleh Direktur.',
        );
      this.needNote(note, 'keputusan pembatalan');
    }
    if (to === 'batal') await this.onCancelled(tx, po);

    return tx.purchaseOrder.update({ where: { id }, data });
  }

  /** PO batal: tahap yang dibuatkan PO ini kembali tersedia; tahap Induk yang batal ikut batal. */
  private async onCancelled(
    tx: DbTx,
    po: {
      id: bigint;
      poType: string;
      parentPoId: bigint | null;
      frozen: boolean;
    },
  ) {
    if (po.poType === 'parsial') {
      const parent = po.parentPoId
        ? await tx.purchaseOrder.findFirst({
            where: { id: po.parentPoId },
            select: { frozen: true },
          })
        : null;
      await tx.productionStage.updateMany({
        where: { partialPoId: po.id },
        data: {
          partialPoId: null,
          status: parent?.frozen ? 'dibekukan' : 'rencana',
        },
      });
    }
    if (po.poType === 'induk')
      await tx.productionStage.updateMany({
        where: { masterPoId: po.id, status: { in: ['rencana', 'dibekukan'] } },
        data: { status: 'batal' },
      });
  }
}
