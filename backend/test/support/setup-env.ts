import '../../src/config/timezone';
import '../../src/common/serialization/bigint';
import '../../src/common/errors/zod-locale';

// DATABASE_URL diisi globalSetup (Testcontainers) dan diwariskan ke worker Jest.
process.env.LOG_LEVEL = 'silent';
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET ??= 'test-secret-test-secret-test-secret';
