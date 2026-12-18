/**
 * Cornell Bigger Beds and Big Red Mailroom: loads Shopify's CSV exports into Live, and made-up data
 * into Test mode. On this computer, or (run by scripts/aws/import-shops.sh, `--target pilot
 * --confirm-host <host>`) on the website's database.
 *
 *   npm run shops:import -- --dir <folder>    the folder holds <business>-customers*.csv and
 *                                             <business>-orders*.csv (cbb-…, brm-…)
 *   … --check                                 writes nothing: only compares the files with Live
 *   … --test-data                             also refills both Test modes with made-up data
 *
 * It uses the same import as Settings › Shopify data, so running it again adds nothing twice and never
 * undoes what people did in the app. It prints counts and sums, never names.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { SourceCustomer, SourceOrder } from '../../src/modules/_shared/shop/types';
import { loadEnv, requireEnv } from '../lib/env';
import { connectTarget } from '../sare-import/lib';

const arg = (name: string): string | undefined => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const has = (name: string): boolean => process.argv.includes(name);
const dollars = (cents: number): string => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

async function main(): Promise<void> {
  loadEnv();
  await connectTarget(requireEnv);
  const dir = arg('--dir');
  if (!dir || !fs.existsSync(dir)) throw new Error('Say where the files are: --dir <folder>.');
  const read = (start: string): string[] =>
    fs.readdirSync(dir).filter((f) => f.startsWith(start) && f.endsWith('.csv')).sort().map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));

  const { systemContext } = await import('../../src/core/tenancy/system');
  const { withScope } = await import('../../src/core/db/scope');
  const { closeDb } = await import('../../src/core/db/client');
  const { resetSandbox } = await import('../../src/core/sandbox/sandbox');
  const { importFile, importMessage, totalsHere } = await import('../../src/modules/_shared/shop/sync');
  const { parseCustomersCsv, parseOrdersCsv } = await import('../../src/modules/_shared/shop/csv');
  const shops = [(await import('../../src/modules/cbb/services/shopify')).shop, (await import('../../src/modules/brm/services/shopify')).shop];

  let same = true;
  for (const shop of shops) {
    const base = await systemContext(shop.slug, 'live');
    const ctx = { ...base, actor: { ...base.actor, name: 'Shopify history' } };
    console.log(`\n${ctx.business.name}`);
    const files = { customers: read(`${shop.slug}-customers`), orders: read(`${shop.slug}-orders`) };
    if (!files.customers.length || !files.orders.length) throw new Error(`No ${shop.slug}-customers*.csv and ${shop.slug}-orders*.csv in that folder.`);
    if (!has('--check')) {
      // Customers first: an order then finds its buyer.
      for (const text of files.customers) console.log(`  customers: ${importMessage(await importFile(ctx, shop, 'customers_file', text))}`);
      for (const text of files.orders) console.log(`  orders:    ${importMessage(await importFile(ctx, shop, 'orders_file', text))}`);
    }
    const orders: SourceOrder[] = files.orders.flatMap((text) => parseOrdersCsv(text).rows);
    const people: SourceCustomer[] = files.customers.flatMap((text) => parseCustomersCsv(text).rows);
    const here = await withScope(ctx, shop.permission, (s) => totalsHere(s, shop));
    const sum = (key: 'totalCents' | 'refundedCents') => orders.reduce((n, o) => n + o[key], 0);
    const rows: [label: string, theirs: number, ours: number, show: (n: number) => string][] = [
      ['orders', new Set(orders.map((o) => o.orderNumber)).size, here.orders, String],
      ['customers', new Set(people.map((p) => p.shopifyId)).size, here.customers, String],
      ['order total', sum('totalCents'), here.totalCents, dollars],
      ['refunded', sum('refundedCents'), here.refundedCents, dollars],
    ];
    for (const [label, theirs, ours, show] of rows) {
      same &&= theirs === ours;
      console.log(`  ${theirs === ours ? 'same     ' : 'DIFFERENT'} ${label}: Shopify ${show(theirs)}, console ${show(ours)}`);
    }
    if (has('--test-data')) {
      await resetSandbox(base);
      console.log('  Test mode filled with made-up data.');
    }
  }
  await closeDb();
  if (!same) throw new Error('The totals are not the same.');
  console.log('\nEverything matches.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
