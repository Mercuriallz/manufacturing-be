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
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import { DbTx } from '../../common/prisma/prisma.service';
import { StateMachineController } from '../../common/state-machine';
import { TransitionService } from '../../common/state-machine/transition.service';
import {
  InventoryLocationDto,
  InventoryLocationPageDto,
  InventoryLotDto,
  InventoryLotPageDto,
  InventoryTransactionPageDto,
  PackagingImageUrlDto,
  PackagingItemDto,
  PackagingItemPageDto,
  RawMaterialDto,
  RawMaterialPageDto,
  StockAllocationDto,
  StockAllocationPageDto,
  SupplierDto,
  SupplierPageDto,
} from '../../contracts/responses';
import {
  CreateAllocationDto,
  CreateLocationDto,
  CreatePackagingDto,
  CreateRawMaterialDto,
  CreateSupplierDto,
  CreateTransactionDto,
  ListAllocationsDto,
  ListLocationsDto,
  ListLotsDto,
  ListPackagingDto,
  ListRawMaterialsDto,
  ListSuppliersDto,
  ListTransactionsDto,
  ReceiveStockDto,
  UpdateLocationDto,
  UpdatePackagingDto,
  UpdateRawMaterialDto,
  UpdateSupplierDto,
} from './inventory.dto';
import { LotCtx, LotQuality, lotMachine } from './lot.state';
import { MastersService } from './masters.service';
import { StockService } from './stock.service';

@ApiTags('inventory')
@SkipAudit()
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly m: MastersService) {}
  @Get()
  @CheckAbility('read', 'Supplier')
  @ApiOkResponse({ type: SupplierPageDto })
  list(@Query() q: ListSuppliersDto, @CurrentAbility() a: AppAbility) {
    return this.m.listSuppliers(q, a);
  }
  @Get(':id')
  @CheckAbility('read', 'Supplier')
  @ApiOkResponse({ type: SupplierDto })
  get(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.m.getSupplier(parseId(id), a);
  }
  @Post()
  @CheckAbility('create', 'Supplier')
  @ApiCreatedResponse({ type: SupplierDto })
  create(@Body() dto: CreateSupplierDto, @CurrentAbility() a: AppAbility) {
    return this.m.createSupplier(dto, a);
  }
  @Patch(':id')
  @CheckAbility('update', 'Supplier')
  @ApiOkResponse({ type: SupplierDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateSupplierDto,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.m.updateSupplier(parseId(id), dto, a);
  }
}

@ApiTags('inventory')
@SkipAudit()
@Controller('inventory/locations')
export class LocationsController {
  constructor(private readonly m: MastersService) {}
  @Get()
  @CheckAbility('read', 'InventoryLocation')
  @ApiOkResponse({ type: InventoryLocationPageDto })
  list(@Query() q: ListLocationsDto, @CurrentAbility() a: AppAbility) {
    return this.m.listLocations(q, a);
  }
  @Get(':id')
  @CheckAbility('read', 'InventoryLocation')
  @ApiOkResponse({ type: InventoryLocationDto })
  get(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.m.getLocation(parseId(id), a);
  }
  @Post()
  @CheckAbility('create', 'InventoryLocation')
  @ApiCreatedResponse({ type: InventoryLocationDto })
  create(@Body() dto: CreateLocationDto, @CurrentAbility() a: AppAbility) {
    return this.m.createLocation(dto, a);
  }
  @Patch(':id')
  @CheckAbility('update', 'InventoryLocation')
  @ApiOkResponse({ type: InventoryLocationDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateLocationDto,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.m.updateLocation(parseId(id), dto, a);
  }
}

@ApiTags('inventory')
@SkipAudit()
@Controller('raw-materials')
export class RawMaterialsController {
  constructor(private readonly m: MastersService) {}
  @Get()
  @CheckAbility('read', 'RawMaterial')
  @ApiOkResponse({ type: RawMaterialPageDto })
  list(@Query() q: ListRawMaterialsDto, @CurrentAbility() a: AppAbility) {
    return this.m.listRawMaterials(q, a);
  }
  @Get(':id')
  @CheckAbility('read', 'RawMaterial')
  @ApiOkResponse({ type: RawMaterialDto })
  get(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.m.getRawMaterial(parseId(id), a);
  }
  @Post()
  @CheckAbility('create', 'RawMaterial')
  @ApiCreatedResponse({ type: RawMaterialDto })
  create(@Body() dto: CreateRawMaterialDto, @CurrentAbility() a: AppAbility) {
    return this.m.createRawMaterial(dto, a);
  }
  @Patch(':id')
  @CheckAbility('update', 'RawMaterial')
  @ApiOkResponse({ type: RawMaterialDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateRawMaterialDto,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.m.updateRawMaterial(parseId(id), dto, a);
  }
}

@ApiTags('inventory')
@SkipAudit()
@Controller('packaging-items')
export class PackagingItemsController {
  constructor(private readonly m: MastersService) {}
  @Get()
  @CheckAbility('read', 'PackagingItem')
  @ApiOkResponse({ type: PackagingItemPageDto })
  list(@Query() q: ListPackagingDto, @CurrentAbility() a: AppAbility) {
    return this.m.listPackaging(q, a);
  }
  @Get(':id')
  @CheckAbility('read', 'PackagingItem')
  @ApiOkResponse({ type: PackagingItemDto })
  get(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.m.getPackaging(parseId(id), a);
  }
  @Delete(':id')
  @HttpCode(204)
  @CheckAbility('update', 'PackagingItem')
  remove(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.m.removePackaging(parseId(id), a);
  }
  @Get(':id/image')
  @CheckAbility('read', 'PackagingItem')
  @ApiOkResponse({ type: PackagingImageUrlDto })
  image(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.m.packagingImageUrl(parseId(id), a);
  }
  @Post()
  @CheckAbility('create', 'PackagingItem')
  @ApiCreatedResponse({ type: PackagingItemDto })
  create(@Body() dto: CreatePackagingDto, @CurrentAbility() a: AppAbility) {
    return this.m.createPackaging(dto, a);
  }
  @Patch(':id')
  @CheckAbility('update', 'PackagingItem')
  @ApiOkResponse({ type: PackagingItemDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdatePackagingDto,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.m.updatePackaging(parseId(id), dto, a);
  }
}

/** Lot stok. Status mutu hanya lewat transisi; saldo hanya lewat `POST /inventory/transactions` (BR-17). */
@ApiTags('inventory')
@SkipAudit()
@Controller('inventory/lots')
export class LotsController extends StateMachineController<LotQuality, LotCtx> {
  constructor(
    private readonly stock: StockService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'inventory_batches',
    subject: 'InventoryBatch',
    machine: lotMachine,
    load: (id: bigint, tx: DbTx) => this.stock.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: LotQuality,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.stock.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'InventoryBatch')
  @ApiOkResponse({ type: InventoryLotPageDto })
  list(@Query() q: ListLotsDto, @CurrentAbility() a: AppAbility) {
    return this.stock.listLots(q, a);
  }

