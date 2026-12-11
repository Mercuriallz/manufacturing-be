import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import {
  AllocationsController,
  LocationsController,
  LotsController,
  PackagingItemsController,
  RawMaterialsController,
  SuppliersController,
  TransactionsController,
} from './inventory.controller';
import { MastersService } from './masters.service';
import {
  MaterialCheckController,
  ProductBomController,
  PurchaseRequestsController,
  StockAlertsController,
  StockOpnamesController,
} from './planning.controller';
import { PlanningService } from './planning.service';
import { PurchaseRequestsService } from './purchase-requests.service';
import { StockOpnamesService } from './stock-opnames.service';
import { StockService } from './stock.service';

@Module({
  imports: [ApprovalsModule],
  controllers: [
    SuppliersController,
    LocationsController,
    RawMaterialsController,
    PackagingItemsController,
    LotsController,
    TransactionsController,
    AllocationsController,
    ProductBomController,
    MaterialCheckController,
    StockAlertsController,
    PurchaseRequestsController,
    StockOpnamesController,
  ],
  providers: [
    MastersService,
    StockService,
    PlanningService,
    PurchaseRequestsService,
    StockOpnamesService,
  ],
  exports: [MastersService, StockService, PlanningService],
})
export class InventoryModule {}
