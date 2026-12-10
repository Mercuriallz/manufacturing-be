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
  );
  return cleanupOpenApiDoc(document);
}
