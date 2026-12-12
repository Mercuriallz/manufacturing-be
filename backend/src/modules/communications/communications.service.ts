import { Injectable } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import {
  accessibleWhere,
  canUnrestricted,
} from '../../common/authz/accessible';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import { DeadlineEngine } from '../deadlines/deadline-engine.service';
import { day, err, notify } from '../finance/finance.util';
import {
  CreateCommunicationDto,
  CreateFollowUpDto,
  ListCommunicationsDto,
  UpdateCommunicationDto,
} from './communications.dto';

/** Aturan SLA "Tindak lanjut klien" (nonaktif sampai perusahaan mengisi angkanya; tanpa angka deadline tidak dibuat). */
export const FOLLOW_UP_RULE = 'SLA-11';
export const FOLLOW_UP_ENTITY = 'communication_logs';

const include = {
  channel: { select: { id: true, kind: true } },
  client: { select: { id: true, legalName: true } },
  contact: { select: { id: true, name: true } },
  user: { select: { id: true, name: true } },
  followUpTask: {
    select: {
      id: true,
      title: true,
      status: true,
      picUserId: true,
      deadline: { select: { dueDate: true } },
    },
  },
  communicationAttachmentsByCommunicationLog: {
    where: { deletedAt: null },
    select: {
      documentId: true,
      document: { select: { id: true, name: true } },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.CommunicationLogInclude;

type Row = Prisma.CommunicationLogGetPayload<{ include: typeof include }>;

/**
 * Communication Log manual (FR-CM-01, FR-CM-07). Mencatat komunikasi dengan klien/kontak lewat kanal apa pun (telepon,
 * tatap muka, WhatsApp, email yang dicatat tangan), terhubung ke klien dan, opsional, proyek/PO/komplain/penyerahan.
 * Catatan bisa dijadikan tugas tindak lanjut (PIC wajib); batas waktunya dari SLA-11 bila aturan itu aktif, bila tidak
 * tugas dibuat tanpa deadline (BR-05). Peran dengan akses terbatas hanya melihat topik yang relevan baginya.
 */
@Injectable()
export class CommunicationsService {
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
      'CommunicationLog',
    ) as Prisma.CommunicationLogWhereInput;
  }

  /** Topik yang boleh dilihat: Direktur/CS (tanpa batasan) semua; Legal topik hukum, Ops topik operasional, selalu + umum. */
  private topicWhere(
    ability: AppAbility,
    user: AuthUser,
  ): Prisma.CommunicationLogWhereInput {
    if (canUnrestricted(ability, 'read', 'CommunicationLog')) return {};
    const topics = ['umum'];
    if (user.roles.includes('LEGAL')) topics.push('legal');
    if (user.roles.includes('OPS')) topics.push('operasional');
    return { topic: { in: topics } };
  }

  private present(row: Row) {
    const {
      communicationAttachmentsByCommunicationLog: atts,
      bodyOrSummary,
      ...rest
    } = row;
    // kolom kanal otomatis (providerMsgId, deliveryStatus) belum dipakai dan tidak diekspos
    const { providerMsgId, deliveryStatus, ...visible } = rest;
    void providerMsgId;
    void deliveryStatus;
    return {
      ...visible,
      summary: bodyOrSummary ?? '',
      attachments: atts.map((a) => a.document),
      followUpTask: row.followUpTask
        ? {
            id: row.followUpTask.id,
            title: row.followUpTask.title,
            status: row.followUpTask.status,
            picUserId: row.followUpTask.picUserId,
            dueDate: row.followUpTask.deadline?.dueDate ?? null,
          }
        : null,
    };
  }

  async list(q: ListCommunicationsDto, ability: AppAbility, user: AuthUser) {
    const filters: Prisma.CommunicationLogWhereInput[] = [
      this.where(ability, 'read'),
      this.topicWhere(ability, user),
      { deletedAt: null },
    ];
    if (q.clientId) filters.push({ clientId: BigInt(q.clientId) });
    if (q.contactId) filters.push({ contactId: BigInt(q.contactId) });
    if (q.channel) filters.push({ channel: { kind: q.channel } });
    if (q.direction) filters.push({ direction: q.direction });
    if (q.topic) filters.push({ topic: q.topic });
    if (q.entityType) filters.push({ entityType: q.entityType });
    if (q.entityId) filters.push({ entityId: BigInt(q.entityId) });
    if (q.hasFollowUp === '1') filters.push({ followUpTaskId: { not: null } });
    if (q.hasFollowUp === '0') filters.push({ followUpTaskId: null });
    if (q.from)
      filters.push({
        occurredAt: { gte: new Date(`${q.from}T00:00:00+07:00`) },
      });
    if (q.to)
      filters.push({
        occurredAt: {
          lt: new Date(
            new Date(`${q.to}T00:00:00+07:00`).getTime() + 86_400_000,
          ),
        },
      });
    if (q.q)
      filters.push({
        OR: [
          { subject: { contains: q.q, mode: 'insensitive' } },
          { bodyOrSummary: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.communicationLog.findMany({
        where,
        include,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        ...skipTake(q),
      }),
      this.prisma.client.communicationLog.count({ where }),
    ]);
    return paginated(
      rows.map((r) => this.present(r)),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility, user: AuthUser) {
    const row = await this.prisma.client.communicationLog.findFirst({
      where: {
        AND: [
          { id },
          { deletedAt: null },
          this.where(ability, 'read'),
          this.topicWhere(ability, user),
        ],
      },
      include,
    });
    if (!row) return notFound('Catatan komunikasi');
    return this.present(row);
  }

  private async reload(tx: DbTx, id: bigint) {
    return tx.communicationLog.findFirstOrThrow({ where: { id }, include });
  }

  /** Tautan entitas harus ada dan milik klien yang sama dengan catatan komunikasi. */
  private async assertEntityBelongsToClient(
    tx: DbTx,
    type: string,
    entityId: bigint,
    clientId: bigint,
  ) {
    let owner: bigint | null | undefined;
    if (type === 'projects')
      owner = (
        await tx.project.findFirst({
          where: { id: entityId, deletedAt: null },
          select: { clientId: true },
        })
      )?.clientId;
    else if (type === 'purchase_orders')
      owner = (
        await tx.purchaseOrder.findFirst({
          where: { id: entityId, deletedAt: null },
          select: { clientId: true },
        })
      )?.clientId;
    else if (type === 'complaints')
      owner = (
        await tx.complaint.findFirst({
          where: { id: entityId, deletedAt: null },
          select: { clientId: true },
        })
      )?.clientId;
    else if (type === 'deliveries')
      owner = (
        await tx.delivery.findFirst({
          where: { id: entityId, deletedAt: null },
          select: { po: { select: { clientId: true } } },
        })
      )?.po.clientId;
    if (owner === undefined) return notFound('Data yang ditautkan');
    if (owner !== clientId)
      throw err(
        'COMMUNICATION_LINK_MISMATCH',
        'Data yang ditautkan bukan milik klien pada catatan ini.',
      );
  }

  private async assertDocuments(tx: DbTx, ids: string[]) {
    const unique = [...new Set(ids)].map((v) => BigInt(v));
    if (!unique.length) return unique;
    const found = await tx.document.count({
      where: { id: { in: unique }, deletedAt: null },
    });
    if (found !== unique.length) return notFound('Dokumen lampiran');
    return unique;
  }

  private async assertContact(tx: DbTx, contactId: bigint, clientId: bigint) {
    const c = await tx.clientContact.findFirst({
      where: { id: contactId, deletedAt: null },
      select: { clientId: true },
    });
    if (!c) return notFound('Kontak klien');
    if (c.clientId !== clientId)
      throw err(
        'COMMUNICATION_CONTACT_MISMATCH',
        'Kontak yang dipilih bukan kontak klien ini.',
      );
  }

  async create(
    dto: CreateCommunicationDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    void ability;
    return this.prisma.client.$transaction(async (tx) => {
      const occurredAt = new Date(dto.occurredAt);
      if (occurredAt.getTime() > this.clock.now().getTime())
        throw err(
          'COMMUNICATION_DATE_IN_FUTURE',
          'Waktu komunikasi tidak boleh di masa depan.',
        );
      const clientId = BigInt(dto.clientId);
      const client = await tx.client.findFirst({
        where: { id: clientId, deletedAt: null },
        select: { id: true },
      });
      if (!client) return notFound('Klien');
      if (dto.contactId)
        await this.assertContact(tx, BigInt(dto.contactId), clientId);
      if (dto.entityType && dto.entityId)
        await this.assertEntityBelongsToClient(
          tx,
          dto.entityType,
          BigInt(dto.entityId),
          clientId,
        );
      const docIds = await this.assertDocuments(tx, dto.documentIds);

      const channel =
        (await tx.communicationChannel.findFirst({
          where: { kind: dto.channel, deletedAt: null },
          orderBy: { id: 'asc' },
        })) ??
        (await tx.communicationChannel.create({ data: { kind: dto.channel } }));

      const row = await tx.communicationLog.create({
        data: {
          channelId: channel.id,
          clientId,
          contactId: dto.contactId ? BigInt(dto.contactId) : null,
          entityType: dto.entityType ?? null,
          entityId: dto.entityId ? BigInt(dto.entityId) : null,
          direction: dto.direction,
          topic: dto.topic,
          occurredAt,
          userId: user.id,
          subject: dto.subject ?? null,
          bodyOrSummary: dto.summary,
          communicationAttachmentsByCommunicationLog: {
            create: docIds.map((documentId) => ({ documentId })),
          },
        },
      });
      await this.activity.record(
        {
          entityType: 'communication_logs',
          entityId: row.id,
          action: 'communication.created',
          after: row,
        },
        tx,
      );
      return this.present(await this.reload(tx, row.id));
    });
  }

  async update(
    id: bigint,
    dto: UpdateCommunicationDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      const current = await tx.communicationLog.findFirst({
        where: {
          AND: [
            { id },
            { deletedAt: null },
            this.where(ability, 'update'),
            this.topicWhere(ability, user),
          ],
        },
      });
      if (!current) return notFound('Catatan komunikasi');
      if (dto.contactId)
        await this.assertContact(tx, BigInt(dto.contactId), current.clientId!);

      const data: Prisma.CommunicationLogUpdateInput = {};
      if (dto.contactId !== undefined)
        data.contact = dto.contactId
          ? { connect: { id: BigInt(dto.contactId) } }
          : { disconnect: true };
      if (dto.topic !== undefined) data.topic = dto.topic;
      if (dto.subject !== undefined) data.subject = dto.subject;
      if (dto.summary !== undefined) data.bodyOrSummary = dto.summary;

      if (dto.documentIds) {
        const want = await this.assertDocuments(tx, dto.documentIds);
        const existing = await tx.communicationAttachment.findMany({
          where: { communicationLogId: id, deletedAt: null },
        });
        const have = new Set(existing.map((a) => a.documentId));
        const wanted = new Set(want);
        const removed = existing
          .filter((a) => !wanted.has(a.documentId))
          .map((a) => a.id);
        if (removed.length)
          await tx.communicationAttachment.updateMany({
            where: { id: { in: removed } },
            data: { deletedAt: this.clock.now() },
          });
        const added = want.filter((d) => !have.has(d));
        if (added.length)
          await tx.communicationAttachment.createMany({
            data: added.map((documentId) => ({
              communicationLogId: id,
              documentId,
            })),
          });
      }

      const row = await tx.communicationLog.update({ where: { id }, data });
      await this.activity.record(
        {
          entityType: 'communication_logs',
          entityId: id,
          action: 'communication.updated',
          before: current,
          after: row,
        },
        tx,
      );
      return this.present(await this.reload(tx, id));
    });
  }

  /**
   * Jadikan catatan sebagai tugas tindak lanjut (satu aksi). Tanggal peristiwa deadline = tanggal komunikasi
   * (Asia/Jakarta), bukan tanggal input (BR-05); bila SLA-11 nonaktif/tanpa angka, tugas dibuat tanpa deadline.
   */
  async followUp(
    id: bigint,
    dto: CreateFollowUpDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM communication_logs WHERE id = ${id} FOR UPDATE`;
      const log = await tx.communicationLog.findFirst({
        where: {
          AND: [
            { id },
            { deletedAt: null },
            this.where(ability, 'update'),
            this.topicWhere(ability, user),
          ],
        },
        include: { client: { select: { legalName: true } } },
      });
      if (!log) return notFound('Catatan komunikasi');
      if (log.followUpTaskId)
        throw err(
          'COMMUNICATION_FOLLOW_UP_EXISTS',
          'Catatan ini sudah punya tugas tindak lanjut.',
        );
      const pic = await tx.user.findFirst({
        where: { id: BigInt(dto.picUserId), isActive: true, deletedAt: null },
        select: { id: true },
      });
      if (!pic)
        throw err(
          'FOLLOW_UP_PIC_INVALID',
          'PIC tindak lanjut tidak ditemukan atau tidak aktif.',
        );

      const title =
        dto.title ??
        `Tindak lanjut: ${log.subject ?? log.client?.legalName ?? 'komunikasi klien'}`;
      const task = await tx.task.create({
        data: {
          entityType: FOLLOW_UP_ENTITY,
          entityId: id,
          activityCode: 'communication_follow_up',
          title,
          picUserId: pic.id,
          evidenceRequired: false,
          taskAssignmentsByTask: {
            create: {
              assigneeId: pic.id,
              assignedBy: user.id,
              assignedAt: this.clock.now(),
            },
          },
        },
      });
      const eventDay = formatInTimeZone(
        log.occurredAt,
        'Asia/Jakarta',
        'yyyy-MM-dd',
      );
      const dl = await this.deadlines.open(tx, {
        ruleCode: FOLLOW_UP_RULE,
        entityType: FOLLOW_UP_ENTITY,
        entityId: id,
        eventDate: day(eventDay),
      });
      if (dl)
        await tx.task.update({
          where: { id: task.id },
          data: { deadlineId: dl.id },
        });
      await tx.communicationLog.update({
        where: { id },
        data: { followUpTaskId: task.id },
      });
      await this.activity.record(
        {
          entityType: 'tasks',
          entityId: task.id,
          action: 'task.created',
          after: task,
        },
        tx,
      );
      await this.activity.record(
        {
          entityType: 'communication_logs',
          entityId: id,
          action: 'communication.follow_up_created',
          after: { followUpTaskId: task.id, picUserId: pic.id },
        },
        tx,
      );
      if (pic.id !== user.id)
        await notify(
          tx,
          this.clock,
          { userId: pic.id },
          { type: 'tasks', id: task.id },
          dl
            ? `Tindak lanjut komunikasi: ${title}. Batas ${dl.dueDate.toISOString().slice(0, 10)}.`
            : `Tindak lanjut komunikasi: ${title}.`,
        );
      return this.present(await this.reload(tx, id));
    });
  }
}
