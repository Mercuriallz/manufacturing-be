import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import {
  ApprovalWorkflowDto,
  ApprovalWorkflowListDto,
  ApprovalRequestDetailDto,
  ApprovalRequestPageDto,
} from '../../contracts/responses';
import { ListApprovalsDto } from './approvals.dto';
import {
  CreateApprovalWorkflowDto,
  UpdateApprovalWorkflowDto,
} from './approval-workflows.dto';
import { ApprovalWorkflowsService } from './approval-workflows.service';
import { ApprovalsService } from './approvals.service';

/**
 * Approval Inbox (read-only). Keputusan dibuat lewat transisi entitas sumber (mis. `POST /agreements/:id/transitions`
 * dengan `approve` / `request_revision`), supaya keputusan dan perubahan status atomik dan tercatat satu riwayat.
 */
@ApiTags('approvals')
@SkipAudit()
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  @CheckAbility('read', 'ApprovalRequest')
  @ApiOkResponse({ type: ApprovalRequestPageDto })
  list(
    @Query() q: ListApprovalsDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.approvals.list(q, ability, user);
  }

  @Get(':id')
  @CheckAbility('read', 'ApprovalRequest')
  @ApiOkResponse({ type: ApprovalRequestDetailDto })
  get(
    @Param('id') id: string,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.approvals.get(parseId(id), ability, user);
  }
}

@ApiTags('approvals')
@Controller('approval-workflows')
export class ApprovalWorkflowsController {
  constructor(private readonly workflows: ApprovalWorkflowsService) {}

  @Get()
  @CheckAbility('read', 'ApprovalWorkflow')
  @ApiOkResponse({ type: ApprovalWorkflowListDto })
  list() {
    return this.workflows.list();
  }

  @Post()
  @CheckAbility('read', 'ApprovalWorkflow')
  @ApiCreatedResponse({ type: ApprovalWorkflowDto })
  create(
    @Body() dto: CreateApprovalWorkflowDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.workflows.create(dto, user);
  }

  @Put(':id')
  @CheckAbility('read', 'ApprovalWorkflow')
  @ApiOkResponse({ type: ApprovalWorkflowDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateApprovalWorkflowDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.workflows.update(parseId(id), dto, user);
  }
}
