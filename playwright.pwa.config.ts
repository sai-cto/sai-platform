import { defineConfig, devices } from '@playwright/test';
import { loadEnv, requireEnv } from './scripts/lib/env';
import { DEMO_TEST_ENV } from './tests/e2e-demo/demo-env';

loadEnv();
const PORT = 3300;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;

/**
 * The installable app (docs/pwa.md) on a PRODUCTION build (`next build && next start`): the
 * service worker only runs there. Demo mode supplies password sign-in for a manager account,
 * against the TEST database.   npm run test:e2e:pwa   (also run by npm run test:e2e)
 */
export default defineConfig({
  testDir: './tests/e2e-pwa',
  globalSetup: './tests/e2e-demo/global-setup.ts',
  globalTeardown: './tests/e2e-demo/global-teardown.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 120_000,
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off', launchOptions: { executablePath } },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: `npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 600_000,
    env: {
      ...DEMO_TEST_ENV,
      DATABASE_URL: requireEnv('TEST_DATABASE_URL'),
      PAYMENT_PROVIDER: 'mock',
      HHMC_MAIL_PROVIDER: 'fake',
      HHMC_TEST_EMAIL_TO: 'test.inbox@example.com',
      FILE_STORAGE_DIR: './storage/e2e-pwa',
      APP_URL: `http://localhost:${PORT}`,
      LINK_SIGNING_SECRET: process.env.LINK_SIGNING_SECRET ?? '',
      CRON_SECRET: 'pwa-test-cron-secret',
      NEXT_TELEMETRY_DISABLED: '1',
      NODE_OPTIONS: '--max-old-space-size=6144',
    },
  },
});
