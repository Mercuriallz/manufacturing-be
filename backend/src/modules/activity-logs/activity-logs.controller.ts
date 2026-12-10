import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { parseId } from '../../common/http/ids';
import { EntityHistoryDto, ListActivityLogsDto } from './activity-logs.dto';
import { ActivityLogsService } from './activity-logs.service';

/** Riwayat aktivitas (append-only, hanya baca). Tidak ada endpoint tulis. */
@ApiTags('activity-logs')
@Controller('activity-logs')
export class ActivityLogsController {
  constructor(private readonly logs: ActivityLogsService) {}

  @Get()
  @CheckAbility('read', 'ActivityLog')
  list(@Query() q: ListActivityLogsDto) {
    return this.logs.list(q);
  }

  @Get('entity/:entityType/:id')
  history(
    @Param('entityType') entityType: string,
    @Param('id') id: string,
    @Query() q: EntityHistoryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.logs.forEntity(entityType, parseId(id), q, user);
  }
}
