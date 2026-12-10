import { Module } from '@nestjs/common';
import { CommonModule } from './common/common.module';
import { AppConfigModule } from './config/app-config.module';
import { HealthModule } from './health/health.module';
import { DocumentsModule } from './modules/documents/documents.module';

@Module({
  imports: [AppConfigModule, CommonModule, HealthModule, DocumentsModule],
})
export class AppModule {}
