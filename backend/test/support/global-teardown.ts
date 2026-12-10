import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';

export default async function globalTeardown() {
  await (
    (globalThis as Record<string, unknown>).__PG_CONTAINER__ as
      StartedPostgreSqlContainer | undefined
  )?.stop();
}
