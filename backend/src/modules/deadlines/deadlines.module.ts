import { Module } from '@nestjs/common';
import { DeadlineEngine } from './deadline-engine.service';
import { DeadlineSchedulerService } from './deadline-scheduler.service';
import {
  DeadlineRulesController,
  DeadlinesController,
  NotificationsController,
} from './deadlines.controller';
import { DeadlinesService } from './deadlines.service';

/** Deadline Engine + notifikasi in-app (F3). `DeadlineEngine` diekspor untuk modul domain yang memicu peristiwa. */
@Module({
  controllers: [
    DeadlinesController,
    DeadlineRulesController,
    NotificationsController,
  ],
  providers: [DeadlinesService, DeadlineEngine, DeadlineSchedulerService],
  exports: [DeadlineEngine, DeadlineSchedulerService],
})
export class DeadlinesModule {}
