import { Module } from '@nestjs/common';
import { CommonModule } from './common/common.module';
import { AppConfigModule } from './config/app-config.module';
import { HealthModule } from './health/health.module';
import { ActivityLogsModule } from './modules/activity-logs/activity-logs.module';
import { AgreementsModule } from './modules/agreements/agreements.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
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
    AgreementsModule,
    UsersModule,
    DashboardModule,
    HolidaysModule,
    ActivityLogsModule,
  ],
})
export class AppModule {}
