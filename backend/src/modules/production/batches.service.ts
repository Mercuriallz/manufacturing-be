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
import { day, err } from '../finance/finance.util';
import {
  CreateBatchDto,
  ExcessApprovalDto,
  ListBatchesDto,
  SetBatchDelayReasonDto,
  UpdateBatchDto,
} from './batches.dto';
import { BatchCtx, BatchStatus } from './batches.state';
import { materialShortages, quantities } from './production.util';

const include = {
  delayReason: { select: { id: true, name: true, requiresNote: true } },
  product: { select: { id: true, name: true, productCode: true } },
  productionRecord: {
    select: {
      status: true,
      poItem: {
        select: {
          po: {
            select: {
              id: true,
              poNo: true,
              client: { select: { id: true, legalName: true } },
            },
          },
        },
      },
    },
  },
  qcRecordsByBatch: {
    where: { deletedAt: null },
    select: {
      id: true,
      attemptNo: true,
      status: true,
      qcDate: true,
      result: true,
      resultDocId: true,
    },
    orderBy: { attemptNo: 'asc' },
  },
  retainedSamplesByBatch: {
    where: { deletedAt: null },
    select: { id: true, qty: true, retainUntil: true, locationId: true },
    orderBy: { id: 'asc' },
  },
  complaintsByBatch: {
    where: { deletedAt: null },
    select: {
      id: true,
      ticketNo: true,
      type: true,
      status: true,
      reportedDate: true,
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.ProductionBatchInclude;
type Row = Prisma.ProductionBatchGetPayload<{ include: typeof include }>;

/**
 * Batch produksi per item PO (FR-OP-03). Banyak Batch per item; `batch_no` unik. Batch dimulai hanya bila item sudah
 * Siap Produksi (BR-07). Status lewat state machine; qty aktual dan kendala dicatat di sini.
 */
@Injectable()
export class BatchesService {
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
      'ProductionBatch',
    ) as Prisma.ProductionBatchWhereInput;
  }

  private present(row: Row) {
    const { productionRecord, ...rest } = row;
    const { po } = productionRecord.poItem;
    const { client, ...poRest } = po;
    const {
      qcRecordsByBatch,
      retainedSamplesByBatch,
      complaintsByBatch,
      ...b
    } = rest;
    return {
      ...b,
      recordStatus: productionRecord.status,
      po: poRest,
      client,
      qcRecords: qcRecordsByBatch,
      retainedSamples: retainedSamplesByBatch,
      complaints: complaintsByBatch,
    };
  }

  async list(q: ListBatchesDto, ability: AppAbility) {
    const filters: Prisma.ProductionBatchWhereInput[] = [
      this.where(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.status) filters.push({ status: q.status });
    if (q.productionRecordId)
      filters.push({ productionRecordId: BigInt(q.productionRecordId) });
    if (q.productId) filters.push({ productId: BigInt(q.productId) });
    if (q.poId)
      filters.push({ productionRecord: { poItem: { poId: BigInt(q.poId) } } });
    if (q.clientId)
      filters.push({
        productionRecord: { poItem: { po: { clientId: BigInt(q.clientId) } } },
      });
    if (q.q) filters.push({ batchNo: { contains: q.q, mode: 'insensitive' } });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.productionBatch.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.productionBatch.count({ where }),
    ]);
    return paginated(
      rows.map((r) => this.present(r)),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.productionBatch.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.where(ability, 'read')],
      },
      include,
    });
    if (!row) return notFound('Batch');
    return this.present(row);
  }

  private async lockBatch(tx: DbTx, id: bigint) {
    await tx.$queryRaw`SELECT id FROM production_batches WHERE id = ${id} FOR UPDATE`;
  }

  private async assertBatchNoFree(tx: DbTx, batchNo: string, except?: bigint) {
    const dup = await tx.productionBatch.count({
      where: {
        batchNo,
        deletedAt: null,
        ...(except && { id: { not: except } }),
      },
    });
    if (dup)
      throw err('BATCH_NO_DUPLICATE', `Nomor Batch ${batchNo} sudah dipakai.`, {
        type: 'production_batches',
        id: '0',
      });
  }

  private assertNotFuture(date: string, ref: { type: string; id: string }) {
    if (day(date) > this.clock.today())
      throw err(
        'PRODUCTION_DATE_IN_FUTURE',
        'Tanggal produksi tidak boleh di masa depan.',
        ref,
      );
  }

  async create(dto: CreateBatchDto, user: AuthUser, ability: AppAbility) {
    const id = await this.prisma.client.$transaction(async (tx) => {
      const recordId = BigInt(dto.productionRecordId);
      await tx.$queryRaw`SELECT id FROM production_records WHERE id = ${recordId} FOR UPDATE`;
      const rec = await tx.productionRecord.findFirst({
        where: {
          AND: [
            { id: recordId },
            { deletedAt: null },
            accessibleWhere(
              ability,
              'update',
              'ProductionRecord',
            ) as Prisma.ProductionRecordWhereInput,
          ],
        },
        include: { poItem: { select: { productId: true } } },
      });
      if (!rec) return notFound('Catatan produksi');
      const ref = { type: 'production_records', id: String(recordId) };
      if (rec.status !== 'siap' && rec.status !== 'produksi')
        throw err(
          'PRODUCTION_NOT_READY',
          'Batch hanya dapat dibuat untuk item PO yang Siap Produksi atau sedang diproduksi.',
          ref,
        );
      await this.assertBatchNoFree(tx, dto.batchNo);
      if (dto.productionDate) this.assertNotFuture(dto.productionDate, ref);
      const created = await tx.productionBatch.create({
        data: {
          batchNo: dto.batchNo,
          productionRecordId: recordId,
          productId: rec.poItem.productId,
          qtyPlanned: new Prisma.Decimal(dto.qtyPlanned),
          productionDate: dto.productionDate ? day(dto.productionDate) : null,
          status: 'menunggu',
        },
      });
      await this.activity.record(
        {
          entityType: 'production_batches',
          entityId: created.id,
          action: 'batch.created',
          after: { batchNo: created.batchNo, by: user.id },
        },
        tx,
      );
      return created.id;
    });
    return this.get(id, ability);
  }

  /** Field yang boleh diubah bergantung status: rencana saat `menunggu`, hasil saat `produksi`/`tertunda`. */
  async update(id: bigint, dto: UpdateBatchDto, ability: AppAbility) {
    await this.prisma.client.$transaction(async (tx) => {
      await this.lockBatch(tx, id);
      const before = await tx.productionBatch.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!before) return notFound('Batch');
      const ref = { type: 'production_batches', id: String(id) };
      const plan =
        dto.batchNo !== undefined ||
        dto.qtyPlanned !== undefined ||
        dto.productionDate !== undefined;
      const result =
        dto.qtyActual !== undefined || dto.deviationNotes !== undefined;
      if (plan && before.status !== 'menunggu')
        throw err(
          'BATCH_PLAN_LOCKED',
          'Rencana Batch (nomor, qty rencana, tanggal produksi) hanya dapat diubah sebelum dimulai.',
          ref,
        );
      if (result && !['produksi', 'tertunda'].includes(before.status))
        throw err(
          'BATCH_RESULT_LOCKED',
          'Qty aktual hanya dapat diisi saat Batch sedang diproduksi atau tertunda.',
          ref,
        );
      if (dto.batchNo && dto.batchNo !== before.batchNo)
        await this.assertBatchNoFree(tx, dto.batchNo, id);
      if (dto.productionDate) this.assertNotFuture(dto.productionDate, ref);
      const data: Prisma.ProductionBatchUncheckedUpdateInput = {};
      if (dto.batchNo !== undefined) data.batchNo = dto.batchNo;
      if (dto.qtyPlanned !== undefined)
        data.qtyPlanned = new Prisma.Decimal(dto.qtyPlanned);
      if (dto.productionDate !== undefined)
        data.productionDate = dto.productionDate
          ? day(dto.productionDate)
          : null;
      if (dto.qtyActual !== undefined)
        data.qtyActual = new Prisma.Decimal(dto.qtyActual);
      if (dto.deviationNotes !== undefined)
        data.deviationNotes = dto.deviationNotes;
      const after = await tx.productionBatch.update({ where: { id }, data });
      await this.activity.record(
        {
          entityType: 'production_batches',
          entityId: id,
          action: 'batch.updated',
          before,
          after,
        },
        tx,
      );
    });
    return this.get(id, ability);
  }

  /** Penyebab kendala (BRD §23). `null` menghapus; "Lainnya" wajib catatan. Transisi `delay` memeriksanya. */
  async setDelayReason(
    id: bigint,
    dto: SetBatchDelayReasonDto,
    ability: AppAbility,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      await this.lockBatch(tx, id);
      const before = await tx.productionBatch.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!before) return notFound('Batch');
      const ref = { type: 'production_batches', id: String(id) };
      if (!['produksi', 'tertunda'].includes(before.status))
        throw err(
          'BATCH_DELAY_LOCKED',
          'Penyebab kendala hanya dicatat saat Batch diproduksi atau tertunda.',
          ref,
        );
      let reasonId: bigint | null = null;
      if (dto.delayReasonId !== null) {
        const reason = await tx.delayReason.findFirst({
          where: { id: BigInt(dto.delayReasonId), deletedAt: null },
        });
        if (!reason)
          throw err(
            'DELAY_REASON_INVALID',
            'Penyebab kendala tidak ditemukan.',
            ref,
          );
        if (reason.requiresNote && !dto.note?.trim())
          throw err(
            'DELAY_NOTE_REQUIRED',
            'Penyebab "Lainnya" wajib disertai catatan.',
            ref,
          );
        reasonId = reason.id;
      }
      const after = await tx.productionBatch.update({
        where: { id },
        data: {
          delayReasonId: reasonId,
          delayNote: reasonId ? (dto.note?.trim() ?? null) : null,
        },
      });
      await this.activity.record(
        {
          entityType: 'production_batches',
          entityId: id,
          action: 'batch.delay_reason_set',
          before,
          after,
        },
        tx,
      );
    });
    return this.get(id, ability);
  }

  /**
   * Kelebihan qty menunggu persetujuan klien (BR-08). Persetujuan dicatat dengan bukti; hanya bila memang ada kelebihan.
   * Diinterpretasikan sebagai pekerjaan Mgr Ops (CS hanya baca pada modul produksi).
   */
  async approveExcess(
    id: bigint,
    dto: ExcessApprovalDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      await this.lockBatch(tx, id);
      const before = await tx.productionBatch.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!before) return notFound('Batch');
      const ref = { type: 'production_batches', id: String(id) };
      const q = await quantities(tx, before.productionRecordId);
      if (q.excess === '0')
        throw err(
          'NO_EXCESS',
          'Tidak ada kelebihan qty pada item PO ini.',
          ref,
        );
      const doc = await tx.document.findFirst({
        where: { id: BigInt(dto.evidenceDocId) },
        select: { id: true },
      });
      if (!doc)
        throw err('INVALID_EVIDENCE', 'Dokumen bukti tidak ditemukan.', ref);
      await tx.productionBatch.update({
        where: { id },
        data: { excessClientApproved: true },
      });
      await this.activity.record(
        {
          entityType: 'production_batches',
          entityId: id,
          action: 'batch.excess_approved',
          before,
          after: { excess: q.excess, evidenceDocId: doc.id, by: user.id },
        },
        tx,
      );
    });
    return this.get(id, ability);
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.productionBatch.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!found) return notFound('Batch');
    await this.lockBatch(tx, id);
    const b = await tx.productionBatch.findFirstOrThrow({
      where: { id },
      include: {
        delayReason: { select: { requiresNote: true } },
        productionRecord: {
          select: {
            status: true,
            poItemId: true,
            poItem: { select: { po: { select: { status: true } } } },
          },
        },
      },
    });
    const ctx: BatchCtx = {
      batchId: id,
      recordStatus: b.productionRecord.status,
      poStatus: b.productionRecord.poItem.po.status,
      productionDate: b.productionDate
        ? b.productionDate.toISOString().slice(0, 10)
        : null,
      qtyActual: b.qtyActual ? b.qtyActual.toString() : null,
      delayReasonId: b.delayReasonId,
      delayRequiresNote: b.delayReason?.requiresNote ?? false,
      delayNote: b.delayNote,
      materialShortages: await materialShortages(
        tx,
        b.productionRecord.poItemId,
      ),
    };
    return {
      status: b.status as BatchStatus,
      ctx,
      record: b as unknown as Record<string, unknown>,
    };
  }

  /** Efek samping transisi Batch; satu-satunya tempat status Batch (selain hasil QC) berubah. */
  async persistTransition(
    id: bigint,
    to: BatchStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const b = await tx.productionBatch.findFirstOrThrow({
      where: { id },
      include: { productionRecord: { include: { poItem: true } } },
    });
    const data: Prisma.ProductionBatchUncheckedUpdateInput = { status: to };
    if (input.action === 'start') {
      const rec = b.productionRecord;
      if (rec.status === 'siap') {
        await tx.productionRecord.update({
          where: { id: rec.id },
          data: { status: 'produksi' },
        });
        await tx.purchaseOrderItem.update({
          where: { id: rec.poItemId },
          data: { status: 'produksi' },
        });
        await this.activity.record(
          {
            entityType: 'production_records',
            entityId: rec.id,
            action: 'production.started',
            after: { batchId: id },
          },
          tx,
        );
      }
      // DL-01: produksi pertama produk dimulai, deadline-nya terpenuhi (BR-05: bertolak dari peristiwa ini).
      await this.deadlines.fulfilByEntity(tx, 'DL-01', 'products', b.productId);
    } else if (input.action === 'resume') {
      data.delayReasonId = null;
      data.delayNote = null;
    } else if (input.action === 'submit_qc') {
      const exists = await tx.qcRecord.count({
        where: { batchId: id, deletedAt: null },
      });
      if (!exists)
        await tx.qcRecord.create({
          data: { batchId: id, attemptNo: 1, status: 'menunggu' },
        });
    }
    return tx.productionBatch.update({ where: { id }, data });
  }
}
