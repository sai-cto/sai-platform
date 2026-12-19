/**
 * Fills BRSS's Test mode with made-up data, so the customer website has a price list to sell from:
 *   npx tsx scripts/brss-site-test-data.ts        (on AWS: scripts/aws/brss-site.sh test-data)
 *
 * Only adds, and only once: with a price list already there it does nothing. Never touches live
 * data (the scope is the sandbox, and row-level security holds it there). To start over, use
 * "Reset test mode" in the console instead.
 */
import { loadEnv } from './lib/env';

async function main() {
  loadEnv();
  const { systemContext } = await import('../src/core/tenancy/system');
  const { withScope } = await import('../src/core/db/scope');
  const { closeDb } = await import('../src/core/db/client');
  const { P } = await import('../src/modules/brss/permissions');
  const { brssOrders, brssProducts } = await import('../src/modules/brss/schema');
  const { seedDemoData } = await import('../src/modules/brss/seed');
  const ctx = await systemContext('brss', 'sandbox');
  const result = await withScope(ctx, P.ordersWrite, async (s) => {
    const products = await s.db.$count(brssProducts, s.where(brssProducts, 'include'));
    const orders = await s.db.$count(brssOrders, s.where(brssOrders, 'include'));
    if (products > 0 || orders > 0) return `Test mode already has data (${products} products, ${orders} orders): nothing changed.`;
    await seedDemoData(s);
    return `Added made-up data to Test mode: ${await s.db.$count(brssProducts, s.where(brssProducts))} products, ${await s.db.$count(brssOrders, s.where(brssOrders))} orders.`;
  });
  console.log(result);
  await closeDb();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
