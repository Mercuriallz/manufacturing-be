import { Module } from '@nestjs/common';
import { ApprovalWorkflowsService } from './approval-workflows.service';
import {
  ApprovalWorkflowsController,
  ApprovalsController,
} from './approvals.controller';
import { ApprovalsService } from './approvals.service';

@Module({
  controllers: [ApprovalsController, ApprovalWorkflowsController],
  providers: [ApprovalsService, ApprovalWorkflowsService],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
