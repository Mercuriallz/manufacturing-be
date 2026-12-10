import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { DashboardDirectorDto } from '../../contracts/responses';
import { DashboardService } from './dashboard.service';

@ApiTags('dashboard')
@SkipAudit()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('director')
  @CheckAbility('read', 'Dashboard')
  @ApiOkResponse({ type: DashboardDirectorDto })
  director(@CurrentAbility() ability: AppAbility) {
    return this.dashboard.director(ability);
  }
}
