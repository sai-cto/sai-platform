/**
 * SA Real Estate: check the app's numbers against AppFolio's own totals.
 *
 *   npm run sare:verify
 *
 * "Expected" comes straight from the total rows and status columns of the AppFolio exports in
 * data/appfolio-raw/. "Actual" comes from the same service functions the screens use, reading the
 * local database (or the website's, with --target pilot --confirm-host <host>). Prints one line per check (numbers only, never names) and exits 1 on a mismatch.
 */
import { loadEnv, requireEnv } from '../lib/env';
import { cents, connectTarget, exportDir, readExport, type Csv } from './lib';

type Check = { what: string; expected: string; actual: string };

const money = (c: number) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lastWhere = (rows: Csv[], test: (r: Csv) => boolean) => [...rows].reverse().find(test);

async function main() {
  loadEnv();
  await connectTarget(requireEnv);
  const dir = exportDir();
  const { systemContext } = await import('../../src/core/tenancy/system');
  const { withScope } = await import('../../src/core/db/scope');
  const { closeDb } = await import('../../src/core/db/client');
  const { P } = await import('../../src/modules/sare/permissions');
  const { dashboardSummary } = await import('../../src/modules/sare/services/dashboard');
  const schema = await import('../../src/modules/sare/schema');
  const { sql } = await import('drizzle-orm');

  // ---- expected: AppFolio's own totals ---------------------------------------------------------
  const rentRoll = readExport(dir, 'rent_roll');
  const rrTotal = lastWhere(rentRoll, (r) => /^Total \d+ Units/.test(r['Unit'] ?? ''))!;
  const rrResidential = rentRoll.find((r) => /^\d+ Units$/.test(r['Unit'] ?? '') && cents(r['Rent']) === cents(rrTotal['Rent']));
  const rrUnits = rentRoll.filter((r) => r['Unit'] && !r['Unit'].startsWith('->') && !/Units?$/.test(r['Unit']) && r['Status']);
  const count = (statuses: string[]) => rrUnits.filter((r) => statuses.includes(r['Status'])).length;
  const delinquency = readExport(dir, 'delinquency');
  const dqTotal = lastWhere(delinquency, (r) => r['Unit'] === 'Total')!;
  // Subtotal rows have no unit; the first is 409 College Ave (commercial), the second the apartments.
  const dqSubtotals = delinquency.filter((r) => !r['Unit'] && r['Amount Receivable']);
  const workOrders = readExport(dir, 'work_orders').filter((r) => r['Work Order Number']);
  const deposits = lastWhere(readExport(dir, 'security_deposits'), (r) => r['Unit'] === 'Total');

  // ---- actual: what the screens show -----------------------------------------------------------
  const ctx = await systemContext('sare', 'live');
  const actual = await withScope(ctx, P.propertiesRead, async (s) => {
    const summary = await dashboardSummary(s, { withMoney: true, withLeasing: true });
    const [orders] = await s.db.select({ n: sql<number>`count(*)::int` }).from(schema.sareWorkOrders).where(s.where(schema.sareWorkOrders));
    const depositCents = summary.portfolio.units.reduce((sum, u) => sum + (u.active?.depositCents ?? 0), 0);
    return { summary, orders: orders.n, depositCents };
  });
  await closeDb();
  const { summary } = actual;

  const { totals, stillCurrentInAppFolio } = summary.delinquency!;
  // AppFolio's Delinquency report lists tenants it calls Current or Notice. That includes people on
  // old leases that were never closed out there, which this app files under former residents.
  const apartmentsAsAppFolio = totals.residents.owedCents + stillCurrentInAppFolio.owedCents;
  const accountsAsAppFolio = totals.residents.count + stillCurrentInAppFolio.count + totals.commercial.count;
  const noticeRented = summary.nextYear.signed.filter((u) => u.active?.status === 'notice').length;
  const checks: Check[] = [
    { what: 'Units', expected: String(/\d+/.exec(rrTotal['Unit'])![0]), actual: String(summary.all.units) },
    { what: 'Occupied units (Current + Notice)', expected: String(count(['Current', 'Notice-Rented', 'Notice-Unrented'])), actual: String(summary.all.occupied) },
    { what: 'Vacant units', expected: String(count(['Vacant-Unrented', 'Vacant-Rented'])), actual: String(summary.all.vacant) },
    { what: 'Monthly rent roll, all units ($)', expected: money(cents(rrTotal['Rent'])!), actual: money(summary.all.rentCents) },
    { what: 'Market rent, all units ($)', expected: money(cents(rrTotal['Market Rent'])!), actual: money(summary.all.marketRentCents) },
    { what: 'Deposits on the rent roll ($)', expected: money(cents(rrTotal['Deposit'])!), actual: money(actual.depositCents) },
    { what: 'Apartments on notice, nobody signed (Notice-Unrented)', expected: String(count(['Notice-Unrented'])), actual: String(summary.nextYear.openOnNotice.length) },
    { what: 'Apartments on notice, re-rented (Notice-Rented)', expected: String(count(['Notice-Rented'])), actual: String(noticeRented) },
    { what: 'Amount receivable, commercial ($)', expected: money(cents(dqSubtotals[0]?.['Amount Receivable'])!), actual: money(totals.commercial.owedCents) },
    { what: 'Amount receivable, apartments as AppFolio counts ($)', expected: money(cents(dqSubtotals[1]?.['Amount Receivable'])!), actual: money(apartmentsAsAppFolio) },
    { what: 'Amount receivable, AppFolio report total ($)', expected: money(cents(dqTotal['Amount Receivable'])!), actual: money(apartmentsAsAppFolio + totals.commercial.owedCents) },
    { what: 'Delinquent accounts on the AppFolio report', expected: String(delinquency.filter((r) => r['Unit'] && r['Tenant Status']).length), actual: String(accountsAsAppFolio) },
    { what: 'Work orders, all time', expected: String(workOrders.length), actual: String(actual.orders) },
    { what: 'Open work orders (not completed or canceled)', expected: String(workOrders.filter((r) => !['Completed', 'Canceled', 'Completed No Need To Bill'].includes(r['Status'])).length), actual: String(summary.workOrders.open) },
  ];
  if (rrResidential) checks.push({ what: 'Apartment count on the rent roll', expected: String(/\d+/.exec(rrResidential['Unit'])![0]), actual: String(summary.residential.units) });
  if (deposits) console.log(`(for reference) AppFolio's Security Deposit Funds Detail total: ${money(cents(deposits['Amount'])!)}`);

  let failed = 0;
  for (const c of checks) {
    const pass = c.expected === c.actual;
    if (!pass) failed += 1;
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${c.what.padEnd(58)} expected ${c.expected.padStart(14)}  actual ${c.actual.padStart(14)}`);
  }
  console.log(failed ? `${failed} of ${checks.length} checks failed.` : `All ${checks.length} checks passed.`);
  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
