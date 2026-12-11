import { Module } from '@nestjs/common';
import { DeadlinesModule } from '../deadlines/deadlines.module';
import {
  BatchesController,
  QcController,
  RetainedSamplesController,
} from './batches.controller';
import { BatchesService } from './batches.service';
import { ProductionController } from './production.controller';
import { ProductionService } from './production.service';
import { QcService } from './qc.service';

@Module({
  imports: [DeadlinesModule],
  controllers: [
    ProductionController,
    BatchesController,
    QcController,
    RetainedSamplesController,
  ],
  providers: [ProductionService, BatchesService, QcService],
  exports: [ProductionService, BatchesService, QcService],
})
export class ProductionModule {}
