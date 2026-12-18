/**
 * Import Big Red Shipping & Storage's data from the Salesforce exports into the LOCAL
 * database's BRSS live data. Repeatable: every row carries its Salesforce id, so running it
 * again updates rows instead of adding them.
 *
 *   npx tsx scripts/brss-import/index.ts [--dir <folder of .ndjson exports>] [--dry-run] [--reset-settings]
 *
 *   --dir             default data/brss/sf-export (git-ignored), or BRSS_EXPORT_DIR
 *   --dry-run         read and link the files, print the counts, write nothing
 *   --reset-settings  put the BRSS settings back to the values Salesforce held (default: only
 *                     settings that are missing are added, so a manager's changes are kept)
 *
 * What it touches: rows of the BRSS business, live mode, in the brss_* tables, and that
 * business's own rows in the shared `customers` table (one per imported customer). Nothing
 * else: no other business, no test mode, no shared table. It never talks to Salesforce.
 * Refuses any database that is not on this machine, except the website's own with
 *   --target pilot --confirm-host <host>   (reads .env.pilot; run by scripts/aws/import-brss.sh)
 * Prints counts only, never customer details.
 *
 * Writes data/brss/import-failures.ndjson and data/brss/import-counts.json (git-ignored).
 * Then run  npx tsx scripts/brss-import/report.ts  for docs/brss/migration-report.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { and, eq, getTableColumns, getTableName, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { loadEnv, requireEnv } from '../lib/env';
import { arg, assertLocalDatabase, COUNTS_FILE, exportDir, FAILURES_FILE, stableId } from './lib';
import { mapExports, type Row, type TableKey } from './map';

const BUSINESS = 'brss';
const ENVIRONMENT = 'live' as const;
const BATCH = 500;

async function main() {
  loadEnv();
  const target = arg('--target');
  if (target && target !== 'pilot') throw new Error('Refusing: the only --target is "pilot" (the website\'s database).');
  if (target === 'pilot') {
    // The website's database: the shared guard checks the pilot mark, the host the person typed,
    // an encrypted connection, sai_app with row-level security, and that migrations are this code's.
    const { connectPilotDatabase } = await import('../lib/pilot-target');
    const { label } = await connectPilotDatabase(arg('--confirm-host'));
    console.log(`Target: the website's database (${label}). Take a database snapshot first (scripts/aws/import-brss.sh does).`);
  } else assertLocalDatabase(requireEnv('DATABASE_URL'));
  const dir = exportDir();
  if (!fs.existsSync(path.join(dir, 'Order.ndjson'))) throw new Error(`Refusing: no Salesforce exports in ${dir} (expected Order.ndjson and the others).`);
  const dryRun = process.argv.includes('--dry-run');

  const { systemContext } = await import('../../src/core/tenancy/system');
  const { withScope, txOf } = await import('../../src/core/db/scope');
  const { closeDb } = await import('../../src/core/db/client');
  const { logActivity } = await import('../../src/core/audit/log');
  const { customers } = await import('../../src/core/db/schema/tenant');
  const schema = await import('../../src/modules/brss/schema');
  const { P } = await import('../../src/modules/brss/permissions');
  const { EXTRA_FEES } = await import('../../src/modules/brss/catalog-defaults');
  const { DEFAULT_SETTINGS } = await import('../../src/modules/brss/settings');
  type Scope = import('../../src/core/db/scope').Scope;

  const base = await systemContext(BUSINESS, ENVIRONMENT);
  const ctx = { ...base, actor: { ...base.actor, name: 'Salesforce import' } };
  const businessId = ctx.business.id;
  const scoped = <T>(fn: (s: Scope) => Promise<T>) => withScope(ctx, P.settingsManage, fn);

  const mapped = mapExports(dir, businessId, ENVIRONMENT);
  console.log(`Read from ${path.relative(process.cwd(), dir) || dir}:`);
  for (const [object, n] of Object.entries(mapped.sourceCounts)) console.log(`  ${String(n).padStart(7)} ${object}`);
  if (!mapped.has.customerNames) console.log('The export has no customer names or contact details: customers are shown by a reference until the final sync.');

  /** The BRSS tables this script may write, in dependency order. The shared `customers` table is handled apart. */
  const tables: [TableKey, PgTable][] = [
    ['products', schema.brssProducts], ['termProducts', schema.brssStorageTermProducts], ['zipZones', schema.brssZipZones], ['zoneRates', schema.brssZoneRates],
    ['blockedDates', schema.brssBlockedDates], ['trucks', schema.brssTrucks], ['content', schema.brssContent], ['issues', schema.brssIssues],
    ['profiles', schema.brssCustomerProfiles], ['orders', schema.brssOrders], ['appointments', schema.brssAppointments], ['articles', schema.brssArticles],
    ['orderArticles', schema.brssOrderArticles], ['orderItems', schema.brssOrderItems], ['payments', schema.brssPayments],
  ];
  const brssOnly = (table: PgTable) => {
    const name = getTableName(table);
    if (!name.startsWith('brss_')) throw new Error(`Refusing: ${name} is not a BRSS table.`);
    return name;
  };

  /** Insert or update by (business, mode, Salesforce id). Columns the rows do not carry are left as they are. */
  const upsert = async (s: Scope, table: PgTable, rows: Row[], target: 'sfId' | 'id') => {
    if (rows.length === 0) return;
    const columns = getTableColumns(table) as Record<string, { name: string }>;
    // Rows of one table can carry different optional fields: group by shape so each statement is uniform.
    const groups = new Map<string, Row[]>();
    for (const row of rows) {
      const shape = Object.keys(row).filter((k) => k in columns).sort().join(',');
      groups.set(shape, [...(groups.get(shape) ?? []), row]);
    }
    for (const [shape, group] of groups) {
      const keys = shape.split(',');
      const set: Record<string, unknown> = { updatedAt: sql`now()` };
      for (const k of keys) if (!['id', 'businessId', 'environment'].includes(k)) set[k] = sql.raw(`excluded."${columns[k].name}"`);
      const t = table as unknown as typeof schema.brssOrders;
      for (let i = 0; i < group.length; i += BATCH) {
        const values = group.slice(i, i + BATCH).map((row) => Object.fromEntries(keys.map((k) => [k, row[k]]))) as (typeof t.$inferInsert)[];
        await txOf(s).insert(t).values(values).onConflictDoUpdate({ target: target === 'id' ? [t.id] : [t.businessId, t.environment, t.sfId], set });
      }
    }
  };

  if (dryRun) {
    console.log('Dry run: nothing written. Rows that would be written:');
    for (const [key, rows] of Object.entries(mapped.rows)) console.log(`  ${String(rows.length).padStart(7)} ${key}`);
    console.log(`  ${mapped.failures.length} records not imported, ${mapped.adjusted.length} imported with an adjustment.`);
    await closeDb();
    return;
  }

  try {
    // 1. First import only: remove the fake demo rows from BRSS live.
    const removed = await scoped(async (s) => {
      const tx = txOf(s);
      const [imported] = await s.db.select({ id: schema.brssOrders.id }).from(schema.brssOrders).where(and(s.where(schema.brssOrders, 'include'), isNotNull(schema.brssOrders.sfId))).limit(1);
      if (imported) return 0; // real data is here: nothing is ever cleared again
      let n = 0;
      // Card attempts first: they point at orders, payments and saved cards.
      const all: PgTable[] = [schema.brssWebsiteOrders, schema.brssCardEvents, schema.brssCardAttempts, schema.brssSavedCards, schema.brssCardCustomers, schema.brssOutbox, schema.brssMoveRequests, ...tables.map(([, t]) => t).reverse(), schema.brssSettings];
      for (const table of all) {
        const name = brssOnly(table); // every DELETE below is on a brss_* table, this business, live mode, rows the demo seed made
        const t = table as unknown as typeof schema.brssOrders;
        const made = 'sfId' in getTableColumns(table) ? isNull(t.sfId) : undefined;
        const [byPerson] = await s.db.select({ id: t.id }).from(t).where(and(eq(t.businessId, businessId), eq(t.environment, ENVIRONMENT), made, isNotNull(t.createdBy))).limit(1);
        if (byPerson) throw new Error(`Refusing to clear demo data: ${name} holds rows made by a person in BRSS live.`);
        const rows = await tx.delete(t).where(and(eq(t.businessId, businessId), eq(t.environment, ENVIRONMENT), made, isNull(t.createdBy))).returning({ id: t.id });
        n += rows.length;
      }
      // The demo seed's fake people (reserved example addresses, made by the seed, never imported): archived, not deleted.
      const fake = await tx
        .update(customers)
        .set({ archivedAt: new Date() })
        .where(and(eq(customers.businessId, businessId), eq(customers.environment, ENVIRONMENT), isNull(customers.externalRef), isNull(customers.createdBy), isNull(customers.archivedAt), sql`${customers.email} ~* '@([a-z0-9-]+\\.)*example\\.(com|org|net)$'`))
        .returning({ id: customers.id });
      if (n || fake.length) console.log(`First import: removed ${n} demo rows from the BRSS tables and archived ${fake.length} demo customers (BRSS live only).`);
      return n;
    });

    // 2. Customers: BRSS's own rows of the shared customers table, found again by their stable id.
    await scoped(async (s) => {
      // `sfId` is not a column of the shared table (the Salesforce id is kept in external_ref): upsert() skips it.
      await upsert(s, customers, mapped.rows.customers, 'id');
    });
    console.log(`  ${String(mapped.rows.customers.length).padStart(7)} customers`);

    // 3. The BRSS tables, one transaction each.
    for (const [key, table] of tables) {
      brssOnly(table);
      await scoped((s) => upsert(s, table, mapped.rows[key], 'sfId'));
      console.log(`  ${String(mapped.rows[key].length).padStart(7)} ${getTableName(table)}`);
    }

    // 4. What Salesforce had no record for: the extra fees and the settings.
    await scoped(async (s) => {
      const tx = txOf(s);
      const p = schema.brssProducts;
      const existing = await s.db.select({ name: p.name }).from(p).where(and(s.where(p, 'include'), isNull(p.sfId), inArray(p.name, EXTRA_FEES.map((f) => f.name))));
      const missing = EXTRA_FEES.filter((f) => !existing.some((e) => e.name === f.name));
      if (missing.length) await tx.insert(p).values(missing.map((f) => ({ id: stableId(businessId, ENVIRONMENT, `fee:${f.name}`), businessId, environment: ENVIRONMENT, name: f.name, family: f.family, priceCents: Math.round(f.price * 100), description: f.description ?? null, role: f.role ?? null })));
      // Settings: the values production Salesforce held on the export day (BRSS_HierarchySettings__c),
      // with "charge overdue storage" OFF. Secrets in that Salesforce record are never read or stored.
      const st = schema.brssSettings;
      const have = await s.db.select({ id: st.id, key: st.key }).from(st).where(s.where(st, 'include'));
      const reset = process.argv.includes('--reset-settings');
      let added = 0;
      for (const [key, value] of Object.entries({ ...DEFAULT_SETTINGS, chargeOverdueStorage: false })) {
        const row = have.find((h) => h.key === key);
        if (!row) { await tx.insert(st).values({ businessId, environment: ENVIRONMENT, key, value }); added += 1; }
        else if (reset) await tx.update(st).set({ value, updatedAt: new Date() }).where(and(eq(st.id, row.id), eq(st.businessId, businessId), eq(st.environment, ENVIRONMENT)));
      }
      console.log(`  ${String(missing.length).padStart(7)} extra fee products added, ${added} settings added${reset ? ' (all settings reset)' : ''}`);
      await logActivity(tx, s.ctx, {
        action: 'import',
        entityType: 'brss.order',
        entityId: 'salesforce',
        summary: `Imported from the Salesforce exports: ${mapped.rows.orders.length} orders, ${mapped.rows.appointments.length} appointments, ${mapped.rows.articles.length} items, ${mapped.rows.payments.length} payment records, ${mapped.rows.customers.length} customers`,
      });
    });

    // 5. Counts in the database now, and the records left out.
    const counts = await scoped(async (s) => {
      const out: Record<string, { imported: number; madeHere: number }> = {};
      const count = async (table: PgTable, importedWhere: ReturnType<typeof sql>) => {
        const t = table as unknown as typeof schema.brssOrders;
        const [row] = await s.db.select({ imported: sql<number>`count(*) filter (where ${importedWhere})::int`, all: sql<number>`count(*)::int` }).from(t).where(and(eq(t.businessId, businessId), eq(t.environment, ENVIRONMENT)));
        out[getTableName(table)] = { imported: row.imported, madeHere: row.all - row.imported };
      };
      await count(customers, sql`${customers.externalRef} is not null`);
      for (const [, table] of tables) await count(table, sql`sf_id is not null`);
      return out;
    });
    fs.mkdirSync(path.dirname(FAILURES_FILE), { recursive: true });
    fs.writeFileSync(FAILURES_FILE, [...mapped.failures.map((f) => ({ ...f, outcome: 'not imported' })), ...mapped.adjusted.map((f) => ({ ...f, outcome: 'imported with an adjustment' }))].map((f) => JSON.stringify(f)).join('\n') + '\n');
    fs.writeFileSync(COUNTS_FILE, JSON.stringify({ importedAt: new Date().toISOString(), exportDir: path.relative(process.cwd(), dir), demoRowsRemoved: removed, source: mapped.sourceCounts, database: counts, notImported: mapped.failures.length, adjusted: mapped.adjusted.length, exportHas: mapped.has }, null, 2) + '\n');
    console.log('In the database now (BRSS live): imported / made here');
    for (const [name, c] of Object.entries(counts)) console.log(`  ${String(c.imported).padStart(7)} / ${String(c.madeHere).padStart(3)}  ${name}`);
    console.log(`${mapped.failures.length} records not imported and ${mapped.adjusted.length} imported with an adjustment: ids and reasons in ${path.relative(process.cwd(), FAILURES_FILE)}.`);
  } finally {
    await closeDb();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
