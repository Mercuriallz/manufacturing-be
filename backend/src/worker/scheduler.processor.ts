import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { PrismaService } from '../common/prisma/prisma.service';
import { SettingsService } from '../common/settings/settings.service';
import { APP_TZ } from '../common/time/clock.service';
import { dailyCron } from './daily-cron';
import { DeadlineSchedulerService } from '../modules/deadlines/deadline-scheduler.service';

export const SCHEDULER_QUEUE = 'scheduler';
const DAILY_JOB = 'deadline-daily';

/** Job harian: OverdueJob lalu ReminderJob (BE spec §7.1). */
@Injectable()
@Processor(SCHEDULER_QUEUE)
export class SchedulerProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly log = new Logger(SchedulerProcessor.name);

  constructor(
    @InjectQueue(SCHEDULER_QUEUE) private readonly queue: Queue,
    private readonly scheduler: DeadlineSchedulerService,
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async onApplicationBootstrap() {
    const at = await this.settings.get<string>(
      'scheduler.daily_run_at',
      '07:00',
    );
    await this.queue.upsertJobScheduler(
      DAILY_JOB,
      { pattern: dailyCron(at), tz: APP_TZ },
      { name: DAILY_JOB },
    );
    this.log.log(`Jadwal harian dipasang: ${dailyCron(at)} ${APP_TZ}`);
  }

  async process() {
    return this.scheduler.runDaily();
  }
}
