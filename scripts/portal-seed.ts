/** Puts the resident portal's made-up households into the TEST database, for tests/e2e/tenant-portal.spec.ts. */
import { loadEnv, requireEnv } from './lib/env';

async function main() {
  loadEnv();
  process.env.DATABASE_URL = requireEnv('TEST_DATABASE_URL');
  if (!/^\/sai_test[a-z0-9_]*$/.test(new URL(process.env.DATABASE_URL).pathname)) throw new Error('TEST_DATABASE_URL must point at a sai_test database.');
  process.env.FILE_STORAGE_DIR = './storage/e2e';
  const { closeDb } = await import('../src/core/db/client');
  const { systemContext } = await import('../src/core/tenancy/system');
  const { demoIsSeeded, seedPortalDemo } = await import('../src/modules/sare/portal/demo');
  const ctx = await systemContext('sare', 'sandbox');
  if (!(await demoIsSeeded(ctx))) await seedPortalDemo(ctx);
  await closeDb();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
