import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { RoleDashboardsService } from './role-dashboards.service';

@Module({
  imports: [ApprovalsModule],
  controllers: [DashboardController],
  providers: [DashboardService, RoleDashboardsService],
})
export class DashboardModule {}
