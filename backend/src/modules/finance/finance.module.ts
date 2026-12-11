import { Module } from '@nestjs/common';
import {
  InvoiceRequestsController,
  InvoicesController,
  PaymentsController,
} from './finance.controller';
import { InvoiceRequestsService } from './invoice-requests.service';
import { InvoicesService } from './invoices.service';
import { PaymentsService } from './payments.service';

@Module({
  controllers: [
    InvoiceRequestsController,
    InvoicesController,
    PaymentsController,
  ],
  providers: [InvoiceRequestsService, InvoicesService, PaymentsService],
  exports: [InvoiceRequestsService, InvoicesService, PaymentsService],
})
export class FinanceModule {}
