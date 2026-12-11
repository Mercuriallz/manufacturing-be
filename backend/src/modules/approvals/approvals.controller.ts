import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import {
  ApprovalRequestDetailDto,
  ApprovalRequestPageDto,
} from '../../contracts/responses';
import { ListApprovalsDto } from './approvals.dto';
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
