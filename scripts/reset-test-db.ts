/**
 * Wipes the TEST database (sai_test), re-runs every migration and seeds businesses, users
 * and fake demo data. Run automatically before the integration and end-to-end tests.
 * The dev database is never touched.
 */
import { loadEnv, requireEnv } from './lib/env';
import { dropEverything, migrateDatabase } from './lib/db';

export async function resetTestDatabase(): Promise<void> {
  loadEnv();
  const ownerUrl = requireEnv('TEST_DATABASE_OWNER_URL');
  // Only ever wipe a database whose name starts with sai_test.
  if (!/^\/sai_test[a-z0-9_]*$/.test(new URL(ownerUrl).pathname)) {
    throw new Error('TEST_DATABASE_OWNER_URL must point at a sai_test database.');
  }
  await dropEverything(ownerUrl);
  await migrateDatabase(ownerUrl);
  process.env.DATABASE_URL = requireEnv('TEST_DATABASE_URL');
  const { seedAll } = await import('../src/seed/run');
  const { closeDb } = await import('../src/core/db/client');
  await seedAll({ demoData: true });
  await setFakeApprovedTerms();
  await closeDb();
}

/**
 * The app refuses to issue a Live estimate on the placeholder Terms & Conditions it ships with.
 * The TEST database stands in fake "approved" wording (clearly not a real contract), so tests can
 * issue estimates; the placeholder guard itself is tested on its own.
 */
async function setFakeApprovedTerms(): Promise<void> {
  const postgres = (await import('postgres')).default;
  const sql = postgres(requireEnv('TEST_DATABASE_OWNER_URL'), { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(
      `update hhmc_templates set
         name = replace(name, ' (PLACEHOLDER – manager to replace)', ''),
         body = replace(body, 'PLACEHOLDER – manager to replace.', 'FAKE TEST WORDING (not a real contract).')
       where kind = 'terms'`,
    );
  } finally {
    await sql.end();
  }
}

if (require.main === module) {
  resetTestDatabase().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
