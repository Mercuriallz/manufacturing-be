import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import {
  ReconciliationDto,
  ReconciliationPageDto,
} from '../../contracts/responses';
import {
  CreateReconciliationDto,
  ListReconciliationsDto,
  SettleReconciliationDto,
  UpdateReconciliationDto,
} from './reconciliations.dto';
import { ReconciliationsService } from './reconciliations.service';
import {
  ReconciliationCtx,
  ReconciliationStatus,
  reconciliationMachine,
} from './reconciliations.state';

/** Rekonsiliasi operasional (FR-FN-05). Status hanya lewat transisi. */
@ApiTags('finance')
@SkipAudit()
@Controller('reconciliations')
export class ReconciliationsController extends StateMachineController<
  ReconciliationStatus,
  ReconciliationCtx
> {
  constructor(
    private readonly recons: ReconciliationsService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'reconciliations',
    subject: 'Reconciliation',
    machine: reconciliationMachine,
    load: (id: bigint, tx: DbTx) => this.recons.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: ReconciliationStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.recons.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'Reconciliation')
  @ApiOkResponse({ type: ReconciliationPageDto })
  list(
    @Query() q: ListReconciliationsDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.recons.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Reconciliation')
  @ApiOkResponse({ type: ReconciliationDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.recons.get(parseId(id), ability);
  }

  @Post()
  @CheckAbility('create', 'Reconciliation')
  @ApiCreatedResponse({ type: ReconciliationDto })
  create(
    @Body() dto: CreateReconciliationDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.recons.create(dto, user, ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Reconciliation')
  @ApiOkResponse({ type: ReconciliationDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateReconciliationDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.recons.update(parseId(id), dto, user, ability);
  }

  @Post(':id/settlement')
  @HttpCode(200)
  @CheckAbility('update', 'Reconciliation')
  @ApiOkResponse({ type: ReconciliationDto })
  settlement(
    @Param('id') id: string,
    @Body() dto: SettleReconciliationDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.recons.settlement(parseId(id), dto, user, ability);
  }
}
