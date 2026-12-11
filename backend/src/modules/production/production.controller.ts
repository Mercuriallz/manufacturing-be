import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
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
  ProductionRecordDto,
  ProductionRecordPageDto,
} from '../../contracts/responses';
import {
  CreateProductionRecordDto,
  ListProductionRecordsDto,
  SetReadinessDto,
} from './production.dto';
import { ProductionService } from './production.service';
import {
  ProductionCtx,
  ProductionStatus,
  productionMachine,
} from './production.state';

/** Kesiapan produksi per item PO (FR-OP-01/02). Status hanya lewat transisi. */
@ApiTags('production')
@SkipAudit()
@Controller('production-records')
export class ProductionController extends StateMachineController<
  ProductionStatus,
  ProductionCtx
> {
  constructor(
    private readonly production: ProductionService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'production_records',
    subject: 'ProductionRecord',
    machine: productionMachine,
    load: (id: bigint, tx: DbTx) => this.production.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: ProductionStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.production.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'ProductionRecord')
  @ApiOkResponse({ type: ProductionRecordPageDto })
  list(
    @Query() q: ListProductionRecordsDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.production.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'ProductionRecord')
  @ApiOkResponse({ type: ProductionRecordDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.production.get(parseId(id), ability);
  }

  @Post()
  @CheckAbility('create', 'ProductionRecord')
  @ApiCreatedResponse({ type: [ProductionRecordDto] })
  create(
    @Body() dto: CreateProductionRecordDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.production.create(dto, user, ability);
  }

  @Post(':id/refresh')
  @HttpCode(200)
  @CheckAbility('update', 'ProductionRecord')
  @ApiOkResponse({ type: ProductionRecordDto })
  refresh(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.production.refresh(parseId(id), ability);
  }

  @Put(':id/readiness/:checkId')
  @CheckAbility('update', 'ProductionRecord')
  @ApiOkResponse({ type: ProductionRecordDto })
  setReadiness(
    @Param('id') id: string,
    @Param('checkId') checkId: string,
    @Body() dto: SetReadinessDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.production.setReadiness(
      parseId(id),
      parseId(checkId),
      dto,
      user,
      ability,
    );
  }
}
