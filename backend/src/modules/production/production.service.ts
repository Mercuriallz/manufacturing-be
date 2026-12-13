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
import { DeadlineEngine } from '../deadlines/deadline-engine.service';
import { day, err, notify } from '../finance/finance.util';
import {
  allBatchesPassed,
  materialShortages,
  quantities,
} from './production.util';
import {
  CreateProductionRecordDto,
  ListProductionRecordsDto,
  SetReadinessDto,
} from './production.dto';
import { ProductionCtx, ProductionStatus } from './production.state';

const DEFAULT_TEMPLATE = 'PRODUKSI_STANDAR';
/** Peristiwa yang selalu dievaluasi sistem dari data modul lain. */
const AUTO_EVALUATED = new Set([
  'po.activated',
  'bpom.issued',
  'sample.approved',
  'payment.verified',
  'product.packaging_selected',
]);
/**
 * Peristiwa persediaan: dievaluasi sistem bila produk punya BOM untuk jenis itu (FR-PR-04). Tanpa BOM kebutuhan tidak
 * dapat dihitung, sehingga prasyarat tetap boleh dicatat manual (dengan bukti).
 */
const INVENTORY_EVENTS: Record<string, 'raw_material' | 'packaging'> = {
  'inventory.raw_material_allocated': 'raw_material',
  'inventory.packaging_allocated': 'packaging',
};
const DEADLINE_BY_PO_TYPE: Record<string, string> = {
  sekaligus: 'DL-02',
  parsial: 'DL-03',
};

const include = {
  poItem: {
    select: {
      id: true,
      qtyOrdered: true,
      uom: true,
      status: true,
      po: {
        select: {
          id: true,
          poNo: true,
          poType: true,
          status: true,
          client: { select: { id: true, legalName: true } },
        },
      },
      product: { select: { id: true, name: true, productCode: true } },
    },
  },
  productionBatchesByProductionRecord: {
    where: { deletedAt: null },
    select: {
      id: true,
      batchNo: true,
      qtyPlanned: true,
      qtyActual: true,
      status: true,
      productionDate: true,
    },
    orderBy: { id: 'asc' },
  },
  readinessChecksByProductionRecord: {
    where: { deletedAt: null },
    include: {
      templateItem: {
        select: {
          code: true,
          label: true,
          autoEvent: true,
          evidenceRequired: true,
          isRequired: true,
          sortNo: true,
        },
      },
    },
  },
} satisfies Prisma.ProductionRecordInclude;

type Row = Prisma.ProductionRecordGetPayload<{ include: typeof include }>;
type Fact = { met: boolean; metAt: Date | null };

/**
 * Kesiapan produksi per item PO (FR-OP-01/02, BR-07). Prasyarat yang bisa dicek sistem dihitung dari data modul lain
 * (PO, BPOM, sampel, uang muka); sisanya dicatat Mgr Ops dengan tanggal peristiwa dan bukti. "Siap Produksi" mencatat
 * `ready_at` = tanggal prasyarat terakhir terpenuhi dan membuka deadline 30 Hari Kerja (DL-02/DL-03).
 */
