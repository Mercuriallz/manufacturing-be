import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { cleanupOpenApiDoc } from 'nestjs-zod';

/** Dokumen OpenAPI: dipakai /api/docs-json dan `npm run openapi:export` (kontrak dengan frontend, BE spec §3.1). */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Manufacturing Monitoring API')
      .setVersion('1.0')
      .addCookieAuth('sid', { type: 'apiKey', in: 'cookie', name: 'sid' })
      .addApiKey({ type: 'apiKey', in: 'header', name: 'x-csrf-token' }, 'csrf')
      .build(),
    {
      // nama operasi yang ramah dibaca di klien hasil generate: ClientsController.list → clientsList
      operationIdFactory: (controllerKey: string, methodKey: string) =>
        `${controllerKey.replace(/Controller$/, '')}${methodKey[0].toUpperCase()}${methodKey.slice(1)}`,
    },
  );
  return cleanupOpenApiDoc(document);
}
