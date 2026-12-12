import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { DeadlinesModule } from '../deadlines/deadlines.module';
import { LegalNoticesController } from './legal-notices.controller';
import { LegalNoticesService } from './legal-notices.service';

@Module({
  imports: [ApprovalsModule, DeadlinesModule],
  controllers: [LegalNoticesController],
  providers: [LegalNoticesService],
  exports: [LegalNoticesService],
})
export class LegalNoticesModule {}
