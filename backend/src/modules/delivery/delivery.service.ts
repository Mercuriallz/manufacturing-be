import { Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import { DeadlineEngine } from '../deadlines/deadline-engine.service';
import { day, err, notify } from '../finance/finance.util';
import {
  CreateDeliveryDto,
  ListDeliveriesDto,
  RecordHandoverDto,
  UpdateDeliveryDto,
} from './delivery.dto';
import { DeliveryBlocker, DeliveryCtx, DeliveryStatus } from './delivery.state';

/** Aturan DL-05: klaim cacat terlihat / kurang qty, 7 Hari Kalender sejak tanggal terima di BA. */
export const CLAIM_RULE = 'DL-05';

const include = {
  po: {
    select: {
      id: true,
      poNo: true,
      status: true,
      poType: true,
      clientId: true,
      client: { select: { id: true, legalName: true } },
    },
  },
  deliveryItemsByDelivery: {
    where: { deletedAt: null },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      deliveryId: true,
      poItemId: true,
      batchId: true,
      qty: true,
      batch: { select: { batchNo: true, status: true, qtyActual: true } },
      poItem: { select: { qtyOrdered: true, uom: true, status: true } },
    },
  },
  handoverRecordsByDelivery: {
    where: { deletedAt: null },
    orderBy: { id: 'desc' },
    take: 1,
    select: {
      id: true,
      deliveryId: true,
      receivedDate: true,
      receiverName: true,
      baDocId: true,
    },
  },
} satisfies Prisma.DeliveryInclude;

type Row = Prisma.DeliveryGetPayload<{ include: typeof include }>;

const D = (v: string | number) => new Prisma.Decimal(v);
const ZERO = D(0);

interface ItemInput {
  batchId: bigint;
  qty: Prisma.Decimal;
}

/**
 * Penyerahan dan serah terima (FR-DL-01/02, BR-08/09/10). Status hanya lewat transisi; "diterima" butuh BA Serah Terima
 * (tanggal terima + penerima + dokumen) yang sekaligus menjadi tanggal peristiwa DL-05. Qty serah dicatat per Batch dan
 * tidak boleh melebihi qty aktual Batch maupun qty PO (kecuali kelebihan sudah disetujui klien, BR-08).
 */
