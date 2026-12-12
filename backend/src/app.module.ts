import { Module } from '@nestjs/common';
import { CommonModule } from './common/common.module';
import { AppConfigModule } from './config/app-config.module';
import { HealthModule } from './health/health.module';
import { ActivityLogsModule } from './modules/activity-logs/activity-logs.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { AgreementsModule } from './modules/agreements/agreements.module';
import { PurchaseOrdersModule } from './modules/purchase-orders/purchase-orders.module';
import { BpomModule } from './modules/bpom/bpom.module';
import { DepositsModule } from './modules/deposits/deposits.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { ProductionModule } from './modules/production/production.module';
import { CommunicationsModule } from './modules/communications/communications.module';
import { ComplaintsModule } from './modules/complaints/complaints.module';
import { LegalNoticesModule } from './modules/legal-notices/legal-notices.module';
import { DeliveryModule } from './modules/delivery/delivery.module';
import { ReconciliationsModule } from './modules/reconciliations/reconciliations.module';
import { FinanceModule } from './modules/finance/finance.module';
import { DeadlinesModule } from './modules/deadlines/deadlines.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { ReportsModule } from './modules/reports/reports.module';
import { HolidaysModule } from './modules/holidays/holidays.module';
import { UsersModule } from './modules/users/users.module';
import { ClientsModule } from './modules/clients/clients.module';
import { ProductsModule } from './modules/products/products.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { DocumentsModule } from './modules/documents/documents.module';

@Module({
  imports: [
    AppConfigModule,
    CommonModule,
    HealthModule,
    DocumentsModule,
    ClientsModule,
    ProductsModule,
    ProjectsModule,
    TasksModule,
    ApprovalsModule,
    DeadlinesModule,
    BpomModule,
    PurchaseOrdersModule,
    FinanceModule,
    DepositsModule,
    CommunicationsModule,
    ComplaintsModule,
    LegalNoticesModule,
    DeliveryModule,
    ReconciliationsModule,
    ProductionModule,
    InventoryModule,
    AgreementsModule,
    UsersModule,
    DashboardModule,
    ReportsModule,
    HolidaysModule,
    ActivityLogsModule,
  ],
})
export class AppModule {}
