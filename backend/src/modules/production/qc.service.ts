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
import { day, err, notify } from '../finance/finance.util';
import {
  CreateRetainedDto,
  ListQcDto,
  ListRetainedDto,
  UpdateQcDto,
  UpdateRetainedDto,
} from './batches.dto';
import { allBatchesPassed } from './production.util';
import { QcCtx, QcStatus } from './qc.state';

const qcInclude = {
  batch: { select: { id: true, batchNo: true, status: true } },
} satisfies Prisma.QcRecordInclude;
const retainedInclude = {
  batch: { select: { id: true, batchNo: true } },
} satisfies Prisma.RetainedSampleInclude;
const RETAIN_BATCH_STATES = ['selesai', 'menunggu_qc', 'lulus', 'gagal'];

/**
 * QC per Batch (FR-QC-01) dan retained sample (FR-QC-02). Setiap pemeriksaan ulang menjadi percobaan baru sehingga
 * riwayat utuh. "Lulus QC" butuh tanggal, hasil, dan dokumen; hasilnya menggerakkan status Batch dan item PO (BR-09).
 */
@Injectable()
export class QcService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
  ) {}

  private qcWhere(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'QcRecord',
    ) as Prisma.QcRecordWhereInput;
  }

  private retainedWhere(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'RetainedSample',
    ) as Prisma.RetainedSampleWhereInput;
  }

  async list(q: ListQcDto, ability: AppAbility) {
    const filters: Prisma.QcRecordWhereInput[] = [
      this.qcWhere(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.status) filters.push({ status: q.status });
    if (q.batchId) filters.push({ batchId: BigInt(q.batchId) });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.qcRecord.findMany({
        where,
        include: qcInclude,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.qcRecord.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.qcRecord.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.qcWhere(ability, 'read')],
      },
      include: qcInclude,
    });
    if (!row) return notFound('Catatan QC');
    return row;
  }

  private async lockQc(tx: DbTx, id: bigint) {
    await tx.$queryRaw`SELECT id FROM qc_records WHERE id = ${id} FOR UPDATE`;
  }

  /** Isi tanggal, hasil, dan dokumen sebelum dinyatakan lulus/tidak lulus. Percobaan yang sudah diputuskan terkunci. */
  async update(id: bigint, dto: UpdateQcDto, ability: AppAbility) {
    await this.prisma.client.$transaction(async (tx) => {
      await this.lockQc(tx, id);
      const before = await tx.qcRecord.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.qcWhere(ability, 'update')],
        },
      });
      if (!before) return notFound('Catatan QC');
      const ref = { type: 'qc_records', id: String(id) };
      if (!['menunggu', 'pemeriksaan'].includes(before.status))
        throw err(
          'QC_LOCKED',
          'Hasil QC yang sudah diputuskan tidak dapat diubah; gunakan pemeriksaan ulang.',
          ref,
        );
      const data: Prisma.QcRecordUncheckedUpdateInput = {};
      if (dto.qcDate !== undefined) {
        if (dto.qcDate && day(dto.qcDate) > this.clock.today())
          throw err(
            'QC_DATE_IN_FUTURE',
            'Tanggal pemeriksaan tidak boleh di masa depan.',
            ref,
          );
        data.qcDate = dto.qcDate ? day(dto.qcDate) : null;
      }
      if (dto.result !== undefined) data.result = dto.result;
      if (dto.resultDocId !== undefined) {
        if (dto.resultDocId) {
          const doc = await tx.document.findFirst({
            where: { id: BigInt(dto.resultDocId) },
            select: { id: true },
          });
          if (!doc)
            throw err(
              'INVALID_EVIDENCE',
              'Dokumen hasil QC tidak ditemukan.',
              ref,
            );
        }
        data.resultDocId = dto.resultDocId ? BigInt(dto.resultDocId) : null;
      }
      const after = await tx.qcRecord.update({ where: { id }, data });
      await this.activity.record(
        {
          entityType: 'qc_records',
          entityId: id,
          action: 'qc.updated',
          before,
          after,
        },
        tx,
      );
    });
    return this.get(id, ability);
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.qcRecord.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!found) return notFound('Catatan QC');
    await this.lockQc(tx, id);
    const q = await tx.qcRecord.findFirstOrThrow({ where: { id } });
    const ctx: QcCtx = {
      qcId: id,
      qcDate: q.qcDate ? q.qcDate.toISOString().slice(0, 10) : null,
      result: q.result,
      hasResultDoc: q.resultDocId !== null,
    };
    return {
      status: q.status as QcStatus,
      ctx,
      record: q as unknown as Record<string, unknown>,
    };
  }

  /** Hasil QC menggerakkan Batch; semua Batch lulus → item PO siap diserahkan (BR-09). */
  async persistTransition(
    id: bigint,
    to: QcStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const qc = await tx.qcRecord.findFirstOrThrow({
      where: { id },
      include: {
        batch: {
          include: {
            productionRecord: {
              select: { id: true, poItemId: true, status: true },
            },
          },
        },
      },
    });
    const batch = qc.batch;
    const rec = batch.productionRecord;
    const batchRef = { type: 'production_batches', id: String(batch.id) };
    if (input.action === 'start' && batch.status !== 'menunggu_qc')
      throw err('BATCH_NOT_IN_QC', 'Batch belum diajukan ke QC.', batchRef);
    if (input.action === 'pass') {
      await tx.productionBatch.update({
        where: { id: batch.id },
        data: { status: 'lulus' },
      });
      if (rec.status === 'selesai' && (await allBatchesPassed(tx, rec.id))) {
        await tx.productionRecord.update({
          where: { id: rec.id },
          data: { status: 'lulus' },
        });
        await tx.purchaseOrderItem.update({
          where: { id: rec.poItemId },
          data: { status: 'siap_serah' },
        });
      }
      for (const role of ['CS', 'FINANCE'])
        await notify(
          tx,
          this.clock,
          { role },
          { type: 'production_batches', id: batch.id },
          `Batch ${batch.batchNo} lulus QC.`,
        );
    } else if (input.action === 'fail') {
      await tx.productionBatch.update({
        where: { id: batch.id },
        data: { status: 'gagal' },
      });
      for (const role of ['DIR', 'CS'])
        await notify(
          tx,
          this.clock,
          { role },
          { type: 'production_batches', id: batch.id },
          `Batch ${batch.batchNo} tidak lulus QC.`,
        );
    } else if (input.action === 'recheck') {
      if (!input.note?.trim())
        throw err(
          'QC_RECHECK_NOTE_REQUIRED',
          'Pemeriksaan ulang wajib disertai catatan penyebab/penanganan.',
          { type: 'qc_records', id: String(id) },
        );
      await tx.qcRecord.create({
        data: {
          batchId: batch.id,
          attemptNo: qc.attemptNo + 1,
          status: 'menunggu',
        },
      });
      await tx.productionBatch.update({
        where: { id: batch.id },
        data: {
          status: 'menunggu_qc',
          deviationNotes: [
            batch.deviationNotes,
            `QC ulang: ${input.note.trim()}`,
          ]
            .filter(Boolean)
            .join('\n'),
        },
      });
    }
    return tx.qcRecord.update({ where: { id }, data: { status: to } });
  }

  // ---- Retained sample (FR-QC-02) ----

  async listRetained(q: ListRetainedDto, ability: AppAbility) {
    const filters: Prisma.RetainedSampleWhereInput[] = [
      this.retainedWhere(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.batchId) filters.push({ batchId: BigInt(q.batchId) });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.retainedSample.findMany({
        where,
        include: retainedInclude,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.retainedSample.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async getRetained(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.retainedSample.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.retainedWhere(ability, 'read')],
      },
      include: retainedInclude,
    });
    if (!row) return notFound('Retained sample');
    return row;
  }

  private async assertLocation(
    tx: DbTx,
    locationId: string,
    ref: { type: string; id: string },
  ) {
    const loc = await tx.inventoryLocation.findFirst({
      where: { id: BigInt(locationId), deletedAt: null },
      select: { id: true },
    });
    if (!loc)
      throw err(
        'LOCATION_NOT_FOUND',
        'Lokasi penyimpanan tidak ditemukan.',
        ref,
      );
  }

  async createRetained(
    dto: CreateRetainedDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    const id = await this.prisma.client.$transaction(async (tx) => {
      const batch = await tx.productionBatch.findFirst({
        where: { id: BigInt(dto.batchId), deletedAt: null },
        select: { id: true, status: true, batchNo: true },
      });
      if (!batch) return notFound('Batch');
      const ref = { type: 'production_batches', id: dto.batchId };
      if (!RETAIN_BATCH_STATES.includes(batch.status))
        throw err(
          'BATCH_NOT_PRODUCED',
          'Retained sample hanya dicatat untuk Batch yang sudah selesai diproduksi.',
          ref,
        );
      if (day(dto.retainUntil) <= this.clock.today())
        throw err(
          'RETAIN_UNTIL_PAST',
          'Masa simpan harus berakhir setelah hari ini.',
          ref,
        );
      if (dto.locationId) await this.assertLocation(tx, dto.locationId, ref);
      const created = await tx.retainedSample.create({
        data: {
          batchId: batch.id,
          qty: new Prisma.Decimal(dto.qty),
          locationId: dto.locationId ? BigInt(dto.locationId) : null,
          retainUntil: day(dto.retainUntil),
        },
      });
      await this.activity.record(
        {
          entityType: 'production_batches',
          entityId: batch.id,
          action: 'batch.retained_sample_added',
          after: { retainedSampleId: created.id, qty: dto.qty, by: user.id },
        },
        tx,
      );
      return created.id;
    });
    return this.getRetained(id, ability);
  }

  async updateRetained(
    id: bigint,
    dto: UpdateRetainedDto,
    ability: AppAbility,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      const before = await tx.retainedSample.findFirst({
        where: {
          AND: [
            { id },
            { deletedAt: null },
            this.retainedWhere(ability, 'update'),
          ],
        },
      });
      if (!before) return notFound('Retained sample');
      const ref = { type: 'production_batches', id: String(before.batchId) };
      if (dto.retainUntil && day(dto.retainUntil) <= this.clock.today())
        throw err(
          'RETAIN_UNTIL_PAST',
          'Masa simpan harus berakhir setelah hari ini.',
          ref,
        );
      if (dto.locationId) await this.assertLocation(tx, dto.locationId, ref);
      const data: Prisma.RetainedSampleUncheckedUpdateInput = {};
      if (dto.qty !== undefined) data.qty = new Prisma.Decimal(dto.qty);
      if (dto.locationId !== undefined)
        data.locationId = dto.locationId ? BigInt(dto.locationId) : null;
      if (dto.retainUntil !== undefined)
        data.retainUntil = day(dto.retainUntil);
      const after = await tx.retainedSample.update({ where: { id }, data });
      await this.activity.record(
        {
          entityType: 'production_batches',
          entityId: before.batchId,
          action: 'batch.retained_sample_updated',
          before,
          after,
        },
        tx,
      );
    });
    return this.getRetained(id, ability);
  }
}