@Injectable()
export class DeliveryService {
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
      'Delivery',
    ) as Prisma.DeliveryWhereInput;
  }

  private async present(row: Row) {
    const { deliveryItemsByDelivery, handoverRecordsByDelivery, ...rest } = row;
    const claim = await this.prisma.client.deadline.findFirst({
      where: {
        entityType: 'deliveries',
        entityId: row.id,
        rule: { code: CLAIM_RULE },
      },
      orderBy: { id: 'desc' },
      select: { dueDate: true, status: true },
    });
    return {
      ...rest,
      items: deliveryItemsByDelivery.map(({ batch, poItem, ...i }) => ({
        ...i,
        batchNo: batch.batchNo,
        batchStatus: batch.status,
        batchQtyActual: batch.qtyActual,
        qtyOrdered: poItem.qtyOrdered,
        uom: poItem.uom,
      })),
      handover: handoverRecordsByDelivery[0] ?? null,
      claimDeadline: claim,
    };
  }

  async list(q: ListDeliveriesDto, ability: AppAbility) {
    const filters: Prisma.DeliveryWhereInput[] = [
      this.where(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.status) filters.push({ status: q.status });
    if (q.method) filters.push({ method: q.method });
    if (q.poId) filters.push({ poId: BigInt(q.poId) });
    if (q.clientId) filters.push({ po: { clientId: BigInt(q.clientId) } });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.delivery.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.delivery.count({ where }),
    ]);
    return paginated(
      await Promise.all(rows.map((r) => this.present(r))),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.delivery.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.where(ability, 'read')],
      },
      include,
    });
    if (!row) return notFound('Penyerahan');
    return this.present(row);
  }

  private async lock(tx: DbTx, id: bigint) {
    await tx.$queryRaw`SELECT id FROM deliveries WHERE id = ${id} FOR UPDATE`;
  }

  /**
   * Prasyarat BR-09/BR-10 untuk daftar item: PO aktif, Batch lulus QC, qty aktual tercatat, dan pelunasan PO terverifikasi
   * (ada invoice pelunasan dan semuanya lunas). Mengembalikan alasan, tidak melempar, agar dipakai guard transisi juga.
   */
  private async readiness(
    tx: DbTx,
    poId: bigint,
    batchIds: bigint[],
  ): Promise<DeliveryBlocker[]> {
    const out: DeliveryBlocker[] = [];
    const po = await tx.purchaseOrder.findFirst({
      where: { id: poId, deletedAt: null },
      select: { status: true },
    });
    if (!po || po.status !== 'aktif')
      out.push({
        code: 'PO_NOT_ACTIVE',
        message: 'Purchase Order belum berstatus aktif.',
        ref: { type: 'purchase_orders', id: String(poId) },
      });
    const batches = await tx.productionBatch.findMany({
      where: { id: { in: batchIds }, deletedAt: null },
      select: { id: true, batchNo: true, status: true, qtyActual: true },
    });
    for (const b of batches) {
      const ref = { type: 'production_batches', id: String(b.id) };
      if (b.status !== 'lulus')
        out.push({
          code: 'BATCH_QC_NOT_PASSED',
          message: `Batch ${b.batchNo} belum lulus QC.`,
          ref,
        });
      if (b.qtyActual === null)
        out.push({
          code: 'BATCH_ACTUAL_QTY_MISSING',
          message: `Qty aktual Batch ${b.batchNo} belum tercatat.`,
          ref,
        });
    }
    const invoices = await tx.invoice.findMany({
      where: {
        poId,
        invoiceType: 'pelunasan',
        deletedAt: null,
        status: { not: 'batal' },
      },
      select: { status: true },
    });
    if (!invoices.length || invoices.some((i) => i.status !== 'lunas'))
      out.push({
        code: 'PAYMENT_NOT_VERIFIED',
        message: !invoices.length
          ? 'Belum ada invoice pelunasan untuk PO ini.'
          : 'Pelunasan belum terverifikasi lunas.',
        ref: { type: 'purchase_orders', id: String(poId) },
      });
    return out;
  }

  /**
   * Validasi item: Batch harus berasal dari PO; qty > 0; total serah per Batch ≤ qty aktual; total per item PO ≤ qty PO,
   * kecuali ada Batch item itu yang kelebihannya disetujui klien (BR-08). `excludeDeliveryId` dipakai saat item diganti.
   * Baris Batch dikunci agar dua penyerahan bersamaan tidak sama-sama lolos.
   */
  private async validateItems(
    tx: DbTx,
    poId: bigint,
    items: ItemInput[],
    excludeDeliveryId?: bigint,
  ) {
    const batchIds = [...new Set(items.map((i) => i.batchId))];
    if (batchIds.length !== items.length)
      throw err(
        'DELIVERY_DUPLICATE_BATCH',
        'Satu Batch hanya boleh muncul sekali dalam satu penyerahan.',
      );
    await tx.$queryRaw`SELECT id FROM production_batches WHERE id IN (${Prisma.join(batchIds)}) FOR UPDATE`;
    const batches = await tx.productionBatch.findMany({
      where: { id: { in: batchIds }, deletedAt: null },
      select: {
        id: true,
        batchNo: true,
        qtyActual: true,
        productionRecord: {
          select: { poItemId: true, poItem: { select: { poId: true } } },
        },
      },
    });
    const byId = new Map(batches.map((b) => [b.id, b]));
    const itemIdOf = new Map<bigint, bigint>();
    for (const it of items) {
      const b = byId.get(it.batchId);
      const ref = { type: 'production_batches', id: String(it.batchId) };
      if (!b) throw err('BATCH_NOT_FOUND', 'Batch tidak ditemukan.', ref);
      if (b.productionRecord.poItem.poId !== poId)
        throw err(
          'DELIVERY_BATCH_MISMATCH',
          `Batch ${b.batchNo} tidak berasal dari PO ini.`,
          ref,
        );
      if (it.qty.lte(ZERO))
        throw err(
          'DELIVERY_QTY_INVALID',
          `Qty Batch ${b.batchNo} harus lebih dari 0.`,
          ref,
        );
      itemIdOf.set(it.batchId, b.productionRecord.poItemId);
    }

    const prior = await tx.deliveryItem.findMany({
      where: {
        deletedAt: null,
        delivery: {
          deletedAt: null,
          ...(excludeDeliveryId && { id: { not: excludeDeliveryId } }),
        },
        OR: [
          { batchId: { in: batchIds } },
          { poItemId: { in: [...new Set(itemIdOf.values())] } },
        ],
      },
      select: { batchId: true, poItemId: true, qty: true },
    });
    const sum = (f: (p: (typeof prior)[number]) => boolean) =>
      prior.filter(f).reduce((a, p) => a.plus(p.qty), ZERO);

    for (const it of items) {
      const b = byId.get(it.batchId)!;
      const ref = { type: 'production_batches', id: String(it.batchId) };
      if (b.qtyActual !== null) {
        const total = sum((p) => p.batchId === it.batchId).plus(it.qty);
        if (total.gt(b.qtyActual))
          throw err(
            'DELIVERY_EXCEEDS_BATCH_QTY',
            `Qty serah Batch ${b.batchNo} (${total.toString()}) melebihi qty aktual (${b.qtyActual.toString()}).`,
            ref,
          );
      }
    }
    // Batas per item PO (BR-08): kelebihan hanya boleh bila ada persetujuan klien pada salah satu Batch item itu.
    for (const poItemId of new Set(itemIdOf.values())) {
      const poItem = await tx.purchaseOrderItem.findFirstOrThrow({
        where: { id: poItemId },
        select: {
          qtyOrdered: true,
          productionRecordsByPoItem: {
            select: {
              productionBatchesByProductionRecord: {
                where: { deletedAt: null },
                select: { excessClientApproved: true },
              },
            },
          },
        },
      });
      const excessApproved = poItem.productionRecordsByPoItem.some((r) =>
        r.productionBatchesByProductionRecord.some(
          (b) => b.excessClientApproved,
        ),
      );
      const total = sum((p) => p.poItemId === poItemId).plus(
        items
          .filter((i) => itemIdOf.get(i.batchId) === poItemId)
          .reduce((a, i) => a.plus(i.qty), ZERO),
      );
      if (!excessApproved && total.gt(poItem.qtyOrdered))
        throw err(
          'DELIVERY_EXCEEDS_ORDER_QTY',
          `Qty serah (${total.toString()}) melebihi qty PO (${poItem.qtyOrdered.toString()}); kelebihan butuh persetujuan klien tercatat.`,
          { type: 'purchase_order_items', id: String(poItemId) },
        );
    }
    return itemIdOf;
  }

  private parseItems(items: { batchId: string; qty: string }[]): ItemInput[] {
    return items.map((i) => ({ batchId: BigInt(i.batchId), qty: D(i.qty) }));
  }

  async create(dto: CreateDeliveryDto, user: AuthUser, ability: AppAbility) {
    const poId = BigInt(dto.poId);
    return this.prisma.client.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.findFirst({
        where: {
          AND: [
            { id: poId, deletedAt: null },
            accessibleWhere(
              ability,
              'read',
              'PurchaseOrder',
            ) as Prisma.PurchaseOrderWhereInput,
          ],
        },
        select: { id: true },
      });
      if (!po) return notFound('Purchase Order');
      const items = this.parseItems(dto.items);
      const itemIdOf = await this.validateItems(tx, poId, items);
      const blockers = await this.readiness(
        tx,
        poId,
        items.map((i) => i.batchId),
      );
      if (blockers.length)
        throw new BusinessRuleError(
          'DELIVERY_NOT_READY',
          'Penyerahan belum dapat dibuat.',
          blockers,
        );
      const row = await tx.delivery.create({
        data: {
          poId,
          method: dto.method,
          plannedDate: dto.plannedDate ? day(dto.plannedDate) : null,
          location: dto.location ?? null,
          status: 'disiapkan',
          deliveryItemsByDelivery: {
            create: items.map((i) => ({
              batchId: i.batchId,
              qty: i.qty,
              poItemId: itemIdOf.get(i.batchId)!,
            })),
          },
        },
        include,
      });
      await this.activity.record(
        {
          entityType: 'deliveries',
          entityId: row.id,
          action: 'delivery.created',
          after: { poId, method: dto.method, items: dto.items, by: user.id },
        },
        tx,
      );
      return this.present(row);
    });
  }

  /** Hanya saat "disiapkan": setelah dikirim atau diterima, isi penyerahan tidak boleh berubah diam-diam. */
  async update(
    id: bigint,
    dto: UpdateDeliveryDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.lock(tx, id);
      const before = await tx.delivery.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!before) return notFound('Penyerahan');
      if (before.status !== 'disiapkan')
        throw err(
          'DELIVERY_NOT_EDITABLE',
          'Penyerahan hanya dapat diubah saat berstatus disiapkan.',
          { type: 'deliveries', id: String(id) },
        );
      if (dto.items) {
        const items = this.parseItems(dto.items);
        const itemIdOf = await this.validateItems(tx, before.poId, items, id);
        const blockers = await this.readiness(
          tx,
          before.poId,
          items.map((i) => i.batchId),
        );
        if (blockers.length)
          throw new BusinessRuleError(
            'DELIVERY_NOT_READY',
            'Item penyerahan belum dapat diubah.',
            blockers,
          );
        await tx.deliveryItem.updateMany({
          where: { deliveryId: id, deletedAt: null },
          data: { deletedAt: this.clock.now() },
        });
        await tx.deliveryItem.createMany({
          data: items.map((i) => ({
            deliveryId: id,
            batchId: i.batchId,
            qty: i.qty,
            poItemId: itemIdOf.get(i.batchId)!,
          })),
        });
      }
      const row = await tx.delivery.update({
        where: { id },
        data: {
          method: dto.method,
          plannedDate:
            dto.plannedDate === undefined
              ? undefined
              : dto.plannedDate
                ? day(dto.plannedDate)
                : null,
          location: dto.location,
        },
        include,
      });
      await this.activity.record(
        {
          entityType: 'deliveries',
          entityId: id,
          action: 'delivery.updated',
          before: {
            method: before.method,
            plannedDate: before.plannedDate,
            location: before.location,
          },
          after: { by: user.id, ...dto },
        },
        tx,
      );
      return this.present(row);
    });
  }

  /**
   * Mencatat BA Serah Terima: tanggal terima (peristiwa, tidak di masa depan), penerima, dan dokumen BA. Status "diterima"
   * tetap lewat transisi `receive`. Penyerahan dikirim baru boleh dicatat terima setelah berstatus dikirim.
   */
  async recordHandover(
    id: bigint,
    dto: RecordHandoverDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.lock(tx, id);
      const d = await tx.delivery.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!d) return notFound('Penyerahan');
      const ref = { type: 'deliveries', id: String(id) };
      if (d.status === 'diterima')
        throw err(
          'DELIVERY_ALREADY_RECEIVED',
          'Penyerahan sudah diterima; BA tidak dapat diubah.',
          ref,
        );
      if (d.method === 'dikirim' && d.status !== 'dikirim')
        throw err(
          'DELIVERY_NOT_SHIPPED',
          'Penyerahan dikirim harus ditandai dikirim lebih dulu.',
          ref,
        );
      const receivedDate = day(dto.receivedDate);
      if (receivedDate > this.clock.today())
        throw err(
          'RECEIVED_DATE_IN_FUTURE',
          'Tanggal terima tidak boleh di masa depan.',
          ref,
        );
      const baDocId = BigInt(dto.baDocId);
      const doc = await tx.document.findFirst({
        where: { id: baDocId },
        select: { id: true },
      });
      if (!doc)
        throw err('INVALID_BA_DOCUMENT', 'Dokumen BA tidak ditemukan.', {
          type: 'documents',
          id: dto.baDocId,
        });
      const existing = await tx.handoverRecord.findFirst({
        where: { deliveryId: id, deletedAt: null },
      });
      const data = {
        receivedDate,
        receiverName: dto.receiverName,
        baDocId,
      };
      if (existing)
        await tx.handoverRecord.update({ where: { id: existing.id }, data });
      else
        await tx.handoverRecord.create({ data: { deliveryId: id, ...data } });
      await this.activity.record(
        {
          entityType: 'deliveries',
          entityId: id,
          action: 'delivery.handover_recorded',
          before: existing
            ? {
                receivedDate: existing.receivedDate,
                receiverName: existing.receiverName,
                baDocId: existing.baDocId,
              }
            : undefined,
          after: { ...dto, by: user.id },
        },
        tx,
      );
      const row = await tx.delivery.findFirstOrThrow({
        where: { id },
        include,
      });
      return this.present(row);
    });
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.delivery.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!found) return notFound('Penyerahan');
    await this.lock(tx, id);
    const d = await tx.delivery.findFirstOrThrow({
      where: { id },
      include: {
        deliveryItemsByDelivery: { where: { deletedAt: null } },
        handoverRecordsByDelivery: { where: { deletedAt: null } },
      },
    });
    const items = d.deliveryItemsByDelivery;
    const h = d.handoverRecordsByDelivery[0];
    const ctx: DeliveryCtx = {
      deliveryId: id,
      method: d.method as DeliveryCtx['method'],
      hasItems: items.length > 0,
      readinessBlockers: items.length
        ? await this.readiness(
            tx,
            d.poId,
            items.map((i) => i.batchId),
          )
        : [],
      hasHandover: !!(h && h.receiverName?.trim() && h.baDocId),
    };
    return {
      status: d.status as DeliveryStatus,
      ctx,
      record: d as unknown as Record<string, unknown>,
    };
  }

  /** Efek samping transisi di transaksi yang sama; satu-satunya tempat kolom status berubah. */
  async persistTransition(
    id: bigint,
    to: DeliveryStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const d = await tx.delivery.update({
      where: { id },
      data: { status: to },
      include: {
        deliveryItemsByDelivery: { where: { deletedAt: null } },
        handoverRecordsByDelivery: { where: { deletedAt: null } },
        po: { select: { poNo: true } },
      },
    });
    if (input.action !== 'receive') return d;

    const handover = d.handoverRecordsByDelivery[0];
    // qty_delivered item PO = jumlah qty serah dari penyerahan yang sudah diterima (turunan, bukan input).
    for (const poItemId of new Set(
      d.deliveryItemsByDelivery.map((i) => i.poItemId),
    )) {
      const received = await tx.deliveryItem.findMany({
        where: {
          poItemId,
          deletedAt: null,
          delivery: { deletedAt: null, status: 'diterima' },
        },
        select: { qty: true },
      });
      const qtyDelivered = received.reduce((a, r) => a.plus(r.qty), ZERO);
      const item = await tx.purchaseOrderItem.findFirstOrThrow({
        where: { id: poItemId },
      });
      // Item selesai diserahkan bila produksinya sudah siap serah dan seluruh qty aktual Batch lulus sudah diterima klien.
      const passed = await tx.productionBatch.findMany({
        where: {
          status: 'lulus',
          deletedAt: null,
          productionRecord: { poItemId },
        },
        select: { qtyActual: true },
      });
      const passedQty = passed.reduce(
        (a, b) => a.plus(b.qtyActual ?? ZERO),
        ZERO,
      );
      const complete =
        item.status === 'siap_serah' && qtyDelivered.gte(passedQty);
      await tx.purchaseOrderItem.update({
        where: { id: poItemId },
        data: {
          qtyDelivered,
          ...(complete && { status: 'diserahkan' }),
        },
      });
    }
    // DL-05: tanggal peristiwa = tanggal terima di BA, bukan tanggal input.
    const dl = await this.deadlines.open(tx, {
      ruleCode: CLAIM_RULE,
      entityType: 'deliveries',
      entityId: id,
      eventDate: handover.receivedDate,
    });
    await notify(
      tx,
      this.clock,
      { role: 'CS' },
      { type: 'deliveries', id },
      dl
        ? `${d.po.poNo}: produk diterima klien. Batas klaim cacat terlihat/kurang qty ${dl.dueDate.toISOString().slice(0, 10)}.`
        : `${d.po.poNo}: produk diterima klien.`,
    );
    return d;
  }
}
