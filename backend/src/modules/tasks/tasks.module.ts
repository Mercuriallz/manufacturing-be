import { Module } from '@nestjs/common';
import { DeadlinesModule } from '../deadlines/deadlines.module';
import { DelayReasonsController, TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

@Module({
  imports: [DeadlinesModule],
  controllers: [TasksController, DelayReasonsController],
  providers: [TasksService],
  exports: [TasksService],
})
export class TasksModule {}
