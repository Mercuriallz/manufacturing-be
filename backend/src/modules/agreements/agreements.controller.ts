import {
  AgreementDetailDto,
  AgreementDto,
  AgreementPageDto,
} from '../../contracts/responses';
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
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import { DbTx } from '../../common/prisma/prisma.service';
import { StateMachineController } from '../../common/state-machine';
import type { AuthUser } from '../../common/auth/auth.types';
import { TransitionService } from '../../common/state-machine/transition.service';
import {
  CreateAgreementDto,
  CreateAmendmentDto,
  CreateClauseDto,
  ListAgreementsDto,
  UpdateAgreementDto,
} from './agreements.dto';
import { AgreementsService } from './agreements.service';
import { AgreementCtx, SignStatus, agreementMachine } from './agreements.state';

/** Perjanjian, klausul, addendum (FR-AG-01). Pencatatan audit dilakukan service. */
@ApiTags('agreements')
@SkipAudit()
@Controller('agreements')
export class AgreementsController extends StateMachineController<
  SignStatus,
  AgreementCtx
> {
  constructor(
    private readonly agreements: AgreementsService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'agreements',
    subject: 'Agreement',
    machine: agreementMachine,
    load: (id: bigint, tx: DbTx) => this.agreements.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: SignStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.agreements.persistTransition(id, to, tx, input),
  };

  @Post()
  @CheckAbility('create', 'Agreement')
  @ApiCreatedResponse({ type: AgreementDto })
  create(
    @Body() dto: CreateAgreementDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.agreements.create(dto, ability);
  }

  @Get()
  @CheckAbility('read', 'Agreement')
  @ApiOkResponse({ type: AgreementPageDto })
  list(@Query() q: ListAgreementsDto, @CurrentAbility() ability: AppAbility) {
    return this.agreements.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Agreement')
  @ApiOkResponse({ type: AgreementDetailDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.agreements.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Agreement')
  @ApiOkResponse({ type: AgreementDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateAgreementDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.agreements.update(parseId(id), dto, ability);
  }

  @Post(':id/clauses')
  @CheckAbility('update', 'Agreement')
  addClause(
    @Param('id') id: string,
    @Body() dto: CreateClauseDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.agreements.addClause(parseId(id), dto, ability);
  }

  @Post(':id/amendments')
  @CheckAbility('update', 'Agreement')
  addAmendment(
    @Param('id') id: string,
    @Body() dto: CreateAmendmentDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.agreements.addAmendment(parseId(id), dto, ability);
  }
}
