import './config/timezone';
import './common/serialization/bigint';
import './common/errors/zod-locale';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { Env } from './config/env';
import { buildOpenApiDocument } from './openapi';

export const API_PREFIX = 'api/v1';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  app.useLogger(app.get(Logger));
  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();

  // OpenAPI UI di /api/docs dan JSON di /api/docs-json, hanya non-production (BE spec §14)
  if (config.get('NODE_ENV', { infer: true }) !== 'production') {
    SwaggerModule.setup('api/docs', app, buildOpenApiDocument(app), {
      jsonDocumentUrl: 'api/docs-json',
    });
  }

  await app.listen(config.get('PORT', { infer: true }));
}
void bootstrap();
