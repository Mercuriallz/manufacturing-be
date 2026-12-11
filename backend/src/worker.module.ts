import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditModule } from './common/audit/audit.module';
import { PrismaModule } from './common/prisma/prisma.module';
import { TimeModule } from './common/time/time.module';
import { AppConfigModule } from './config/app-config.module';
import type { Env } from './config/env';
import { InventoryAlertsService } from './modules/inventory/inventory-alerts.service';
import { PlanningService } from './modules/inventory/planning.service';
import { StockService } from './modules/inventory/stock.service';
import { DeadlineSchedulerService } from './modules/deadlines/deadline-scheduler.service';
import {
  SCHEDULER_QUEUE,
  SchedulerProcessor,
} from './worker/scheduler.processor';

/** Modul worker (BE spec §15): scheduler harian Deadline Engine. Pengiriman email/WA/push menyusul. */
@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    TimeModule,
    AuditModule,
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const u = new URL(config.get('REDIS_URL', { infer: true }));
        return {
          connection: {
            host: u.hostname,
            port: Number(u.port || 6379),
            username: u.username || undefined,
            password: u.password || undefined,
          },
        };
      },
    }),
    BullModule.registerQueue({ name: SCHEDULER_QUEUE }),
  ],
  providers: [
    DeadlineSchedulerService,
    InventoryAlertsService,
    PlanningService,
    StockService,
    SchedulerProcessor,
  ],
})
export class WorkerModule {}
