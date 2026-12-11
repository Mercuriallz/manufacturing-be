import { Module } from '@nestjs/common';
import { DeadlinesModule } from '../deadlines/deadlines.module';
import { BpomController } from './bpom.controller';
import { BpomService } from './bpom.service';

@Module({
  imports: [DeadlinesModule],
  controllers: [BpomController],
  providers: [BpomService],
  exports: [BpomService],
})
export class BpomModule {}
