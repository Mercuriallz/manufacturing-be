import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { DocumentsModule } from '../documents/documents.module';
import {
  AllocationsController,
  LocationsController,
  LotsController,
  PackagingItemsController,
  RawMaterialsController,
  SuppliersController,
  TransactionsController,
} from './inventory.controller';
import { InventoryAlertsService } from './inventory-alerts.service';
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
  imports: [ApprovalsModule, DocumentsModule],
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
    InventoryAlertsService,
  ],
  exports: [
    MastersService,
    StockService,
    PlanningService,
    InventoryAlertsService,
  ],
})
export class InventoryModule {}