@Injectable()
export class ProductionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly deadlines: DeadlineEngine,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'ProductionRecord',
    ) as Prisma.ProductionRecordWhereInput;
  }

  private async deadlineOf(id: bigint) {
    const d = await this.prisma.client.deadline.findFirst({
      where: {
        entityType: 'production_records',
        entityId: id,
        status: { in: ['berjalan', 'terlewat', 'terpenuhi'] },
        rule: { code: { in: Object.values(DEADLINE_BY_PO_TYPE) } },
      },
      orderBy: { id: 'desc' },
      include: { rule: { select: { code: true } } },
    });
    if (!d) return null;
    const daysLeft =
      d.status === 'terpenuhi'
        ? null
        : Math.round(
            (d.dueDate.getTime() - this.clock.today().getTime()) / 86_400_000,
          );
    return {
      ruleCode: d.rule.code,
      dueDate: d.dueDate,
      status: d.status,
      daysLeft,
    };
  }

  private async packagingIssue(
    tx: DbTx,
    productId: bigint,
  ): Promise<string | null> {
    const design = await tx.packagingDesign.findFirst({
      where: { productId, deletedAt: null },
      orderBy: { versionNo: 'desc' },
    });
    if (!design?.isCustom) return null;
    if (design.status !== 'disetujui')
      return 'Desain kemasan khusus belum disetujui klien.';
    if (!design.costApproved) return 'Biaya kemasan khusus belum disetujui.';
    return null;
  }

  /** Peristiwa persediaan yang bisa dievaluasi untuk produk ini: ada BOM untuk jenis item tersebut. */
  private async evaluableInventory(
    tx: DbTx | PrismaService['client'],
    productId: bigint,
  ): Promise<Set<string>> {
    const types = await tx.productBom.findMany({
      where: { productId, deletedAt: null },
      select: { itemType: true },
      distinct: ['itemType'],
    });
    const have = new Set(types.map((t) => t.itemType));
    return new Set(
      Object.entries(INVENTORY_EVENTS)
        .filter(([, type]) => have.has(type))
        .map(([ev]) => ev),
    );
  }

  /**
   * Bahan/kemasan "tersedia" bila untuk setiap baris BOM jenis itu alokasi aktif ke item PO ini sudah menutup kebutuhan
   * (qty BOM × qty PO − yang sudah terpakai). Tanggal terpenuhi = alokasi terakhir yang dibuat.
   */
  private async inventoryFact(
    tx: DbTx,
    poItemId: bigint,
    productId: bigint,
    qtyOrdered: Prisma.Decimal,
    itemType: 'raw_material' | 'packaging',
  ): Promise<Fact> {
    const bom = await tx.productBom.findMany({
      where: { productId, itemType, deletedAt: null },
    });
    const allocs = await tx.stockAllocation.findMany({
      where: {
        poItemId,
        deletedAt: null,
        status: { in: ['aktif', 'dipakai'] },
        inventoryBatch: { itemType },
      },
      select: {
        qty: true,
        status: true,
        createdAt: true,
        inventoryBatch: { select: { itemId: true } },
      },
    });
    let met = true;
    for (const b of bom) {
      const mine = allocs.filter((a) => a.inventoryBatch.itemId === b.itemId);
      const sum = (st: string) =>
        mine
          .filter((a) => a.status === st)
          .reduce((x, a) => x.plus(a.qty), new Prisma.Decimal(0));
      const need = Prisma.Decimal.max(
        b.qtyPerUnit.mul(qtyOrdered).minus(sum('dipakai')),
        0,
      );
      if (sum('aktif').lt(need)) met = false;
    }
    const last = allocs.reduce<Date | null>(
      (m, a) => (!m || a.createdAt > m ? a.createdAt : m),
      null,
    );
    return { met, metAt: met ? (last ?? this.clock.now()) : null };
  }

  private present(
    row: Row,
    packaging: string | null,
    deadline: Awaited<ReturnType<ProductionService['deadlineOf']>>,
    qty: Awaited<ReturnType<typeof quantities>>,
    inventoryAuto: Set<string>,
  ) {
    const {
      poItem,
      readinessChecksByProductionRecord,
      productionBatchesByProductionRecord,
      ...rest
    } = row;
    const { po, product, ...item } = poItem;
    const { client, ...poRest } = po;
    const checks = [...readinessChecksByProductionRecord]
      .sort(
        (a, b) => (a.templateItem.sortNo ?? 0) - (b.templateItem.sortNo ?? 0),
      )
      .map((c) => ({
        id: c.id,
        templateItemId: c.templateItemId,
        code: c.templateItem.code,
        label: c.templateItem.label,
        autoEvent: c.templateItem.autoEvent,
        isRequired: c.templateItem.isRequired,
        evidenceRequired: c.templateItem.evidenceRequired,
        isMet: c.isMet,
        source: c.source,
        metAt: c.metAt,
        evidenceDocId: c.evidenceDocId,
        /** Prasyarat otomatis dihitung sistem dan tidak bisa dicentang manual. */
        canSetManually:
          !c.templateItem.autoEvent ||
          !(
            AUTO_EVALUATED.has(c.templateItem.autoEvent) ||
            inventoryAuto.has(c.templateItem.autoEvent)
          ),
      }));
    const required = checks.filter((c) => c.isRequired);
    return {
      ...rest,
      poItem: item,
      po: poRest,
      client,
      product,
      checks,
      summary: {
        required: required.length,
        met: required.filter((c) => c.isMet).length,
      },
      packagingIssue: packaging,
      deadline,
      batches: productionBatchesByProductionRecord,
      quantities: qty,
    };
  }

  private async view(row: Row) {
    const [packaging, deadline, qty, inventoryAuto] = await Promise.all([
      this.packagingIssue(this.prisma.client, row.poItem.product.id),
      this.deadlineOf(row.id),
      quantities(this.prisma.client, row.id),
      this.evaluableInventory(this.prisma.client, row.poItem.product.id),
    ]);
    return this.present(row, packaging, deadline, qty, inventoryAuto);
  }

  async list(q: ListProductionRecordsDto, ability: AppAbility) {
    const filters: Prisma.ProductionRecordWhereInput[] = [
      this.where(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.status) filters.push({ status: q.status });
    if (q.poId) filters.push({ poItem: { poId: BigInt(q.poId) } });
    if (q.productId)
      filters.push({ poItem: { productId: BigInt(q.productId) } });
    if (q.clientId)
      filters.push({ poItem: { po: { clientId: BigInt(q.clientId) } } });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.productionRecord.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.productionRecord.count({ where }),
    ]);
    return paginated(
      await Promise.all(rows.map((r) => this.view(r))),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const visible = await this.prisma.client.productionRecord.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.where(ability, 'read')],
      },
      select: { id: true, status: true },
    });
    if (!visible) return notFound('Catatan produksi');
    // Prasyarat otomatis dihitung ulang agar papan kesiapan selalu mutakhir; hanya saat belum siap.
    if (visible.status === 'menunggu')
      await this.prisma.client.$transaction((tx) => this.sync(tx, id));
    const row = await this.prisma.client.productionRecord.findFirstOrThrow({
      where: { id },
      include,
    });
    return this.view(row);
  }

  private async lock(tx: DbTx, id: bigint) {
    await tx.$queryRaw`SELECT id FROM production_records WHERE id = ${id} FOR UPDATE`;
  }

  /** Fakta yang dievaluasi dari modul lain. `undefined` = belum bisa dievaluasi sistem. */
  private async facts(
    tx: DbTx,
    poItemId: bigint,
  ): Promise<Record<string, Fact>> {
    const item = await tx.purchaseOrderItem.findFirstOrThrow({
      where: { id: poItemId },
      include: { po: true, product: true },
    });
    const { po, product } = item;
    const out: Record<string, Fact> = {};

    const active = po.status === 'aktif' || po.status === 'selesai';
    out['po.activated'] = {
      met: active,
      metAt: active
        ? (po.clientSignedDate ?? po.approvedDate ?? this.clock.now())
        : null,
    };

    const bpom = await tx.bpomNotification.findFirst({
      where: { productId: product.id, status: 'terbit', deletedAt: null },
      orderBy: { issuedDate: 'desc' },
    });
    out['bpom.issued'] = {
      met: !!bpom,
      metAt: bpom ? (bpom.issuedDate ?? this.clock.now()) : null,
    };

    const approved = await tx.sampleIteration.findFirst({
      where: { productId: product.id, result: 'disetujui', deletedAt: null },
      orderBy: { iterationNo: 'desc' },
    });
    out['sample.approved'] = {
      met: product.sampleStatus === 'disetujui',
      metAt:
        product.sampleStatus === 'disetujui'
          ? (approved?.clientResponseDate ?? this.clock.now())
          : null,
    };

    // Kesiapan Kemasan: kemasan produk sudah dipilih (master kemasan) dan gambarnya sudah diunggah Ops.
    const pack = product.packagingItemId
      ? await tx.packagingItem.findFirst({
          where: { id: product.packagingItemId, deletedAt: null },
          select: { imageDocId: true },
        })
      : null;
    const packMet = !!pack?.imageDocId;
    out['product.packaging_selected'] = {
      met: packMet,
      // Pemilihan kemasan bukan peristiwa bertanggal: tanpa tanggal agar tidak menggeser awal DL-02 (BR-05, bukan now()).
      metAt: null,
    };

    // Uang muka: tidak berlaku bila PO tanpa DP; selain itu semua invoice uang muka harus lunas.
    if (!po.dpPct || po.dpPct.lte(0)) {
      out['payment.verified'] = {
        met: true,
        metAt: po.clientSignedDate ?? po.approvedDate ?? this.clock.now(),
      };
    } else {
      const invoices = await tx.invoice.findMany({
        where: {
          poId: po.id,
          invoiceType: 'uang_muka',
          deletedAt: null,
          status: { not: 'batal' },
        },
        select: {
          status: true,
          paymentsByInvoice: {
            where: { status: 'terverifikasi', deletedAt: null },
            select: { paymentDate: true },
          },
        },
      });
      const met =
        invoices.length > 0 && invoices.every((i) => i.status === 'lunas');
      const dates = invoices.flatMap((i) =>
        i.paymentsByInvoice.map((p) => p.paymentDate.getTime()),
      );
      out['payment.verified'] = {
        met,
        metAt: met && dates.length ? new Date(Math.max(...dates)) : null,
      };
    }
    for (const ev of await this.evaluableInventory(tx, product.id))
      out[ev] = await this.inventoryFact(
        tx,
        poItemId,
        product.id,
        item.qtyOrdered,
        INVENTORY_EVENTS[ev],
      );
    return out;
  }

  /** Perbarui prasyarat otomatis dari fakta terkini. Idempoten; tidak menyentuh prasyarat manual. */
  private async sync(tx: DbTx, id: bigint) {
    await this.lock(tx, id);
    const rec = await tx.productionRecord.findFirstOrThrow({
      where: { id },
      include: {
        readinessChecksByProductionRecord: {
          where: { deletedAt: null },
          include: { templateItem: { select: { autoEvent: true } } },
        },
      },
    });
    const facts = await this.facts(tx, rec.poItemId);
    for (const c of rec.readinessChecksByProductionRecord) {
      const ev = c.templateItem.autoEvent;
      if (!ev || !(AUTO_EVALUATED.has(ev) || ev in INVENTORY_EVENTS)) continue;
      const f = facts[ev];
      if (!f) continue; // peristiwa persediaan tanpa BOM: tetap manual
      const sameAt =
        (c.metAt?.getTime() ?? null) === (f.metAt?.getTime() ?? null);
      if (c.isMet === f.met && c.source === 'otomatis' && (sameAt || !f.met))
        continue;
      await tx.readinessCheck.update({
        where: { id: c.id },
        data: {
          isMet: f.met,
          source: 'otomatis',
          metAt: f.met ? f.metAt : null,
        },
      });
    }
  }

  async refresh(id: bigint, ability: AppAbility) {
    await this.prisma.client.$transaction(async (tx) => {
      const rec = await tx.productionRecord.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
        select: { id: true, status: true },
      });
      if (!rec) return notFound('Catatan produksi');
      if (rec.status === 'menunggu') await this.sync(tx, id);
    });
    return this.get(id, ability);
  }

  async create(
    dto: CreateProductionRecordDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    const ids = await this.prisma.client.$transaction(async (tx) => {
      const items = await tx.purchaseOrderItem.findMany({
        where: {
          deletedAt: null,
          ...(dto.poItemId
            ? { id: BigInt(dto.poItemId) }
            : { poId: BigInt(dto.poId!) }),
          po: {
            deletedAt: null,
            AND: [
              accessibleWhere(
                ability,
                'read',
                'PurchaseOrder',
              ) as Prisma.PurchaseOrderWhereInput,
            ],
          },
        },
        include: { po: true },
      });
      if (!items.length)
        return notFound(dto.poItemId ? 'Item PO' : 'Purchase Order');
      const po = items[0].po;
      const ref = { type: 'purchase_orders', id: String(po.id) };
      if (po.poType === 'induk')
        throw err(
          'PRODUCTION_NOT_FOR_MASTER_PO',
          'PO Induk tidak diproduksi langsung; buat dari PO Parsial atau PO Sekaligus.',
          ref,
        );
      if (po.status !== 'aktif')
        throw err(
          'PO_NOT_ACTIVE',
          `PO berstatus "${po.status}"; catatan produksi hanya untuk PO aktif.`,
          ref,
        );
      const template =
        (await tx.checklistTemplate.findFirst({
          where: { workType: 'produksi', isActive: true, deletedAt: null },
          orderBy: { id: 'asc' },
        })) ??
        (await tx.checklistTemplate.findFirst({
          where: { code: DEFAULT_TEMPLATE, deletedAt: null },
        }));
      if (!template)
        throw err(
          'CHECKLIST_TEMPLATE_MISSING',
          'Template checklist kesiapan produksi belum dikonfigurasi.',
          ref,
        );
      const tItems = await tx.checklistTemplateItem.findMany({
        where: { templateId: template.id, deletedAt: null },
        orderBy: { sortNo: 'asc' },
      });
      const created: bigint[] = [];
      for (const it of items) {
        const exists = await tx.productionRecord.count({
          where: { poItemId: it.id, deletedAt: null },
        });
        if (exists) {
          if (dto.poItemId)
            throw err(
              'PRODUCTION_RECORD_EXISTS',
              'Item PO ini sudah punya catatan produksi.',
              { type: 'purchase_order_items', id: String(it.id) },
            );
          continue;
        }
        const rec = await tx.productionRecord.create({
          data: {
            poItemId: it.id,
            checklistTemplateId: template.id,
            readinessChecksByProductionRecord: {
              create: tItems.map((t) => ({
                templateItemId: t.id,
                source:
                  t.autoEvent && AUTO_EVALUATED.has(t.autoEvent)
                    ? 'otomatis'
                    : 'manual',
              })),
            },
          },
        });
        await this.sync(tx, rec.id);
        await this.activity.record(
          {
            entityType: 'production_records',
            entityId: rec.id,
            action: 'production.created',
            after: { poItemId: it.id, templateId: template.id, by: user.id },
          },
          tx,
        );
        created.push(rec.id);
      }
      if (!created.length)
        throw err(
          'PRODUCTION_RECORDS_EXIST',
          'Semua item PO ini sudah punya catatan produksi.',
          ref,
        );
      return created;
    });
    const rows = await this.prisma.client.productionRecord.findMany({
      where: { id: { in: ids } },
      include,
      orderBy: { id: 'asc' },
    });
    return Promise.all(rows.map((r) => this.view(r)));
  }

  /** Mgr Ops mencatat prasyarat manual dengan tanggal peristiwa dan bukti; prasyarat yang dihitung sistem ditolak. */
  async setReadiness(
    id: bigint,
    checkId: bigint,
    dto: SetReadinessDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      await this.lock(tx, id);
      const rec = await tx.productionRecord.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!rec) return notFound('Catatan produksi');
      const ref = { type: 'production_records', id: String(id) };
      if (rec.status !== 'menunggu')
        throw err(
          'READINESS_LOCKED',
          'Checklist tidak dapat diubah setelah item siap produksi; kembalikan dulu ke menunggu.',
          ref,
        );
      const check = await tx.readinessCheck.findFirst({
        where: { id: checkId, productionRecordId: id, deletedAt: null },
        include: { templateItem: true },
      });
      if (!check) return notFound('Prasyarat');
      const ev = check.templateItem.autoEvent;
      const inventoryAuto = await this.evaluableInventory(
        tx,
        (
          await tx.productionRecord.findFirstOrThrow({
            where: { id },
            select: { poItem: { select: { productId: true } } },
          })
        ).poItem.productId,
      );
      if (ev && (AUTO_EVALUATED.has(ev) || inventoryAuto.has(ev)))
        throw err(
          'READINESS_AUTO_ONLY',
          `"${check.templateItem.label}" dihitung sistem dan tidak dapat dicentang manual.`,
          ref,
        );
      let metAt: Date | null = null;
      let evidenceDocId: bigint | null = null;
      if (dto.met) {
        if (!dto.metDate)
          throw err('MET_DATE_REQUIRED', 'Tanggal terpenuhi wajib diisi.', ref);
        metAt = day(dto.metDate);
        if (metAt > this.clock.today())
          throw err(
            'MET_DATE_IN_FUTURE',
            'Tanggal terpenuhi tidak boleh di masa depan.',
            ref,
          );
        if (dto.evidenceDocId) {
          evidenceDocId = BigInt(dto.evidenceDocId);
          const doc = await tx.document.findFirst({
            where: { id: evidenceDocId },
            select: { id: true },
          });
          if (!doc)
            throw err('INVALID_EVIDENCE', 'Dokumen bukti tidak ditemukan.', {
              type: 'documents',
              id: dto.evidenceDocId,
            });
        } else if (check.templateItem.evidenceRequired)
          throw err(
            'EVIDENCE_REQUIRED',
            `Bukti wajib dilampirkan untuk "${check.templateItem.label}".`,
            ref,
          );
      }
      await tx.readinessCheck.update({
        where: { id: checkId },
        data: { isMet: dto.met, source: 'manual', metAt, evidenceDocId },
      });
      await this.activity.record(
        {
          entityType: 'production_records',
          entityId: id,
          action: dto.met
            ? 'production.readiness_met'
            : 'production.readiness_unmet',
          after: {
            checkId,
            label: check.templateItem.label,
            metAt,
            by: user.id,
          },
        },
        tx,
      );
    });
    return this.get(id, ability);
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.productionRecord.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!found) return notFound('Catatan produksi');
    await this.lock(tx, id);
    const current = await tx.productionRecord.findFirstOrThrow({
      where: { id },
      select: { status: true },
    });
    if (current.status === 'menunggu') await this.sync(tx, id);
    const batchStates = await tx.productionBatch.findMany({
      where: { productionRecordId: id, deletedAt: null },
      select: { status: true },
    });
    const rec = await tx.productionRecord.findFirstOrThrow({
      where: { id },
      include: {
        poItem: { include: { po: true } },
        readinessChecksByProductionRecord: {
          where: { deletedAt: null },
          include: { templateItem: true },
        },
      },
    });
    const shortages = await materialShortages(tx, rec.poItemId);
    const unmet = rec.readinessChecksByProductionRecord
      .filter(
        (c) =>
          c.templateItem.isRequired &&
          !c.isMet &&
          // kekurangan bahan sudah dijelaskan per bahan; label umum tidak diulang
          !(
            shortages.length &&
            c.templateItem.autoEvent &&
            c.templateItem.autoEvent in INVENTORY_EVENTS
          ),
      )
      .sort(
        (a, b) => (a.templateItem.sortNo ?? 0) - (b.templateItem.sortNo ?? 0),
      )
      .map((c) => c.templateItem.label);
    const ctx: ProductionCtx = {
      recordId: id,
      poStatus: rec.poItem.po.status,
      poType: rec.poItem.po.poType,
      unmetLabels: unmet,
      materialShortages: shortages,
      packagingIssue: await this.packagingIssue(tx, rec.poItem.productId),
      batchCount: batchStates.length,
      batchesInProgress: batchStates.filter((b) =>
        ['menunggu', 'produksi', 'tertunda'].includes(b.status),
      ).length,
    };
    return {
      status: rec.status as ProductionStatus,
      ctx,
      record: rec as unknown as Record<string, unknown>,
    };
  }

  private async cancelDeadlines(tx: DbTx, id: bigint, reason: string) {
    const rows = await tx.deadline.findMany({
      where: {
        entityType: 'production_records',
        entityId: id,
        status: { in: ['berjalan', 'terlewat'] },
      },
      select: { id: true },
    });
    for (const r of rows) await this.deadlines.cancel(tx, r.id, reason);
  }

  /**
   * FR-OP-04: kekurangan qty (aktual < qty PO) membuat draft rekonsiliasi jenis "kurang" untuk CS/Finance, lengkap dengan
   * qty awal dan aktual; nilai penyesuaian diisi pengusul. Idempoten per (PO, item). Kelebihan tidak membuat apa pun:
   * ia menunggu persetujuan klien pada Batch (BR-08).
   */
  private async openShortageReconciliation(
    tx: DbTx,
    rec: { poItemId: bigint; poItem: { poId: bigint; productId: bigint } },
    id: bigint,
  ) {
    const q = await quantities(tx, id);
    if (q.shortage === '0') return;
    const lastBatch = await tx.productionBatch.findFirst({
      where: { productionRecordId: id, deletedAt: null },
      orderBy: { id: 'desc' },
      select: { id: true, batchNo: true },
    });
    const exists = await tx.reconciliation.count({
      where: {
        poId: rec.poItem.poId,
        batchId: lastBatch?.id ?? null,
        reconType: 'kurang',
        deletedAt: null,
      },
    });
    if (exists) return;
    const basis = `Qty aktual ${q.actual} dari ${q.ordered} (kurang ${q.shortage}, toleransi ±${q.tolerancePct}%${
      q.outsideTolerance ? ', di luar toleransi' : ', dalam toleransi'
    }). Dibuat otomatis saat produksi selesai; isi nilai penyesuaian lalu ajukan.`;
    const created = await tx.reconciliation.create({
      data: {
        poId: rec.poItem.poId,
        batchId: lastBatch?.id ?? null,
        reconType: 'kurang',
        calculationBasis: basis,
        qtyInitial: new Prisma.Decimal(q.ordered),
        qtyActual: new Prisma.Decimal(q.actual),
        qtyDiff: new Prisma.Decimal(q.actual).minus(q.ordered),
        status: 'draft',
      },
    });
    await this.activity.record(
      {
        entityType: 'reconciliations',
        entityId: created.id,
        action: 'reconciliation.created',
        after: { poId: rec.poItem.poId, reconType: 'kurang', auto: true },
      },
      tx,
    );
    for (const role of ['CS', 'FINANCE'])
      await notify(
        tx,
        this.clock,
        { role },
        { type: 'reconciliations', id: created.id },
        'Produksi selesai dengan kekurangan qty; rekonsiliasi draft menunggu nilai penyesuaian.',
      );
  }

  /** Efek samping transisi di transaksi yang sama; satu-satunya tempat status catatan produksi berubah. */
  async persistTransition(
    id: bigint,
    to: ProductionStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const rec = await tx.productionRecord.findFirstOrThrow({
      where: { id },
      include: {
        poItem: { include: { po: true } },
        readinessChecksByProductionRecord: {
          where: { deletedAt: null },
          include: { templateItem: true },
        },
      },
    });
    const data: Prisma.ProductionRecordUncheckedUpdateInput = { status: to };
    if (input.action === 'mark_ready') {
      // ready_at = prasyarat wajib terakhir terpenuhi (BE spec §7); deadline 30 HK dihitung dari tanggal itu.
      const times = rec.readinessChecksByProductionRecord
        .filter((c) => c.templateItem.isRequired && c.metAt)
        .map((c) => c.metAt!.getTime());
      const readyAt = times.length
        ? new Date(Math.max(...times))
        : this.clock.now();
      data.readiness = 'siap';
      data.readyAt = readyAt;
      const ruleCode = DEADLINE_BY_PO_TYPE[rec.poItem.po.poType];
      const dl = ruleCode
        ? await this.deadlines.open(tx, {
            ruleCode,
            entityType: 'production_records',
            entityId: id,
            eventDate: readyAt,
          })
        : null;
      data.targetFinish = dl?.dueDate ?? null;
      await tx.purchaseOrderItem.update({
        where: { id: rec.poItemId },
        data: { status: 'siap' },
      });
    } else if (input.action === 'finish_production') {
      data.actualFinish = this.clock.today();
      const ruleCode = DEADLINE_BY_PO_TYPE[rec.poItem.po.poType];
      if (ruleCode)
        await this.deadlines.fulfilByEntity(
          tx,
          ruleCode,
          'production_records',
          id,
        );
      // Bila semua Batch sudah lulus QC sebelum produksi dinyatakan selesai, item langsung lulus (BR-09).
      const passed = await allBatchesPassed(tx, id);
      if (passed) data.status = 'lulus';
      await tx.purchaseOrderItem.update({
        where: { id: rec.poItemId },
        data: { status: passed ? 'siap_serah' : 'qc' },
      });
      await this.openShortageReconciliation(tx, rec, id);
    } else if (input.action === 'revert') {
      const note = input.note?.trim();
      if (!note)
        throw err(
          'NOTE_REQUIRED',
          'Catatan wajib diisi untuk membatalkan kesiapan.',
          {
            type: 'production_records',
            id: String(id),
          },
        );
      data.readiness = 'belum_siap';
      data.readyAt = null;
      data.targetFinish = null;
      await this.cancelDeadlines(tx, id, `Kesiapan dibatalkan: ${note}`);
      await tx.purchaseOrderItem.update({
        where: { id: rec.poItemId },
        data: { status: 'menunggu' },
      });
    }
    return tx.productionRecord.update({ where: { id }, data });
  }
}
