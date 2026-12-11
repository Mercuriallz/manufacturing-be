import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import {
  accessibleWhere,
  canUnrestricted,
} from '../../common/authz/accessible';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { HolidayCalendarService } from '../../common/time/holiday-calendar.service';
import type { Prisma } from '../../generated/prisma/client';
import { DeadlineEngine } from './deadline-engine.service';
import {
  CancelDeadlineDto,
  CreateDeadlineDto,
  FulfillDeadlineDto,
  ListDeadlinesDto,
  ListNotificationsDto,
  MANUAL_BASE_EVENTS,
  RescheduleDeadlineDto,
  UpdateDeadlineRuleDto,
} from './deadlines.dto';

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const include = {
  rule: {
    select: {
      code: true,
      name: true,
      kind: true,
      responsibleRoleId: true,
      defaultArticleRef: true,
    },
  },
} satisfies Prisma.DeadlineInclude;

@Injectable()
export class DeadlinesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: DeadlineEngine,
    private readonly clock: ClockService,
    private readonly calendar: HolidayCalendarService,
  ) {}

  /** Lapis kedua otorisasi: yang tidak berhak penuh hanya melihat deadline tugasnya atau tanggung jawab perannya. */
  private visible(
    ability: AppAbility,
    user: AuthUser,
  ): Prisma.DeadlineWhereInput {
    accessibleWhere(ability, 'read', 'Deadline'); // 403 bila sama sekali tak berizin
    if (canUnrestricted(ability, 'read', 'Deadline')) return {};
    return {
      OR: [
        { tasksByDeadline: { some: { picUserId: user.id } } },
        { rule: { responsibleRoleId: { in: user.roleIds } } },
      ],
    };
  }

  private canWrite(
    ability: AppAbility,
    user: AuthUser,
    rule: { responsibleRoleId: bigint | null },
  ) {
    if (canUnrestricted(ability, 'update', 'Deadline')) return true;
    return (
      ability.can('update', 'Deadline') &&
      rule.responsibleRoleId !== null &&
      user.roleIds.includes(rule.responsibleRoleId)
    );
  }

  private decorate<T extends { dueDate: Date; status: string }>(row: T) {
    const open = row.status === 'berjalan' || row.status === 'terlewat';
    return {
      ...row,
      daysLeft: open
        ? Math.round(
            (row.dueDate.getTime() - this.clock.today().getTime()) / 86_400_000,
          )
        : null,
    };
  }

  /** Bentuk respons sama dengan daftar (termasuk `rule` dan `daysLeft`) untuk semua aksi tulis. */
  private async reload(tx: DbTx, id: bigint) {
    return this.decorate(
      await tx.deadline.findFirstOrThrow({ where: { id }, include }),
    );
  }

  async list(q: ListDeadlinesDto, ability: AppAbility, user: AuthUser) {
    const filters: Prisma.DeadlineWhereInput[] = [this.visible(ability, user)];
    if (q.status) filters.push({ status: q.status });
    if (q.scope === 'open')
      filters.push({ status: { in: ['berjalan', 'terlewat'] } });
    if (q.ruleCode) filters.push({ rule: { code: q.ruleCode } });
    if (q.entityType) filters.push({ entityType: q.entityType });
    if (q.entityId) filters.push({ entityId: BigInt(q.entityId) });
    if (q.dueBefore) filters.push({ dueDate: { lte: day(q.dueBefore) } });
    if (q.dueAfter) filters.push({ dueDate: { gte: day(q.dueAfter) } });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.deadline.findMany({
        where,
        include,
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
        ...skipTake(q),
      }),
      this.prisma.client.deadline.count({ where }),
    ]);
    return paginated(
      rows.map((r) => this.decorate(r)),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility, user: AuthUser) {
    const row = await this.prisma.client.deadline.findFirst({
      where: { AND: [{ id }, this.visible(ability, user)] },
      include: {
        ...include,
        tasksByDeadline: {
          where: { deletedAt: null },
          select: {
            id: true,
            title: true,
            status: true,
            isOverdue: true,
            picUserId: true,
          },
        },
      },
    });
    if (!row) return notFound('Deadline');
    return this.decorate(row);
  }

  private async assertEntity(
    tx: DbTx,
    type: CreateDeadlineDto['entityType'],
    id: bigint,
    ability: AppAbility,
  ) {
    const w = (s: string) => accessibleWhere(ability, 'read', s);
    const where = { id };
    const found =
      type === 'clients'
        ? await tx.client.findFirst({
            where: { AND: [where, w('Client') as Prisma.ClientWhereInput] },
            select: { id: true },
          })
        : type === 'products'
          ? await tx.product.findFirst({
              where: { AND: [where, w('Product') as Prisma.ProductWhereInput] },
              select: { id: true },
            })
          : type === 'projects'
            ? await tx.project.findFirst({
                where: {
                  AND: [where, w('Project') as Prisma.ProjectWhereInput],
                },
                select: { id: true },
              })
            : await tx.agreement.findFirst({
                where: {
                  AND: [where, w('Agreement') as Prisma.AgreementWhereInput],
                },
                select: { id: true },
              });
    if (!found) return notFound('Entitas deadline');
  }

  /** Catat peristiwa yang dikerjakan orang (mis. teguran diterima). Tanggal peristiwa wajib; due date dihitung sistem. */
  async create(dto: CreateDeadlineDto, ability: AppAbility, user: AuthUser) {
    return this.prisma.client.$transaction(async (tx) => {
      const rule = await tx.deadlineRule.findFirst({
        where: { code: dto.ruleCode },
      });
      if (!rule || !rule.isActive)
        throw new BusinessRuleError(
          'DEADLINE_RULE_INACTIVE',
          'Aturan deadline tidak ditemukan atau tidak aktif.',
          [
            {
              code: 'DEADLINE_RULE_INACTIVE',
              message: `Rule ${dto.ruleCode} tidak aktif.`,
            },
          ],
        );
      if (!(MANUAL_BASE_EVENTS as readonly string[]).includes(rule.baseEvent))
        throw new BusinessRuleError(
          'DEADLINE_EVENT_NOT_MANUAL',
          'Deadline ini dibuat otomatis dari peristiwa modulnya, bukan dicatat manual.',
          [
            {
              code: 'DEADLINE_EVENT_NOT_MANUAL',
              message: `Rule ${rule.code} dipicu oleh "${rule.baseEvent}".`,
            },
          ],
        );
      if (!this.canWrite(ability, user, rule))
        throw new ForbiddenException(
          'Anda tidak berhak mencatat deadline untuk aturan ini.',
        );
      await this.assertEntity(
        tx,
        dto.entityType,
        BigInt(dto.entityId),
        ability,
      );
      const created = await this.engine.open(tx, {
        ruleCode: rule.code,
        entityType: dto.entityType,
        entityId: BigInt(dto.entityId),
        eventDate: day(dto.eventDate),
      });
      if (!created)
        throw new BusinessRuleError(
          'DEADLINE_RULE_INCOMPLETE',
          'Aturan deadline ini belum punya angka, jadi tanggal jatuh tempo tidak dapat dihitung.',
          [
            {
              code: 'DEADLINE_RULE_INCOMPLETE',
              message: `Rule ${rule.code} belum diisi.`,
            },
          ],
        );
      return this.reload(tx, created.id);
    });
  }

  private async writable(
    id: bigint,
    ability: AppAbility,
    user: AuthUser,
    tx: DbTx,
  ) {
    const dl = await tx.deadline.findFirst({
      where: { AND: [{ id }, this.visible(ability, user)] },
      include: { rule: { select: { responsibleRoleId: true } } },
    });
    if (!dl) return notFound('Deadline');
    if (!this.canWrite(ability, user, dl.rule))
      throw new ForbiddenException('Anda tidak berhak mengubah deadline ini.');
    return dl;
  }

  reschedule(
    id: bigint,
    dto: RescheduleDeadlineDto,
    ability: AppAbility,
    user: AuthUser,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.writable(id, ability, user, tx);
      await this.engine.reschedule(tx, id, day(dto.eventDate), dto.note);
      return this.reload(tx, id);
    });
  }

  fulfill(
    id: bigint,
    dto: FulfillDeadlineDto,
    ability: AppAbility,
    user: AuthUser,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.writable(id, ability, user, tx);
      await this.engine.fulfil(tx, id, dto.note);
      return this.reload(tx, id);
    });
  }

  cancel(
    id: bigint,
    dto: CancelDeadlineDto,
    ability: AppAbility,
    user: AuthUser,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.writable(id, ability, user, tx);
      await this.engine.cancel(tx, id, dto.reason);
      return this.reload(tx, id);
    });
  }

  // ───────── Aturan deadline (konfigurasi, bukan konstanta: CLAUDE.md aturan emas 8)

  listRules() {
    return this.prisma.client.deadlineRule.findMany({
      include: {
        reminderSchedulesByRule: {
          select: { offsetDays: true, level: true, recipients: true },
        },
      },
      orderBy: { code: 'asc' },
    });
  }

  async updateRule(
    id: bigint,
    dto: UpdateDeadlineRuleDto,
    ability: AppAbility,
  ) {
    if (!canUnrestricted(ability, 'update', 'DeadlineRule'))
      throw new ForbiddenException(
        'Hanya Direktur yang dapat mengubah aturan deadline.',
      );
    return this.prisma.client.$transaction(async (tx) => {
      const before = await tx.deadlineRule.findFirst({ where: { id } });
      if (!before) return notFound('Aturan deadline');
      const after = { ...before, ...dto };
      if (after.isActive && after.amount === null)
        throw new BusinessRuleError(
          'DEADLINE_RULE_INCOMPLETE',
          'Aturan yang aktif harus punya angka.',
          [
            {
              code: 'DEADLINE_RULE_INCOMPLETE',
              message: `Isi angka ${before.code} sebelum mengaktifkannya.`,
            },
          ],
        );
      const row = await tx.deadlineRule.update({ where: { id }, data: dto });
      // hitungan Hari Kerja tidak berubah, tetapi cache kalender tidak relevan di sini; deadline lama tidak dihitung ulang (disengaja)
      return row;
    });
  }

  // ───────── Notifikasi in-app milik sendiri

  async notifications(q: ListNotificationsDto, user: AuthUser) {
    const where: Prisma.NotificationWhereInput = {
      userId: user.id,
      ...(q.unread === true && { readAt: null }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.client.notification.findMany({
        where,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.notification.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async unreadCount(user: AuthUser) {
    return {
      count: await this.prisma.client.notification.count({
        where: { userId: user.id, readAt: null },
      }),
    };
  }

  async markRead(id: bigint, user: AuthUser) {
    const n = await this.prisma.client.notification.findFirst({
      where: { id, userId: user.id },
    });
    if (!n) return notFound('Notifikasi');
    if (n.readAt) return n;
    return this.prisma.client.notification.update({
      where: { id },
      data: { readAt: this.clock.now() },
    });
  }

  async markAllRead(user: AuthUser) {
    const r = await this.prisma.client.notification.updateMany({
      where: { userId: user.id, readAt: null },
      data: { readAt: this.clock.now() },
    });
    return { count: r.count };
  }

  /** Dipakai e2e/ops untuk memastikan kalender terbaru terpakai. */
  invalidateCalendar() {
    this.calendar.invalidate();
  }
}
