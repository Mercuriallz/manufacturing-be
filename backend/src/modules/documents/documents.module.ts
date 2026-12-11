import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../../config/env';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { SignaturesController } from './signatures.controller';
import { SignaturesService } from './signatures.service';
import { FilesController } from './files.controller';
import {
  LocalObjectStorage,
  ObjectStorage,
  S3ObjectStorage,
} from './object-storage';

@Module({
  controllers: [DocumentsController, FilesController, SignaturesController],
  providers: [
    DocumentsService,
    SignaturesService,
    LocalObjectStorage,
    // S3/MinIO bila `S3_BUCKET` diisi; selain itu disk lokal (`STORAGE_LOCAL_DIR`)
    {
      provide: ObjectStorage,
      inject: [ConfigService, LocalObjectStorage],
      useFactory: (
        config: ConfigService<Env, true>,
        local: LocalObjectStorage,
      ) =>
        config.get('S3_BUCKET', { infer: true })
          ? new S3ObjectStorage(config)
          : local,
    },
  ],
  exports: [DocumentsService, LocalObjectStorage],
})
export class DocumentsModule {}
