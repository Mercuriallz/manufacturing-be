import { Global, Module } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [PrismaService, SettingsService],
  exports: [PrismaService, SettingsService],
})
export class PrismaModule {}
