import { defineConfig, devices } from '@playwright/test';
import { loadEnv, requireEnv } from './scripts/lib/env';

loadEnv();
/** Another checkout on this machine may be running its own tests: E2E_PORT=3110 npm run test:e2e. */
const PORT = Number(process.env.E2E_PORT ?? 3100);
// Optional: use an already-installed Chromium instead of the one `npx playwright install` downloads.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;

/**
 * End-to-end tests run the real app (next dev) against the TEST database, which is wiped
 * and re-seeded first (tests/e2e/global-setup.ts). The dev database is never touched.
 */
export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 60_000,
  // The dev server builds a page the first time a test opens it. On GitHub's machines that alone can
  // pass the default 5 seconds, which stopped deploys of working code.
  expect: { timeout: 20_000 },
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off', launchOptions: { executablePath } },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      DATABASE_URL: requireEnv('TEST_DATABASE_URL'),
      AUTH_DEV_LOGIN: 'true',
      PAYMENT_PROVIDER: 'mock',
      // HHMC customer emails go to an in-memory fake channel: nothing is ever emailed.
      HHMC_MAIL_PROVIDER: 'fake',
      HHMC_TEST_EMAIL_TO: 'test.inbox@example.com',
      FILE_STORAGE_DIR: './storage/e2e',
      APP_URL: `http://localhost:${PORT}`,
      // The resident portal on test data, with pretend payments (tenant-portal.spec.ts).
      RESIDENT_PORTAL_ENVIRONMENT: 'sandbox',
      RENT_PAYMENTS_PROVIDER: 'simulator',
      // BRSS card payments on test data with the simulator: never Stripe, even if a test key is set.
      BRSS_CARD_PROCESSOR: 'simulator',
      BRSS_STRIPE_SECRET_KEY: '',
      // BRSS customer emails: an in-memory fake channel, to the test inbox only (never a customer).
      BRSS_MAIL_PROVIDER: 'fake',
      BRSS_MAIL_TEST_TO: 'brss.test.inbox@example.com',
      BRSS_MAIL_FROM: 'brss@example.com',
      BRSS_MAIL_CUSTOMERS: '',
      // The two shops, each at an address of its own (shop-sites.spec.ts).
      SHOP_SITES: `cbb=http://beds.localhost:${PORT},brm=http://mail.localhost:${PORT}`,
      // The BRSS customer website, on test data, at its own address (brss-site.spec.ts).
      CUSTOMER_SITE_URL: `http://brss.localhost:${PORT}`,
      BRSS_SITE_ENVIRONMENT: 'sandbox',
      NEXT_TELEMETRY_DISABLED: '1',
      // The dev server compiles every page the tests open; with HHMC's pages it reached Next's
      // default memory threshold and restarted mid-run (logins then failed). More heap, no restart.
      NODE_OPTIONS: '--max-old-space-size=6144',
    },
  },
});
