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
import { CLAIM_RULE } from '../delivery/delivery.service';
import { day, err, notify } from '../finance/finance.util';
import {
  CreateComplaintDto,
  ListComplaintsDto,
  UpdateComplaintDto,
} from './complaints.dto';
import {
  ComplaintCtx,
  ComplaintStatus,
  VISIBLE_TYPES,
} from './complaints.state';

const include = {
  client: { select: { id: true, legalName: true } },
  po: { select: { id: true, poNo: true } },
  batch: { select: { id: true, batchNo: true } },
  delivery: { select: { id: true, status: true } },
} satisfies Prisma.ComplaintInclude;

type Row = Prisma.ComplaintGetPayload<{ include: typeof include }>;

const FINAL = ['selesai', 'ditolak'];

/**
 * Komplain klien (FR-CP-01, BRD §16). Tiket terhubung ke klien, PO, Batch, dan penyerahan. Jenis "terlihat" (kurang qty,
 * kemasan rusak, cacat terlihat) wajib menunjuk penyerahan yang sudah diterima; bila dilaporkan setelah batas klaim DL-05
 * tiketnya ditandai di luar batas (`withinClaimWindow = false`), tidak ditolak. Cacat tersembunyi butuh bukti sebelum
 * diinvestigasi. Status hanya lewat transisi.
 */