  @Get(':id')
  @CheckAbility('read', 'InventoryBatch')
  @ApiOkResponse({ type: InventoryLotDto })
  get(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.stock.getLot(parseId(id), a);
  }

  /** Penerimaan barang: lot baru berstatus karantina. */
  @Post()
  @CheckAbility('create', 'InventoryBatch')
  @ApiCreatedResponse({ type: InventoryLotDto })
  receive(
    @Body() dto: ReceiveStockDto,
    @CurrentUser() u: AuthUser,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.stock.receive(dto, u, a);
  }
}

@ApiTags('inventory')
@SkipAudit()
@Controller('inventory/transactions')
export class TransactionsController {
  constructor(private readonly stock: StockService) {}

  @Get()
  @CheckAbility('read', 'InventoryTransaction')
  @ApiOkResponse({ type: InventoryTransactionPageDto })
  list(@Query() q: ListTransactionsDto, @CurrentAbility() a: AppAbility) {
    return this.stock.listTransactions(q, a);
  }

  /** Satu-satunya jalur mengubah stok. Mengembalikan lot dengan saldo terbaru. */
  @Post()
  @CheckAbility('create', 'InventoryTransaction')
  @ApiCreatedResponse({ type: InventoryLotDto })
  create(
    @Body() dto: CreateTransactionDto,
    @CurrentUser() u: AuthUser,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.stock.createTransaction(dto, u, a);
  }
}

@ApiTags('inventory')
@SkipAudit()
@Controller('inventory/allocations')
export class AllocationsController {
  constructor(private readonly stock: StockService) {}

  @Get()
  @CheckAbility('read', 'StockAllocation')
  @ApiOkResponse({ type: StockAllocationPageDto })
  list(@Query() q: ListAllocationsDto, @CurrentAbility() a: AppAbility) {
    return this.stock.listAllocations(q, a);
  }

  @Get(':id')
  @CheckAbility('read', 'StockAllocation')
  @ApiOkResponse({ type: StockAllocationDto })
  get(@Param('id') id: string, @CurrentAbility() a: AppAbility) {
    return this.stock.getAllocation(parseId(id), a);
  }

  @Post()
  @CheckAbility('create', 'StockAllocation')
  @ApiCreatedResponse({ type: StockAllocationDto })
  create(
    @Body() dto: CreateAllocationDto,
    @CurrentUser() u: AuthUser,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.stock.allocate(dto, u, a);
  }

  @Post(':id/release')
  @HttpCode(200)
  @CheckAbility('update', 'StockAllocation')
  @ApiOkResponse({ type: StockAllocationDto })
  release(
    @Param('id') id: string,
    @CurrentUser() u: AuthUser,
    @CurrentAbility() a: AppAbility,
  ) {
    return this.stock.release(parseId(id), u, a);
  }
}
