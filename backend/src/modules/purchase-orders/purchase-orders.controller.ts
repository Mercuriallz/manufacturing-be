import {
  Body,
  Controller,
  Delete,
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
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import { DbTx } from '../../common/prisma/prisma.service';
import { StateMachineController } from '../../common/state-machine';
import { TransitionService } from '../../common/state-machine/transition.service';
import {
  PoCommitmentDto,
  PoDetailDto,
  PoItemDto,
  PoPageDto,
  PoStageDto,
} from '../../contracts/responses';
import {
  AddItemDto,
  CreatePoDto,
  CreateStageDto,
  ListPoDto,
  UpdateItemDto,
  UpdatePoDto,
} from './purchase-orders.dto';
import { PurchaseOrdersService } from './purchase-orders.service';
import { PoCtx, PoStatus, poMachine } from './purchase-orders.state';

/** Purchase Order (FR-PO-01..06). Status hanya berubah lewat transisi; audit dicatat service. */
@ApiTags('purchase-orders')
@SkipAudit()
@Controller('purchase-orders')
export class PurchaseOrdersController extends StateMachineController<
  PoStatus,
  PoCtx
> {
  constructor(
    private readonly pos: PurchaseOrdersService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'purchase_orders',
    subject: 'PurchaseOrder',
    machine: poMachine,
    load: (id: bigint, tx: DbTx) => this.pos.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: PoStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.pos.persistTransition(id, to, tx, input),
  };

  @Post()
  @CheckAbility('create', 'PurchaseOrder')
  @ApiCreatedResponse({ type: PoDetailDto })
  create(@Body() dto: CreatePoDto, @CurrentAbility() a: AppAbility) {
    return this.pos.create(dto, a);
  }

  @Get()
  @CheckAbility('read', 'PurchaseOrder')
  @ApiOkResponse({ type: PoPageDto })
  list(@Query() q: ListPoDto, @CurrentAbility() a: AppAbility) {
    return this.pos.list(q, a);
  }

  @Get(':id')
  @CheckAbility('read', 'PurchaseOrder')
  @ApiOkResponse({ type: PoDetailDto })
  get(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.pos.get(parseId(id), a);
  }

  @Patch(':id')
  @CheckAbility('update', 'PurchaseOrder')
  @ApiOkResponse({ type: PoDetailDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdatePoDto,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.pos.update(parseId(id), dto, a);
  }

  @Get(':id/commitment')
  @CheckAbility('read', 'PurchaseOrder')
  @ApiOkResponse({ type: PoCommitmentDto })
  commitment(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.pos.getCommitment(parseId(id), a);
  }

  @Post(':id/items')
  @CheckAbility('update', 'PurchaseOrder')
  @ApiCreatedResponse({ type: PoItemDto })
  addItem(
    @Param('id') id: string,
    @Body() dto: AddItemDto,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.pos.addItem(parseId(id), dto, a);
  }

  @Patch(':id/items/:itemId')
  @CheckAbility('update', 'PurchaseOrder')
  @ApiOkResponse({ type: PoItemDto })
  updateItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateItemDto,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.pos.updateItem(parseId(id), parseId(itemId), dto, a);
  }

  @Delete(':id/items/:itemId')
  @HttpCode(204)
  @CheckAbility('update', 'PurchaseOrder')
  removeItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.pos.removeItem(parseId(id), parseId(itemId), a);
  }

  @Post(':id/stages')
  @CheckAbility('update', 'PurchaseOrder')
  @ApiCreatedResponse({ type: PoStageDto })
  addStage(
    @Param('id') id: string,
    @Body() dto: CreateStageDto,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.pos.addStage(parseId(id), dto, a);
  }
}
