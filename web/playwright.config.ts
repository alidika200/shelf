import { existsSync } from 'node:fs';
import { env, loadEnvFile } from 'node:process';
import { defineConfig } from '@playwright/test';

// Exercise an already running, seeded library. Keep writes on a local instance.
const baseURL = new URL(env.E2E_BASE_URL ?? 'http://localhost:5173');
if (!['localhost', '127.0.0.1', '[::1]'].includes(baseURL.hostname)) {
  throw new Error('Use a local Shelf instance for the Playwright tests.');
}
const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) loadEnvFile(envFile);

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  use: { baseURL: baseURL.origin, channel: env.PLAYWRIGHT_CHANNEL },
});
