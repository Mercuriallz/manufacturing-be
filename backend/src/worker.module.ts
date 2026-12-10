import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/app-config.module';

/** Modul worker: processor BullMQ dan scheduler ditambahkan bertahap (BE spec §15). */
@Module({ imports: [AppConfigModule] })
export class WorkerModule {}
