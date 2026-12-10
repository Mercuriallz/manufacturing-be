import { execSync } from 'node:child_process';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';

/** Postgres sekali pakai: migrasi (init + constraints) dan seed dijalankan sungguhan. */
export default async function globalSetup() {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    'postgres:16',
  ).start();
  const url = container.getConnectionUri();
  process.env.DATABASE_URL = url;
  const env = { ...process.env, DATABASE_URL: url };
  execSync('npx prisma migrate deploy', { env, stdio: 'pipe' });
  execSync('npx prisma db seed', { env, stdio: 'pipe' });
  (globalThis as Record<string, unknown>).__PG_CONTAINER__ = container;
}
