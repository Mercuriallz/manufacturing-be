import { Module } from '@nestjs/common';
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
import { StockService } from './stock.service';

@Module({
  controllers: [
    SuppliersController,
    LocationsController,
    RawMaterialsController,
    PackagingItemsController,
    LotsController,
    TransactionsController,
    AllocationsController,
  ],
  providers: [MastersService, StockService],
  exports: [MastersService, StockService],
})
export class InventoryModule {}
