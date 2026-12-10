import './config/timezone';
import './common/serialization/bigint';
import './common/errors/zod-locale';
import { NestFactory } from '@nestjs/core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { AppModule } from './app.module';
import { buildOpenApiDocument } from './openapi';

/** Tulis openapi/openapi.json tanpa menjalankan server (butuh env valid, tapi tidak koneksi DB). */
async function main() {
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  await app.init();
  const out = resolve(process.cwd(), process.argv[2] ?? 'openapi/openapi.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(buildOpenApiDocument(app), null, 2) + '\n');
  await app.close();
  console.log(`OpenAPI ditulis ke ${out}`);
}
void main();
