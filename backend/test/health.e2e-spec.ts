import '../src/config/timezone';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';

describe('Health (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(() => app.close());

  it('GET /api/v1/health → 200', async () => {
    const res = await request(app.getHttpServer() as Server)
      .get('/api/v1/health')
      .expect(200);
    expect((res.body as { status: string }).status).toBe('ok');
  });

  it('endpoint tanpa prefix /api/v1 → 404', async () => {
    await request(app.getHttpServer() as Server)
      .get('/health')
      .expect(404);
  });

  it('TZ proses adalah Asia/Jakarta', () => {
    expect(process.env.TZ).toBe('Asia/Jakarta');
    expect(new Date('2026-01-01T00:00:00Z').getHours()).toBe(7);
  });
});