@Injectable()
export class ComplaintsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'Complaint',
    ) as Prisma.ComplaintWhereInput;
  }

  private async present(row: Row) {
    // Batas klaim ditampilkan agar penanda "di luar batas" bisa dijelaskan; null bila tanpa penyerahan atau rule nonaktif.
    const dl = row.deliveryId
      ? await this.prisma.client.deadline.findFirst({
          where: {
            entityType: 'deliveries',
            entityId: row.deliveryId,
            rule: { code: CLAIM_RULE },
          },
          orderBy: { id: 'desc' },
          select: { dueDate: true },
        })
      : null;
    return {
      ...row,
      claimDueDate: dl?.dueDate ?? null,
      isOpen: !FINAL.includes(row.status),
    };
  }

  async list(q: ListComplaintsDto, ability: AppAbility) {
    const filters: Prisma.ComplaintWhereInput[] = [
      this.where(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.status) filters.push({ status: q.status });
    if (q.type) filters.push({ type: q.type });
    if (q.clientId) filters.push({ clientId: BigInt(q.clientId) });
    if (q.poId) filters.push({ poId: BigInt(q.poId) });
    if (q.batchId) filters.push({ batchId: BigInt(q.batchId) });
    if (q.deliveryId) filters.push({ deliveryId: BigInt(q.deliveryId) });
    if (q.open === '1') filters.push({ status: { notIn: FINAL } });
    if (q.open === '0') filters.push({ status: { in: FINAL } });
    if (q.outsideWindow === '1')
      filters.push({
        withinClaimWindow: false,
        type: { in: [...VISIBLE_TYPES] },
      });
    if (q.q)
      filters.push({
        OR: [
          { ticketNo: { contains: q.q, mode: 'insensitive' } },
          { description: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.complaint.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.complaint.count({ where }),
    ]);
    return paginated(
      await Promise.all(rows.map((r) => this.present(r))),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.complaint.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.where(ability, 'read')],
      },
      include,
    });
    if (!row) return notFound('Komplain');
    return this.present(row);
  }

  private async lock(tx: DbTx, id: bigint) {
    await tx.$queryRaw`SELECT id FROM complaints WHERE id = ${id} FOR UPDATE`;
  }

  /** Nomor tiket `KMP-YYYY-NNNNN` per tahun dengan advisory lock, supaya dua tiket bersamaan tidak bernomor sama. */
  private async nextNo(tx: DbTx) {
    const year = this.clock.today().getUTCFullYear();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'kmp_no_' + year}))`;
    const prefix = `KMP-${year}-`;
    const rows = await tx.$queryRaw<{ ticket_no: string }[]>`
      SELECT ticket_no FROM complaints WHERE ticket_no LIKE ${prefix + '%'}`;
    let max = 0;
    for (const { ticket_no } of rows) {
      const n = Number(ticket_no.slice(prefix.length));
      if (Number.isInteger(n)) max = Math.max(max, n);
    }
    return `${prefix}${String(max + 1).padStart(5, '0')}`;
  }

  async create(dto: CreateComplaintDto, user: AuthUser, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const reportedDate = day(dto.reportedDate);
      if (reportedDate > this.clock.today())
        throw err(
          'REPORTED_DATE_IN_FUTURE',
          'Tanggal komplain tidak boleh di masa depan.',
        );
      const visible = (VISIBLE_TYPES as readonly string[]).includes(dto.type);

      const delivery = dto.deliveryId
        ? await tx.delivery.findFirst({
            where: {
              AND: [
                { id: BigInt(dto.deliveryId), deletedAt: null },
                accessibleWhere(
                  ability,
                  'read',
                  'Delivery',
                ) as Prisma.DeliveryWhereInput,
              ],
            },
            include: {
              deliveryItemsByDelivery: {
                where: { deletedAt: null },
                select: { batchId: true },
              },
              handoverRecordsByDelivery: {
                where: { deletedAt: null },
                select: { receivedDate: true },
              },
            },
          })
        : null;
      if (dto.deliveryId && !delivery) return notFound('Penyerahan');

      const batch = dto.batchId
        ? await tx.productionBatch.findFirst({
            where: { id: BigInt(dto.batchId), deletedAt: null },
            select: {
              id: true,
              productionRecord: {
                select: { poItem: { select: { poId: true } } },
              },
            },
          })
        : null;
      if (dto.batchId && !batch) return notFound('Batch');

      // Semua tautan harus menunjuk PO yang sama.
      const poIds = [
        dto.poId ? BigInt(dto.poId) : null,
        delivery?.poId ?? null,
        batch?.productionRecord.poItem.poId ?? null,
      ].filter((v): v is bigint => v !== null);
      if (new Set(poIds).size > 1)
        throw err(
          'COMPLAINT_LINK_MISMATCH',
          'PO, penyerahan, dan Batch yang dipilih tidak saling berkaitan.',
        );
      if (
        delivery &&
        batch &&
        !delivery.deliveryItemsByDelivery.some((i) => i.batchId === batch.id)
      )
        throw err(
          'COMPLAINT_BATCH_NOT_IN_DELIVERY',
          'Batch tidak termasuk dalam penyerahan yang dipilih.',
        );

      const poId = poIds[0] ?? null;
      let clientId: bigint | null = dto.clientId ? BigInt(dto.clientId) : null;
      if (poId) {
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
          select: { clientId: true },
        });
        if (!po) return notFound('Purchase Order');
        if (clientId && clientId !== po.clientId)
          throw err(
            'COMPLAINT_LINK_MISMATCH',
            'Klien tidak sesuai dengan klien pemilik PO.',
          );
        clientId = po.clientId;
      } else {
        if (dto.type !== 'lainnya')
          throw err(
            'COMPLAINT_PO_REQUIRED',
            'Komplain jenis ini wajib terhubung ke PO, Batch, atau penyerahan.',
          );
        if (!clientId)
          throw err(
            'COMPLAINT_CLIENT_REQUIRED',
            'Klien wajib dipilih untuk komplain tanpa PO.',
          );
        const client = await tx.client.findFirst({
          where: { id: clientId, deletedAt: null },
          select: { id: true },
        });
        if (!client) return notFound('Klien');
      }

      // Jenis terlihat: batas klaim dihitung dari tanggal terima di BA Serah Terima (DL-05), bukan dari tanggal input.
      let within = true;
      if (visible) {
        if (!delivery)
          throw err(
            'COMPLAINT_DELIVERY_REQUIRED',
            'Komplain jenis terlihat wajib menunjuk penyerahan yang sudah diterima.',
          );
        const received = delivery.handoverRecordsByDelivery[0]?.receivedDate;
        if (delivery.status !== 'diterima' || !received)
          throw err(
            'COMPLAINT_DELIVERY_NOT_RECEIVED',
            'Penyerahan belum diterima klien (BA Serah Terima belum tercatat).',
            { type: 'deliveries', id: String(delivery.id) },
          );
        if (reportedDate < received)
          throw err(
            'COMPLAINT_BEFORE_RECEIVED',
            'Tanggal komplain tidak boleh sebelum tanggal terima di BA.',
            { type: 'deliveries', id: String(delivery.id) },
          );
        const dl = await tx.deadline.findFirst({
          where: {
            entityType: 'deliveries',
            entityId: delivery.id,
            rule: { code: CLAIM_RULE },
          },
          orderBy: { id: 'desc' },
          select: { dueDate: true },
        });
        // Tanpa deadline (rule DL-05 nonaktif) batas tak dapat dinilai; tiket dianggap dalam batas.
        within = !dl || reportedDate <= dl.dueDate;
      }

      const row = await tx.complaint.create({
        data: {
          ticketNo: await this.nextNo(tx),
          clientId,
          poId,
          batchId: batch?.id ?? null,
          deliveryId: delivery?.id ?? null,
          type: dto.type,
          reportedDate,
          withinClaimWindow: within,
          description: dto.description,
          status: 'baru',
        },
        include,
      });
      await this.activity.record(
        {
          entityType: 'complaints',
          entityId: row.id,
          action: 'complaint.created',
          after: {
            ticketNo: row.ticketNo,
            type: dto.type,
            poId,
            batchId: row.batchId,
            deliveryId: row.deliveryId,
            withinClaimWindow: within,
            by: user.id,
          },
        },
        tx,
      );
      await notify(
        tx,
        this.clock,
        { role: 'OPS' },
        { type: 'complaints', id: row.id },
        within
          ? `Komplain baru ${row.ticketNo}: perlu investigasi.`
          : `Komplain baru ${row.ticketNo}: dilaporkan di luar batas klaim.`,
      );
      return this.present(row);
    });
  }

  /** Uraian dan resolusi dapat diubah selama tiket belum final. Tautan dan jenis tetap karena menentukan batas klaim. */
  async update(
    id: bigint,
    dto: UpdateComplaintDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.lock(tx, id);
      const before = await tx.complaint.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!before) return notFound('Komplain');
      if (FINAL.includes(before.status))
        throw err(
          'COMPLAINT_FINAL',
          'Komplain yang sudah selesai atau ditolak tidak dapat diubah.',
          { type: 'complaints', id: String(id) },
        );
      const row = await tx.complaint.update({
        where: { id },
        data: { description: dto.description, resolution: dto.resolution },
        include,
      });
      await this.activity.record(
        {
          entityType: 'complaints',
          entityId: id,
          action: 'complaint.updated',
          before: {
            description: before.description,
            resolution: before.resolution,
          },
          after: { by: user.id, ...dto },
        },
        tx,
      );
      return this.present(row);
    });
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.complaint.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!found) return notFound('Komplain');
    await this.lock(tx, id);
    const c = await tx.complaint.findFirstOrThrow({ where: { id } });
    const evidenceCount = await tx.documentLink.count({
      where: { entityType: 'complaints', entityId: id, deletedAt: null },
    });
    const ctx: ComplaintCtx = {
      complaintId: id,
      type: c.type,
      evidenceCount,
      resolution: c.resolution,
    };
    return {
      status: c.status as ComplaintStatus,
      ctx,
      record: c as unknown as Record<string, unknown>,
    };
  }

  /** Efek samping transisi di transaksi yang sama; satu-satunya tempat kolom status berubah. */
  async persistTransition(
    id: bigint,
    to: ComplaintStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const c = await tx.complaint.findFirstOrThrow({ where: { id } });
    const data: Prisma.ComplaintUncheckedUpdateInput = { status: to };
    if (input.action === 'reject') {
      const n = input.note?.trim();
      if (!n)
        throw err('NOTE_REQUIRED', 'Alasan penolakan wajib diisi.', {
          type: 'complaints',
          id: String(id),
        });
      data.resolution = n;
      data.resolvedDate = this.clock.today();
    } else if (input.action === 'resolve') {
      data.resolvedDate = this.clock.today();
    }
    const row = await tx.complaint.update({ where: { id }, data });
    if (
      (input.action === 'resolve' || input.action === 'reject') &&
      c.createdBy
    )
      await notify(
        tx,
        this.clock,
        { userId: c.createdBy },
        { type: 'complaints', id },
        input.action === 'resolve'
          ? `Komplain ${c.ticketNo} selesai ditangani.`
          : `Komplain ${c.ticketNo} ditolak.`,
      );
    return row;
  }
}
