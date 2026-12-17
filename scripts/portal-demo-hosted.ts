/**
 * Puts the resident portal's made-up households into the hosted portal demo, after
 * scripts/demo-prepare.ts (scripts/aws/start-portal-demo.sh). The database is inside the demo's own
 * container, so it must be on this machine: anything else is refused.
 */
import { isLocalDatabaseUrl } from '../src/core/demo/pilot';

async function main() {
  if (process.env.DEMO_MODE !== 'true' || process.env.PILOT_MODE === 'true') throw new Error('Only for the demo (DEMO_MODE=true).');
  if (!isLocalDatabaseUrl(process.env.DATABASE_OWNER_URL)) throw new Error('The portal demo uses only the database in its own container.');
  const { closeDb } = await import('../src/core/db/client');
  const { systemContext } = await import('../src/core/tenancy/system');
  const { demoIsSeeded, seedPortalDemo } = await import('../src/modules/sare/portal/demo');
  const ctx = await systemContext('sare', 'sandbox');
  if (!(await demoIsSeeded(ctx))) await seedPortalDemo(ctx);
  await closeDb();
  console.log('  Portal residents ready.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
