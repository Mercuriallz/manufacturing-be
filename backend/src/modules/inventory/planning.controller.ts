import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
  AllocationTargetsDto,
  MaterialCheckDto,
  ProductBomDto,
  PurchaseRequestDto,
  PurchaseRequestPageDto,
  StockAlertsDto,
  StockOpnameDto,
  StockOpnamePageDto,
} from '../../contracts/responses';
import {
  AllocationTargetsQueryDto,
  CreatePurchaseRequestDto,
  CreateStockOpnameDto,
  ListPurchaseRequestsDto,
  ListStockOpnamesDto,
  RecordCountsDto,
  ReplaceBomDto,
  StockAlertsQueryDto,
  UpdatePurchaseRequestDto,
} from './planning.dto';
import { PlanningService } from './planning.service';
import {
  PurchaseRequestCtx,
  PurchaseRequestStatus,
  purchaseRequestMachine,
} from './purchase-request.state';
import { PurchaseRequestsService } from './purchase-requests.service';
import {
  StockOpnameCtx,
  StockOpnameStatus,
  stockOpnameMachine,
} from './stock-opname.state';
import { StockOpnamesService } from './stock-opnames.service';

/** BOM per produk: daftar bahan/kemasan per 1 unit produk (FR-IN-05). */
@ApiTags('inventory')
@SkipAudit()
@Controller('products/:id/bom')
export class ProductBomController {
  constructor(private readonly planning: PlanningService) {}

  @Get()
  @CheckAbility('read', 'ProductBom')
  @ApiOkResponse({ type: ProductBomDto })
  get(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.planning.getBom(parseId(id), a);
  }

  /** Mengganti seluruh BOM (daftar lengkap). */
  @Put()
  @CheckAbility('update', 'ProductBom')
  @ApiOkResponse({ type: ProductBomDto })
  replace(
    @Param('id') id: string,
    @Body() dto: ReplaceBomDto,
    @CurrentUser() u: AuthUser,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.planning.replaceBom(parseId(id), dto, u, a);
  }
}

@ApiTags('inventory')
@SkipAudit()
@Controller('purchase-order-items')
export class MaterialCheckController {
  constructor(private readonly planning: PlanningService) {}

  /** Item PO aktif yang membutuhkan bahan/kemasan sebuah lot, untuk pilihan alokasi. */
  @Get('allocation-targets')
  @CheckAbility('read', 'InventoryBatch')
  @ApiOkResponse({ type: AllocationTargetsDto })
  targets(
    @Query() q: AllocationTargetsQueryDto,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.planning.allocationTargets(parseId(q.inventoryBatchId), a);
  }

  /** Kebutuhan bahan/kemasan vs stok untuk satu item PO (FR-IN-05). */
  @Get(':id/material-check')
  @CheckAbility('read', 'InventoryBatch')
  @ApiOkResponse({ type: MaterialCheckDto })
  check(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.planning.materialCheck(parseId(id), a);
  }
}

@ApiTags('inventory')
@SkipAudit()
@Controller('inventory/alerts')
export class StockAlertsController {
  constructor(private readonly planning: PlanningService) {}

  /** Peringatan stok dihitung saat diminta (FR-IN-07): minimum, rencana, kedaluwarsa, kemasan khusus. */
  @Get()
  @CheckAbility('read', 'InventoryBatch')
  @ApiOkResponse({ type: StockAlertsDto })
  list(@Query() q: StockAlertsQueryDto, @CurrentAbility() a: AppAbility) {
    return this.planning.alerts(q.type, a);
  }
}

@ApiTags('inventory')
@SkipAudit()
@Controller('purchase-requests')
export class PurchaseRequestsController extends StateMachineController<
  PurchaseRequestStatus,
  PurchaseRequestCtx
> {
  constructor(
    private readonly prs: PurchaseRequestsService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'purchase_requests',
    subject: 'PurchaseRequest',
    machine: purchaseRequestMachine,
    load: (id: bigint, tx: DbTx) => this.prs.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: PurchaseRequestStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.prs.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'PurchaseRequest')
  @ApiOkResponse({ type: PurchaseRequestPageDto })
  list(@Query() q: ListPurchaseRequestsDto, @CurrentAbility() a: AppAbility) {
    return this.prs.list(q, a);
  }

  @Get(':id')
  @CheckAbility('read', 'PurchaseRequest')
  @ApiOkResponse({ type: PurchaseRequestDto })
  get(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.prs.get(parseId(id), a);
  }

  @Post()
  @CheckAbility('create', 'PurchaseRequest')
  @ApiCreatedResponse({ type: PurchaseRequestDto })
  create(
    @Body() dto: CreatePurchaseRequestDto,
    @CurrentUser() u: AuthUser,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.prs.create(dto, u, a);
  }

  @Patch(':id')
  @CheckAbility('update', 'PurchaseRequest')
  @ApiOkResponse({ type: PurchaseRequestDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdatePurchaseRequestDto,
    @CurrentUser() u: AuthUser,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.prs.update(parseId(id), dto, u, a);
  }
}

@ApiTags('inventory')
@SkipAudit()
@Controller('stock-opnames')
export class StockOpnamesController extends StateMachineController<
  StockOpnameStatus,
  StockOpnameCtx
> {
  constructor(
    private readonly opnames: StockOpnamesService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'stock_opname',
    subject: 'StockOpname',
    machine: stockOpnameMachine,
    load: (id: bigint, tx: DbTx) => this.opnames.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: StockOpnameStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.opnames.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'StockOpname')
  @ApiOkResponse({ type: StockOpnamePageDto })
  list(@Query() q: ListStockOpnamesDto, @CurrentAbility() a: AppAbility) {
    return this.opnames.list(q, a);
  }

  @Get(':id')
  @CheckAbility('read', 'StockOpname')
  @ApiOkResponse({ type: StockOpnameDto })
  get(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.opnames.get(parseId(id), a);
  }

  @Post()
  @CheckAbility('create', 'StockOpname')
  @ApiCreatedResponse({ type: StockOpnameDto })
  create(
    @Body() dto: CreateStockOpnameDto,
    @CurrentUser() u: AuthUser,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.opnames.create(dto, u, a);
  }

  /** Mencatat hasil hitung fisik; selisih dihitung sistem. */
  @Put(':id/counts')
  @CheckAbility('update', 'StockOpname')
  @ApiOkResponse({ type: StockOpnameDto })
  counts(
    @Param('id') id: string,
    @Body() dto: RecordCountsDto,
    @CurrentUser() u: AuthUser,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.opnames.recordCounts(parseId(id), dto, u, a);
  }
}
