import { subject } from '@casl/ability';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import {
  AssignTaskDto,
  CreateTaskDto,
  ListTasksDto,
  UpdateTaskDto,
} from './tasks.dto';
import { TaskCtx, TaskStatus } from './tasks.state';

const FINAL: TaskStatus[] = ['selesai', 'batal'];

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(ability, action, 'Task') as Prisma.TaskWhereInput;
  }

  /** Jumlah dokumen aktif yang tertaut ke task sebagai bukti. */
  async evidenceCount(taskId: bigint, tx: DbTx) {
    return tx.documentLink.count({
      where: {
        entityType: 'tasks',
        entityId: taskId,
        deletedAt: null,
        document: { deletedAt: null },
      },
    });
  }

  /** Muat task + konteks guard untuk state machine. */
  async loadForTransition(id: bigint, tx: DbTx) {
    const task = await tx.task.findFirst({ where: { id } });
    if (!task) return notFound('Task');
    const ctx: TaskCtx = {
      taskId: id,
      evidenceRequired: task.evidenceRequired,
      evidenceCount: await this.evidenceCount(id, tx),
    };
    return {
      status: task.status as TaskStatus,
      ctx,
      record: task as unknown as Record<string, unknown>,
    };
  }

  /** Entitas induk harus ada dan boleh dibaca pembuat task. */
  private async assertParent(
    tx: DbTx,
    type: CreateTaskDto['entityType'],
    id: bigint,
    ability: AppAbility,
  ) {
    const w = (s: string) => accessibleWhere(ability, 'read', s);
    const found =
      type === 'clients'
        ? await tx.client.findFirst({
            where: { AND: [{ id }, w('Client') as Prisma.ClientWhereInput] },
            select: { id: true },
          })
        : type === 'products'
          ? await tx.product.findFirst({
              where: {
                AND: [{ id }, w('Product') as Prisma.ProductWhereInput],
              },
              select: { id: true },
            })
          : type === 'projects'
            ? await tx.project.findFirst({
                where: {
                  AND: [{ id }, w('Project') as Prisma.ProjectWhereInput],
                },
                select: { id: true },
              })
            : await tx.bpomNotification.findFirst({
                where: {
                  AND: [
                    { id },
                    w('BpomNotification') as Prisma.BpomNotificationWhereInput,
                  ],
                },
                select: { id: true },
              });
    if (!found) return notFound('Entitas induk task');
  }

  private async assertActiveUser(tx: DbTx, userId: bigint) {
    const u = await tx.user.findFirst({
      where: { id: userId, isActive: true },
      select: { id: true },
    });
    if (!u)
      throw new BusinessRuleError('INVALID_PIC', 'PIC tidak valid.', [
        {
          code: 'INVALID_PIC',
          message: 'PIC harus pengguna aktif.',
          ref: { type: 'users', id: String(userId) },
        },
      ]);
  }

  async create(dto: CreateTaskDto, ability: AppAbility, actorId: bigint) {
    const picUserId = BigInt(dto.picUserId);
    // Scope `assigned` (PIC Teknis) hanya boleh membuat task untuk dirinya sendiri.
    if (!ability.can('create', subject('Task', { picUserId }) as never))
      throw new ForbiddenException(
        'Anda tidak berhak membuat task untuk PIC ini.',
      );
    return this.prisma.client.$transaction(async (tx) => {
      await this.assertParent(
        tx,
        dto.entityType,
        BigInt(dto.entityId),
        ability,
      );
      await this.assertActiveUser(tx, picUserId);
      const task = await tx.task.create({
        data: {
          entityType: dto.entityType,
          entityId: BigInt(dto.entityId),
          activityCode: dto.activityCode,
          title: dto.title,
          picUserId,
          startDate: dto.startDate
            ? new Date(`${dto.startDate}T00:00:00Z`)
            : undefined,
          evidenceRequired: dto.evidenceRequired,
          taskAssignmentsByTask: {
            create: {
              assigneeId: picUserId,
              assignedBy: actorId,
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
    });
  }

  async list(q: ListTasksDto, ability: AppAbility) {
    const filters: Prisma.TaskWhereInput[] = [this.where(ability, 'read')];
    if (q.entityType) filters.push({ entityType: q.entityType });
    if (q.entityId) filters.push({ entityId: BigInt(q.entityId) });
    if (q.picUserId) filters.push({ picUserId: BigInt(q.picUserId) });
    if (q.status) filters.push({ status: q.status });
    if (q.overdue !== undefined) filters.push({ isOverdue: q.overdue });
    if (q.q) filters.push({ title: { contains: q.q, mode: 'insensitive' } });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.task.findMany({
        where,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.task.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const task = await this.prisma.client.task.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
      include: {
        taskAssignmentsByTask: {
          where: { deletedAt: null },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!task) return notFound('Task');
    return {
      ...task,
      evidenceCount: await this.evidenceCount(id, this.prisma.client),
    };
  }

  private async findWritable(id: bigint, ability: AppAbility, tx: DbTx) {
    const row = await tx.task.findFirst({
      where: {
        AND: [
          { id },
          this.where(ability, 'read'),
          this.where(ability, 'update'),
        ],
      },
    });
    return row ?? notFound('Task');
  }

  async update(id: bigint, dto: UpdateTaskDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const before = await this.findWritable(id, ability, tx);
      this.assertOpen(before.status as TaskStatus);
      const { startDate, ...rest } = dto;
      const after = await tx.task.update({
        where: { id },
        data: {
          ...rest,
          ...(startDate && { startDate: new Date(`${startDate}T00:00:00Z`) }),
        },
      });
      await this.activity.record(
        {
          entityType: 'tasks',
          entityId: id,
          action: 'task.updated',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  private assertOpen(status: TaskStatus) {
    if (FINAL.includes(status))
      throw new BusinessRuleError(
        'TASK_CLOSED',
        'Task yang sudah selesai atau dibatalkan tidak dapat diubah.',
        [
          {
            code: 'TASK_CLOSED',
            message: `Task berstatus "${status}" tidak dapat diubah.`,
          },
        ],
      );
  }

  /** Delegasi PIC (Manager Operasional): menutup penugasan lama, mencatat yang baru, riwayat PIC tetap utuh. */
  async assign(
    id: bigint,
    dto: AssignTaskDto,
    ability: AppAbility,
    actorId: bigint,
  ) {
    const assigneeId = BigInt(dto.assigneeId);
    return this.prisma.client.$transaction(async (tx) => {
      const before = await this.findWritable(id, ability, tx);
      this.assertOpen(before.status as TaskStatus);
      await this.assertActiveUser(tx, assigneeId);
      const now = this.clock.now();
      await tx.taskAssignment.updateMany({
        where: { taskId: id, endedAt: null },
        data: { endedAt: now },
      });
      await tx.taskAssignment.create({
        data: { taskId: id, assigneeId, assignedBy: actorId, assignedAt: now },
      });
      const after = await tx.task.update({
        where: { id },
        data: { picUserId: assigneeId },
      });
      await this.activity.record(
        {
          entityType: 'tasks',
          entityId: id,
          action: 'task.reassigned',
          before: { picUserId: before.picUserId },
          after: { picUserId: after.picUserId },
          note: dto.note,
        },
        tx,
      );
      return after;
    });
  }
}
