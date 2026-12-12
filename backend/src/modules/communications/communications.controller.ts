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
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import {
  CommunicationLogDto,
  CommunicationLogPageDto,
} from '../../contracts/responses';
import {
  CreateCommunicationDto,
  CreateFollowUpDto,
  ListCommunicationsDto,
  UpdateCommunicationDto,
} from './communications.dto';
import { CommunicationsService } from './communications.service';

/** Communication Log manual (FR-CM-01, FR-CM-07). Kanal otomatis (email/WA) belum ada. */
@ApiTags('communications')
@SkipAudit()
@Controller('communications')
export class CommunicationsController {
  constructor(private readonly comms: CommunicationsService) {}

  @Get()
  @CheckAbility('read', 'CommunicationLog')
  @ApiOkResponse({ type: CommunicationLogPageDto })
  list(
    @Query() q: ListCommunicationsDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.comms.list(q, ability, user);
  }

  @Get(':id')
  @CheckAbility('read', 'CommunicationLog')
  @ApiOkResponse({ type: CommunicationLogDto })
  get(
    @Param('id') id: string,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.comms.get(parseId(id), ability, user);
  }

  @Post()
  @CheckAbility('create', 'CommunicationLog')
  @ApiCreatedResponse({ type: CommunicationLogDto })
  create(
    @Body() dto: CreateCommunicationDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.comms.create(dto, user, ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'CommunicationLog')
  @ApiOkResponse({ type: CommunicationLogDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCommunicationDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.comms.update(parseId(id), dto, user, ability);
  }

  @Post(':id/follow-up')
  @CheckAbility('update', 'CommunicationLog')
  @ApiCreatedResponse({ type: CommunicationLogDto })
  followUp(
    @Param('id') id: string,
    @Body() dto: CreateFollowUpDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.comms.followUp(parseId(id), dto, user, ability);
  }
}
