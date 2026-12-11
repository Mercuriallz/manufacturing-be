import { Injectable } from '@nestjs/common';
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
import type { Prisma } from '../../generated/prisma/client';
import { DeadlineEngine } from '../deadlines/deadline-engine.service';
import { CreateBpomDto, ListBpomDto, UpdateBpomDto } from './bpom.dto';
import { BpomCtx, BpomStatus, OPEN_BPOM_STATUSES } from './bpom.state';

const day = (s: string | null | undefined) =>
  s ? new Date(`${s}T00:00:00Z`) : s === null ? null : undefined;
const FIRST_PRODUCTION_RULE = 'DL-01';

const include = {
  product: {
    select: {
      id: true,
      productCode: true,
      name: true,
      clientId: true,
      sampleStatus: true,
      activeBpomId: true,
    },
  },
  picUser: { select: { id: true, name: true } },
} satisfies Prisma.BpomNotificationInclude;

function err(
  code: string,
  message: string,
  ref?: { type: string; id: string },
) {
  return new BusinessRuleError(code, message, [{ code, message, ref }]);
}

/** Notifikasi BPOM per produk (FR-BP-01..04). Penerbitan memicu deadline produksi pertama lewat Deadline Engine. */
@Injectable()
export class BpomService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly deadlines: DeadlineEngine,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'BpomNotification',
    ) as Prisma.BpomNotificationWhereInput;
  }

  private async assertActiveUser(tx: DbTx, userId: bigint) {
    const u = await tx.user.findFirst({
      where: { id: userId, isActive: true },
      select: { id: true },
    });
    if (!u)
      throw err('INVALID_PIC', 'PIC harus pengguna aktif.', {
        type: 'users',
        id: String(userId),
      });
  }

  /** PO pengurusan BPOM harus PO jenis `bpom` milik klien produk yang sama. */
  private async assertBpomPo(tx: DbTx, poId: bigint, clientId: bigint) {
    const po = await tx.purchaseOrder.findFirst({
      where: { id: poId, poType: 'bpom', clientId },
      select: { id: true },
    });
    if (!po)
      throw err(
        'INVALID_BPOM_PO',
        'PO pengurusan BPOM harus berjenis BPOM dan milik klien produk ini.',
        { type: 'purchase_orders', id: String(poId) },
      );
  }

  async create(dto: CreateBpomDto, ability: AppAbility, user: AuthUser) {
    const productId = BigInt(dto.productId);
    return this.prisma.client.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: {
          AND: [
            { id: productId },
            accessibleWhere(
              ability,
              'read',
              'Product',
            ) as Prisma.ProductWhereInput,
          ],
        },
        include: { activeBpom: { select: { id: true, status: true } } },
      });
      if (!product) return notFound('Produk');
      // Satu produk boleh punya beberapa pengajuan (riwayat), tetapi tidak dua yang berjalan bersamaan.
      const open = await tx.bpomNotification.findFirst({
        where: { productId, status: { in: OPEN_BPOM_STATUSES } },
        select: { id: true },
      });
      if (open)
        throw err(
          'BPOM_OPEN_EXISTS',
          'Produk ini masih punya pengajuan BPOM yang berjalan. Selesaikan atau hentikan dulu sebelum membuat yang baru.',
          { type: 'bpom_notifications', id: String(open.id) },
        );
      const picUserId = dto.picUserId ? BigInt(dto.picUserId) : null;
      if (picUserId) await this.assertActiveUser(tx, picUserId);
      if (dto.bpomPoId)
        await this.assertBpomPo(tx, BigInt(dto.bpomPoId), product.clientId);
      const row = await tx.bpomNotification.create({
        data: {
          productId,
          picUserId,
          bpomPoId: dto.bpomPoId ? BigInt(dto.bpomPoId) : null,
        },
      });
      // yang aktif ditandai: pengajuan baru jadi aktif bila produk belum punya, atau yang lama tidak dilanjutkan
      if (!product.activeBpom || product.activeBpom.status === 'tidak_lanjut')
        await tx.product.update({
          where: { id: productId },
          data: { activeBpomId: row.id },
        });
      await this.activity.record(
        {
          entityType: 'bpom_notifications',
          entityId: row.id,
          action: 'bpom.created',
          after: row,
        },
        tx,
      );
      // setiap pekerjaan wajib punya PIC: PIC mendapat tugasnya (sekaligus akses scope `assigned`)
      if (picUserId)
        await this.createTask(
          tx,
          row.id,
          picUserId,
          user.id,
          'bpom_prepare',
          'Siapkan dokumen dan ajukan Notifikasi BPOM',
        );
      return this.reload(tx, row.id);
    });
  }

  private async createTask(
    tx: DbTx,
    bpomId: bigint,
    picUserId: bigint,
    assignedBy: bigint,
    activityCode: string,
    title: string,
  ) {
    const task = await tx.task.create({
      data: {
        entityType: 'bpom_notifications',
        entityId: bpomId,
        activityCode,
        title,
        picUserId,
        taskAssignmentsByTask: {
          create: {
            assigneeId: picUserId,
            assignedBy,
            assignedAt: this.clock.now(),
          },
        },
      },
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
    return task;
  }

  private async reload(tx: DbTx, id: bigint) {
    return tx.bpomNotification.findFirstOrThrow({ where: { id }, include });
  }

  async list(q: ListBpomDto, ability: AppAbility) {
    const filters: Prisma.BpomNotificationWhereInput[] = [
      this.where(ability, 'read'),
    ];
    if (q.productId) filters.push({ productId: BigInt(q.productId) });
    if (q.clientId) filters.push({ product: { clientId: BigInt(q.clientId) } });
    if (q.status) filters.push({ status: q.status });
    if (q.picUserId) filters.push({ picUserId: BigInt(q.picUserId) });
    if (q.open === true) filters.push({ status: { in: OPEN_BPOM_STATUSES } });
    if (q.active === true)
      filters.push({ productsByActiveBpom: { some: { deletedAt: null } } });
    if (q.q)
      filters.push({
        OR: [
          { notificationNo: { contains: q.q, mode: 'insensitive' } },
          { product: { name: { contains: q.q, mode: 'insensitive' } } },
          { product: { productCode: { contains: q.q, mode: 'insensitive' } } },
        ],
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.bpomNotification.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.bpomNotification.count({ where }),
    ]);
    return paginated(
      rows.map((r) => ({ ...r, isActive: r.product.activeBpomId === r.id })),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.bpomNotification.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
      include,
    });
    if (!row) return notFound('Notifikasi BPOM');
    // deadline produksi pertama (DL-01) milik produk ini, bila sudah dibuat dari tanggal pemberitahuan
    const dl = await this.prisma.client.deadline.findFirst({
      where: {
        entityType: 'products',
        entityId: row.productId,
        rule: { code: FIRST_PRODUCTION_RULE },
        status: { in: ['berjalan', 'terlewat', 'terpenuhi'] },
      },
      orderBy: { id: 'desc' },
      select: { id: true, dueDate: true, status: true },
    });
    return {
      ...row,
      isActive: row.product.activeBpomId === row.id,
      firstProductionDeadline: dl
        ? {
            ...dl,
            daysLeft:
              dl.status === 'terpenuhi'
                ? null
                : Math.round(
                    (dl.dueDate.getTime() - this.clock.today().getTime()) /
                      86_400_000,
                  ),
          }
        : null,
    };
  }

  async update(
    id: bigint,
    dto: UpdateBpomDto,
    ability: AppAbility,
    user: AuthUser,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      const before = await tx.bpomNotification.findFirst({
        where: {
          AND: [
            { id },
            this.where(ability, 'read'),
            this.where(ability, 'update'),
          ],
        },
        include: { product: { select: { clientId: true } } },
      });
      if (!before) return notFound('Notifikasi BPOM');
      if (before.status === 'tidak_lanjut')
        throw err(
          'BPOM_CLOSED',
          'Pengajuan yang tidak dilanjutkan tidak dapat diubah.',
          { type: 'bpom_notifications', id: String(id) },
        );
      const next = {
        submittedDate:
          dto.submittedDate !== undefined
            ? day(dto.submittedDate)!
            : before.submittedDate,
        noticeDate:
          dto.noticeDate !== undefined
            ? day(dto.noticeDate)!
            : before.noticeDate,
        issuedDate:
          dto.issuedDate !== undefined
            ? day(dto.issuedDate)!
            : before.issuedDate,
        expiryDate:
          dto.expiryDate !== undefined
            ? day(dto.expiryDate)!
            : before.expiryDate,
      };
      if (
        next.submittedDate &&
        next.noticeDate &&
        next.noticeDate < next.submittedDate
      )
        throw err(
          'BPOM_DATE_ORDER',
          'Tanggal pemberitahuan tidak boleh lebih awal dari tanggal pengajuan.',
          { type: 'bpom_notifications', id: String(id) },
        );
      if (
        next.issuedDate &&
        next.expiryDate &&
        next.expiryDate <= next.issuedDate
      )
        throw err(
          'BPOM_DATE_ORDER',
          'Masa berlaku harus setelah tanggal terbit.',
          { type: 'bpom_notifications', id: String(id) },
        );
      const picChanged =
        dto.picUserId !== undefined &&
        BigInt(dto.picUserId) !== before.picUserId;
      if (picChanged) await this.assertActiveUser(tx, BigInt(dto.picUserId!));
      if (dto.bpomPoId)
        await this.assertBpomPo(
          tx,
          BigInt(dto.bpomPoId),
          before.product.clientId,
        );

      const data: Prisma.BpomNotificationUncheckedUpdateInput = {
        ...(dto.notificationNo !== undefined && {
          notificationNo: dto.notificationNo,
        }),
        ...(dto.submittedDate !== undefined && {
          submittedDate: next.submittedDate,
        }),
        ...(dto.noticeDate !== undefined && { noticeDate: next.noticeDate }),
        ...(dto.issuedDate !== undefined && { issuedDate: next.issuedDate }),
        ...(dto.expiryDate !== undefined && { expiryDate: next.expiryDate }),
        ...(dto.picUserId !== undefined && {
          picUserId: BigInt(dto.picUserId),
        }),
        ...(dto.bpomPoId !== undefined && {
          bpomPoId: dto.bpomPoId ? BigInt(dto.bpomPoId) : null,
        }),
      };
      const after = await tx.bpomNotification.update({ where: { id }, data });
      await this.activity.record(
        {
          entityType: 'bpom_notifications',
          entityId: id,
          action: 'bpom.updated',
          before,
          after,
        },
        tx,
      );
      if (picChanged)
        await this.handOverTasks(
          tx,
          id,
          before.picUserId,
          BigInt(dto.picUserId!),
          user.id,
        );
      // Koreksi tanggal pemberitahuan pada notifikasi yang sudah terbit: deadline DL-01 dihitung ulang (§7.3)
      if (
        before.status === 'terbit' &&
        dto.noticeDate !== undefined &&
        next.noticeDate
      )
        await this.deadlines.open(tx, {
          ruleCode: FIRST_PRODUCTION_RULE,
          entityType: 'products',
          entityId: before.productId,
          eventDate: next.noticeDate,
        });
      return this.reload(tx, id);
    });
  }

  /** PIC diganti: tugas BPOM yang masih terbuka berpindah ke PIC baru, riwayat penugasan lama tetap utuh. */
  private async handOverTasks(
    tx: DbTx,
    bpomId: bigint,
    from: bigint | null,
    to: bigint,
    actor: bigint,
  ) {
    const open = await tx.task.findMany({
      where: {
        entityType: 'bpom_notifications',
        entityId: bpomId,
        status: { notIn: ['selesai', 'batal'] },
        ...(from && { picUserId: from }),
      },
      select: { id: true },
    });
    const now = this.clock.now();
    for (const t of open) {
      await tx.taskAssignment.updateMany({
        where: { taskId: t.id, endedAt: null },
        data: { endedAt: now },
      });
      await tx.taskAssignment.create({
        data: {
          taskId: t.id,
          assigneeId: to,
          assignedBy: actor,
          assignedAt: now,
        },
      });
      await tx.task.update({ where: { id: t.id }, data: { picUserId: to } });
    }
  }

  /** Muat konteks guard untuk state machine. */
  async loadForTransition(id: bigint, tx: DbTx) {
    const row = await tx.bpomNotification.findFirst({
      where: { id },
      include: { product: { select: { sampleStatus: true } } },
    });
    if (!row) return notFound('Notifikasi BPOM');
    const ctx: BpomCtx = {
      bpomId: id,
      productId: row.productId,
      picUserId: row.picUserId,
      notificationNo: row.notificationNo,
      submittedDate: row.submittedDate,
      noticeDate: row.noticeDate,
      issuedDate: row.issuedDate,
      sampleStatus: row.product.sampleStatus,
      sampleApprovalRequired: await this.settings.get<boolean>(
        'bpom.require_sample_approval',
        true,
      ),
    };
    return {
      status: row.status as BpomStatus,
      ctx,
      record: row as unknown as Record<string, unknown>,
    };
  }

  /** Efek samping transisi (dalam transaksi yang sama dengan perubahan status). */
  async onTransition(tx: DbTx, id: bigint, action: string, user: AuthUser) {
    const row = await tx.bpomNotification.findFirstOrThrow({ where: { id } });
    if (action === 'request_revision' || action === 'request_documents') {
      // FR-BP-04: permintaan regulator → tugas tindak lanjut yang tertaut ke pengajuan ini
      const revision = action === 'request_revision';
      await this.createTask(
        tx,
        id,
        row.picUserId ?? user.id,
        user.id,
        revision ? 'bpom_fix' : 'bpom_extra_docs',
        revision
          ? 'Kerjakan perbaikan yang diminta BPOM'
          : 'Siapkan dokumen tambahan yang diminta BPOM',
      );
    }
    if (action === 'issue') {
      // produk menunjuk notifikasi yang terbit sebagai yang aktif
      await tx.product.update({
        where: { id: row.productId },
        data: { activeBpomId: id },
      });
      // BR-05: deadline produksi pertama dihitung dari tanggal PEMBERITAHUAN (guard memastikan terisi)
      await this.deadlines.open(tx, {
        ruleCode: FIRST_PRODUCTION_RULE,
        entityType: 'products',
        entityId: row.productId,
        eventDate: row.noticeDate,
      });
    }
    if (action === 'cancel') {
      const product = await tx.product.findFirst({
        where: { id: row.productId, activeBpomId: id },
        select: { id: true },
      });
      if (product)
        await tx.product.update({
          where: { id: row.productId },
          data: { activeBpomId: null },
        });
    }
  }
}
