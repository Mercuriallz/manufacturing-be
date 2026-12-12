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
import { DeliveryDto, DeliveryPageDto } from '../../contracts/responses';
import {
  CreateDeliveryDto,
  ListDeliveriesDto,
  RecordHandoverDto,
  UpdateDeliveryDto,
} from './delivery.dto';
import { DeliveryService } from './delivery.service';
import { DeliveryCtx, DeliveryStatus, deliveryMachine } from './delivery.state';

/** Penyerahan produk dan BA Serah Terima (FR-DL-01/02). Status hanya lewat transisi. */
@ApiTags('delivery')
@SkipAudit()
@Controller('deliveries')
export class DeliveryController extends StateMachineController<
  DeliveryStatus,
  DeliveryCtx
> {
  constructor(
    private readonly deliveries: DeliveryService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'deliveries',
    subject: 'Delivery',
    machine: deliveryMachine,
    load: (id: bigint, tx: DbTx) => this.deliveries.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: DeliveryStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.deliveries.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'Delivery')
  @ApiOkResponse({ type: DeliveryPageDto })
  list(@Query() q: ListDeliveriesDto, @CurrentAbility() ability: AppAbility) {
    return this.deliveries.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Delivery')
  @ApiOkResponse({ type: DeliveryDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.deliveries.get(parseId(id), ability);
  }

  @Post()
  @CheckAbility('create', 'Delivery')
  @ApiCreatedResponse({ type: DeliveryDto })
  create(
    @Body() dto: CreateDeliveryDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.deliveries.create(dto, user, ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Delivery')
  @ApiOkResponse({ type: DeliveryDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateDeliveryDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.deliveries.update(parseId(id), dto, user, ability);
  }

  @Post(':id/handover')
  @HttpCode(200)
  @CheckAbility('update', 'Delivery')
  @ApiOkResponse({ type: DeliveryDto })
  handover(
    @Param('id') id: string,
    @Body() dto: RecordHandoverDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.deliveries.recordHandover(parseId(id), dto, user, ability);
  }
}
