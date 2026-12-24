import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { config as loadEnv } from 'dotenv';

// Browser tests sign in with the seeded accounts from .env.local and drive the
// real UI. They mutate the dev database, so run `npm run db:seed` first.
loadEnv({ path: path.resolve(__dirname, '.env.local'), override: false, quiet: true });

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL,
    // Uses the Chrome that is already installed; no Playwright browser download needed.
    channel: 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'npm run dev',
        url: baseURL,
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
