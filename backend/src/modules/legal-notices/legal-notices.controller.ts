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
import { DbTx } from '../../common/prisma/prisma.service';
import { StateMachineController } from '../../common/state-machine';
import { TransitionService } from '../../common/state-machine/transition.service';
import { LegalNoticeDto, LegalNoticePageDto } from '../../contracts/responses';
import {
  CreateLegalNoticeDto,
  ListLegalNoticesDto,
  UpdateLegalNoticeDto,
} from './legal-notices.dto';
import { LegalNoticesService } from './legal-notices.service';
import {
  LegalNoticeCtx,
  LegalNoticeStatus,
  legalNoticeMachine,
} from './legal-notices.state';

/** Surat teguran, Force Majeure, dan pengakhiran kerja sama (BRD §27, §35). Status hanya lewat transisi. */
@ApiTags('legal-notices')
@SkipAudit()
@Controller('legal-notices')
export class LegalNoticesController extends StateMachineController<
  LegalNoticeStatus,
  LegalNoticeCtx
> {
  constructor(
    private readonly notices: LegalNoticesService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'legal_notices',
    subject: 'LegalNotice',
    machine: legalNoticeMachine,
    load: (id: bigint, tx: DbTx) => this.notices.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: LegalNoticeStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.notices.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'LegalNotice')
  @ApiOkResponse({ type: LegalNoticePageDto })
  list(@Query() q: ListLegalNoticesDto, @CurrentAbility() ability: AppAbility) {
    return this.notices.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'LegalNotice')
  @ApiOkResponse({ type: LegalNoticeDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.notices.get(parseId(id), ability);
  }

  @Post()
  @CheckAbility('create', 'LegalNotice')
  @ApiCreatedResponse({ type: LegalNoticeDto })
  create(@Body() dto: CreateLegalNoticeDto, @CurrentUser() user: AuthUser) {
    return this.notices.create(dto, user);
  }

  @Patch(':id')
  @CheckAbility('update', 'LegalNotice')
  @ApiOkResponse({ type: LegalNoticeDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateLegalNoticeDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.notices.update(parseId(id), dto, user, ability);
  }
}
