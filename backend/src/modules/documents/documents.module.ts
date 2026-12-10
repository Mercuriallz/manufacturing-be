import { Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { ObjectStorage, S3ObjectStorage } from './object-storage';

@Module({
  controllers: [DocumentsController],
  providers: [
    DocumentsService,
    { provide: ObjectStorage, useClass: S3ObjectStorage },
  ],
  exports: [DocumentsService],
})
export class DocumentsModule {}
