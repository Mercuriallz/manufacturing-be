import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import {
  CountDto,
  DeadlineDetailDto,
  DeadlineDto,
  DeadlinePageDto,
  DeadlineRuleDto,
  DeadlineRuleListItemDto,
  NotificationDto,
  NotificationPageDto,
} from '../../contracts/responses';
import {
  CancelDeadlineDto,
  CreateDeadlineDto,
  FulfillDeadlineDto,
  ListDeadlinesDto,
  ListNotificationsDto,
  RescheduleDeadlineDto,
  UpdateDeadlineRuleDto,
} from './deadlines.dto';
import { DeadlinesService } from './deadlines.service';

/**
 * Status deadline tidak diterima dari klien: `terlewat` dihitung sistem (BR-02), `terpenuhi`/`dibatalkan` lewat
 * aksi eksplisit di bawah, due date selalu dihitung dari tanggal peristiwa (BR-05).
 */
@ApiTags('deadlines')
@Controller('deadlines')
export class DeadlinesController {
  constructor(private readonly deadlines: DeadlinesService) {}

  @Get()
  @CheckAbility('read', 'Deadline')
  @ApiOkResponse({ type: DeadlinePageDto })
  list(
    @Query() q: ListDeadlinesDto,
    @CurrentAbility() a: AppAbility,
    @CurrentUser() u: AuthUser,
  ) {
    return this.deadlines.list(q, a, u);
  }

  @Get(':id')
  @CheckAbility('read', 'Deadline')
  @ApiOkResponse({ type: DeadlineDetailDto })
  get(
    @Param('id') id: string,
    @CurrentAbility() a: AppAbility,
    @CurrentUser() u: AuthUser,
  ) {
    return this.deadlines.get(parseId(id), a, u);
  }

  @Post()
  @CheckAbility('update', 'Deadline')
  @ApiCreatedResponse({ type: DeadlineDto })
  create(
    @Body() dto: CreateDeadlineDto,
    @CurrentAbility() a: AppAbility,
    @CurrentUser() u: AuthUser,
  ) {
    return this.deadlines.create(dto, a, u);
  }

  @Post(':id/reschedule')
  @CheckAbility('update', 'Deadline')
  @ApiCreatedResponse({ type: DeadlineDto })
  reschedule(
    @Param('id') id: string,
    @Body() dto: RescheduleDeadlineDto,
    @CurrentAbility() a: AppAbility,
    @CurrentUser() u: AuthUser,
  ) {
    return this.deadlines.reschedule(parseId(id), dto, a, u);
  }

  @Post(':id/fulfill')
  @CheckAbility('update', 'Deadline')
  @ApiCreatedResponse({ type: DeadlineDto })
  fulfill(
    @Param('id') id: string,
    @Body() dto: FulfillDeadlineDto,
    @CurrentAbility() a: AppAbility,
    @CurrentUser() u: AuthUser,
  ) {
    return this.deadlines.fulfill(parseId(id), dto, a, u);
  }

  @Post(':id/cancel')
  @CheckAbility('update', 'Deadline')
  @ApiCreatedResponse({ type: DeadlineDto })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelDeadlineDto,
    @CurrentAbility() a: AppAbility,
    @CurrentUser() u: AuthUser,
  ) {
    return this.deadlines.cancel(parseId(id), dto, a, u);
  }
}

@ApiTags('deadlines')
@Controller('deadline-rules')
export class DeadlineRulesController {
  constructor(private readonly deadlines: DeadlinesService) {}

  @Get()
  @CheckAbility('read', 'DeadlineRule')
  @ApiOkResponse({ type: [DeadlineRuleListItemDto] })
  list() {
    return this.deadlines.listRules();
  }

  @Patch(':id')
  @CheckAbility('update', 'DeadlineRule')
  @ApiOkResponse({ type: DeadlineRuleDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateDeadlineRuleDto,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.deadlines.updateRule(parseId(id), dto, a);
  }
}

/** Notifikasi in-app milik pengguna yang login. Pengguna hanya pernah melihat miliknya sendiri. */
@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly deadlines: DeadlinesService) {}

  @Get()
  @CheckAbility('read', 'Notification')
  @ApiOkResponse({ type: NotificationPageDto })
  list(@Query() q: ListNotificationsDto, @CurrentUser() u: AuthUser) {
    return this.deadlines.notifications(q, u);
  }

  @Get('unread-count')
  @CheckAbility('read', 'Notification')
  @ApiOkResponse({ type: CountDto })
  unread(@CurrentUser() u: AuthUser) {
    return this.deadlines.unreadCount(u);
  }

  @Post('read-all')
  @CheckAbility('update', 'Notification')
  @ApiCreatedResponse({ type: CountDto })
  readAll(@CurrentUser() u: AuthUser) {
    return this.deadlines.markAllRead(u);
  }

  @Post(':id/read')
  @CheckAbility('update', 'Notification')
  @ApiCreatedResponse({ type: NotificationDto })
  read(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.deadlines.markRead(parseId(id), u);
  }
}
