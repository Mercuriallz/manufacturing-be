import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { toIsoDate } from '../../common/time/working-day-calculator';

const CLOSED_TASK = ['selesai', 'batal'];

export interface DailyRunResult {
  deadlinesOverdue: number;
  tasksFlagged: number;
  tasksCleared: number;
  notificationsCreated: number;
}

/**
 * Pekerjaan harian Deadline Engine (BE spec §7.1, §7.4). Idempotens: aman dijalankan ulang di hari yang sama.
 * Tidak ada logika waktu di sini selain `today` dari ClockService (bisa di-mock).
 */
@Injectable()
export class DeadlineSchedulerService {
  private readonly log = new Logger(DeadlineSchedulerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async runDaily(today = this.clock.today()): Promise<DailyRunResult> {
    const overdue = await this.markOverdue(today);
    const notificationsCreated = await this.sendReminders(today);
    const result = { ...overdue, notificationsCreated };
    this.log.log(
      `Daily deadline run ${toIsoDate(today)}: ${JSON.stringify(result)}`,
    );
    return result;
  }

  /**
   * "Terlambat" dihitung sistem (BR-02): deadline berjalan yang lewat jatuh tempo menjadi `terlewat`;
   * task terbuka pada deadline yang sudah lewat ditandai `is_overdue`. Bila jatuh tempo digeser maju, tanda dilepas.
   */
  async markOverdue(today: Date) {
    const c = this.prisma.client;
    const late = await c.deadline.updateMany({
      where: { status: 'berjalan', dueDate: { lt: today } },
      data: { status: 'terlewat' },
    });
    // deadline yang kembali berjalan setelah dijadwal ulang ditangani `DeadlineEngine.reschedule`
    const flagged = await c.task.updateMany({
      where: {
        isOverdue: false,
        status: { notIn: CLOSED_TASK },
        deadline: {
          dueDate: { lt: today },
          status: { in: ['berjalan', 'terlewat'] },
        },
      },
      data: { isOverdue: true },
    });
    const cleared = await c.task.updateMany({
      where: {
        isOverdue: true,
        status: { notIn: CLOSED_TASK },
        deadline: { dueDate: { gte: today } },
      },
      data: { isOverdue: false },
    });
    return {
      deadlinesOverdue: late.count,
      tasksFlagged: flagged.count,
      tasksCleared: cleared.count,
    };
  }

  /** Pengingat dan eskalasi per `reminder_schedules`; unik `(deadline_id, offset_days, user_id)` di DB. */
  async sendReminders(today: Date): Promise<number> {
    const c = this.prisma.client;
    const [deadlines, defaults, direktur] = await Promise.all([
      c.deadline.findMany({
        where: { status: { in: ['berjalan', 'terlewat'] } },
        include: {
          rule: { include: { reminderSchedulesByRule: true } },
          tasksByDeadline: {
            where: { status: { notIn: CLOSED_TASK } },
            select: { picUserId: true },
          },
        },
      }),
      c.reminderSchedule.findMany({ where: { ruleId: null } }),
      this.usersWithRole('DIR'),
    ]);

    let created = 0;
    for (const dl of deadlines) {
      const offset = this.clock_diff(today, dl.dueDate);
      const own = dl.rule.reminderSchedulesByRule;
      const schedules = (own.length ? own : defaults).filter(
        (s) => s.offsetDays === offset,
      );
      if (!schedules.length) continue;

      let pics = [
        ...new Set(
          dl.tasksByDeadline.flatMap((t) => (t.picUserId ? [t.picUserId] : [])),
        ),
      ];
      if (!pics.length && dl.rule.responsibleRoleId)
        pics = await this.usersWithRoleId(dl.rule.responsibleRoleId);
      const atasan = pics.length
        ? (
            await c.user.findMany({
              where: { id: { in: pics }, isActive: true },
              select: { supervisorId: true },
            })
          ).flatMap((u) => (u.supervisorId ? [u.supervisorId] : []))
        : [];

      for (const s of schedules) {
        const wanted = new Set(s.recipients.split(',').map((r) => r.trim()));
        const users = new Set<bigint>([
          ...(wanted.has('pic') ? pics : []),
          ...(wanted.has('atasan') ? atasan : []),
          ...(wanted.has('direktur') ? direktur : []),
        ]);
        if (!users.size) continue;
        const res = await c.notification.createMany({
          data: [...users].map((userId) => ({
            userId,
            deadlineId: dl.id,
            entityType: dl.entityType,
            entityId: dl.entityId,
            channel: 'in_app',
            offsetDays: offset,
            sentAt: this.clock.now(),
            message: this.message(s.level, dl.rule.name, dl.dueDate, offset),
          })),
          skipDuplicates: true,
        });
        created += res.count;
      }
    }
    return created;
  }

  private clock_diff(today: Date, due: Date) {
    return Math.round((today.getTime() - due.getTime()) / 86_400_000);
  }

  private message(level: string, name: string, due: Date, offset: number) {
    const when =
      offset === 0
        ? 'jatuh tempo hari ini'
        : offset < 0
          ? `jatuh tempo ${-offset} hari lagi`
          : `terlambat ${offset} hari`;
    const tag = level.charAt(0).toUpperCase() + level.slice(1);
    return `${tag}: ${name} ${when} (${toIsoDate(due)}).`;
  }

  private async usersWithRole(code: string) {
    const rows = await this.prisma.client.userRole.findMany({
      where: { role: { code }, user: { isActive: true } },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  private async usersWithRoleId(roleId: bigint) {
    const rows = await this.prisma.client.userRole.findMany({
      where: { roleId, user: { isActive: true } },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }
}
