import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import {
  DashboardCsDto,
  DashboardDirectorDto,
  DashboardFinanceDto,
  DashboardLegalDto,
  DashboardOpsDto,
  DashboardPicDto,
} from '../../contracts/responses';
import { RoleDashboardsService } from './role-dashboards.service';
import { DashboardService } from './dashboard.service';

@ApiTags('dashboard')
@SkipAudit()
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly roles: RoleDashboardsService,
  ) {}

  @Get('director')
  @CheckAbility('read', 'Dashboard')
  @ApiOkResponse({ type: DashboardDirectorDto })
  director(@CurrentAbility() ability: AppAbility) {
    return this.dashboard.director(ability);
  }

  @Get('cs')
  @CheckAbility('read', 'Dashboard')
  @ApiOkResponse({ type: DashboardCsDto })
  cs(@CurrentUser() user: AuthUser, @CurrentAbility() ability: AppAbility) {
    return this.roles.cs(user, ability);
  }

  @Get('legal')
  @CheckAbility('read', 'Dashboard')
  @ApiOkResponse({ type: DashboardLegalDto })
  legal(@CurrentUser() user: AuthUser, @CurrentAbility() ability: AppAbility) {
    return this.roles.legal(user, ability);
  }

  @Get('ops')
  @CheckAbility('read', 'Dashboard')
  @ApiOkResponse({ type: DashboardOpsDto })
  ops(@CurrentUser() user: AuthUser, @CurrentAbility() ability: AppAbility) {
    return this.roles.ops(user, ability);
  }

  @Get('pic')
  @CheckAbility('read', 'Dashboard')
  @ApiOkResponse({ type: DashboardPicDto })
  pic(@CurrentUser() user: AuthUser, @CurrentAbility() ability: AppAbility) {
    return this.roles.pic(user, ability);
  }

  @Get('finance')
  @CheckAbility('read', 'Dashboard')
  @ApiOkResponse({ type: DashboardFinanceDto })
  finance(
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.roles.finance(user, ability);
  }
}
