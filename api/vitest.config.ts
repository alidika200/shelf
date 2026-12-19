import { defineConfig } from 'vitest/config';

/**
 * Integration tests run against a real PostgreSQL database, separate from the
 * development one, because the behaviour under test (full-text search, unique
 * indexes, cascades, transactions) lives in the database, not in mocks.
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://library:library@localhost:5432/library_test';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    // Test files share one database and reset it between tests, so they must
    // not run at the same time.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      WEB_ORIGIN: 'http://localhost:5173',
      BCRYPT_COST: '4', // minimum cost: keeps password hashing out of the test runtime
      AUTH_RATE_LIMIT_MAX: '1000',
      SEED_ADMIN_PASSWORD: 'test-admin-password',
      SEED_DEMO_PASSWORD: 'test-demo-password',
      SEED_VOLUNTEER_PASSWORD: 'test-volunteer-password',
    },
  },
});
