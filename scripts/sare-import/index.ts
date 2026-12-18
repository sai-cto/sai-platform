/**
 * SA Real Estate: load the AppFolio report exports into the local database, or (run by
 * scripts/aws/import-sare.sh, `--target pilot --confirm-host <host>`) the website's database.
 *
 *   npm run sare:import              load data/appfolio-raw/*.csv into Real Estate live mode
 *   npm run sare:import -- --dry-run show what would be written, write nothing
 *   npm run sare:import -- --dir <folder>
 *   npm run sare:import -- --no-prune  keep imported rows that are no longer in the exports
 *
 * Safe to run again: every imported row has a stable id and an af_key, and is inserted or updated
 * on (business, mode, af_key). Imported rows that are no longer in the exports are removed (a lease's
 * key includes its dates, so a corrected date makes a new row and the old one must go). Rows people
 * made in the app are never touched, and a lease the
 * console runs (made there, or switched from AppFolio) is left as it is: see console-leases.ts. The
 * first run removes the fake demo rows the seed put in Real Estate live.
 *
 * It only ever writes sare_* tables, only for the Real Estate business, only in live mode, and only
 * in the database chosen above. It prints counts, never names.
 */
import fs from 'node:fs';
import path from 'node:path';
import { and, eq, getTableColumns, getTableName, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { loadEnv, requireEnv } from '../lib/env';
import { keepConsoleLeases } from './console-leases';
import { COUNTS_FILE, connectTarget, exportDir } from './lib';
import { mapExports, type Row, type TableKey } from './map';
import { linesInUse, loadConsoleLeases, peopleInUse } from './read-console';

const BUSINESS = 'sare';
const ENVIRONMENT = 'live' as const;
const BATCH = 500;

async function main() {
  loadEnv();
  await connectTarget(requireEnv);
  const dir = exportDir();
  if (!fs.existsSync(path.join(dir, 'unit_directory.csv'))) throw new Error(`Refusing: no AppFolio exports in ${dir} (expected unit_directory.csv and the others).`);
  const dryRun = process.argv.includes('--dry-run');

  const { systemContext } = await import('../../src/core/tenancy/system');
  const { withScope, txOf } = await import('../../src/core/db/scope');
  const { closeDb } = await import('../../src/core/db/client');
  const { logActivity } = await import('../../src/core/audit/log');
  const { customers } = await import('../../src/core/db/schema/tenant');
  const schema = await import('../../src/modules/sare/schema');
  const { P } = await import('../../src/modules/sare/permissions');
  type Scope = import('../../src/core/db/scope').Scope;

  const baseCtx = await systemContext(BUSINESS, ENVIRONMENT);
  const ctx = { ...baseCtx, actor: { ...baseCtx.actor, name: 'AppFolio import' } };
  const businessId = ctx.business.id;
  const scoped = <T>(fn: (s: Scope) => Promise<T>) => withScope(ctx, P.recordsWrite, fn);

  let mapped = mapExports(dir, businessId, ENVIRONMENT);
  console.log(`Read from ${path.relative(process.cwd(), dir) || dir}:`);
  for (const [file, n] of Object.entries(mapped.sourceCounts)) console.log(`  ${String(n).padStart(7)} lines  ${file}.csv`);

  /** The tables this script may write, parents before children. */
  const tables: [TableKey, PgTable][] = [
    ['properties', schema.sareProperties], ['units', schema.sareUnits], ['people', schema.sarePeople], ['leases', schema.sareLeases], ['parties', schema.sareLeaseParties],
    ['ledger', schema.sareLedgerEntries], ['vendors', schema.sareVendors], ['workOrders', schema.sareWorkOrders], ['applications', schema.sareApplications],
    ['showings', schema.sareShowings], ['inspections', schema.sareInspections], ['unitTurns', schema.sareUnitTurns],
  ];
  const sareOnly = (table: PgTable) => {
    const name = getTableName(table);
    if (!name.startsWith('sare_')) throw new Error(`Refusing: ${name} is not a Real Estate table.`);
    return name;
  };

  if (dryRun) {
    console.log('Dry run: nothing written. Rows that would be written:');
    for (const [key, rows] of Object.entries(mapped.rows)) console.log(`  ${String(rows.length).padStart(7)} ${key}`);
    for (const [why, n] of Object.entries(mapped.skipped)) console.log(`  note: ${n} × ${why}`);
    await closeDb();
    return;
  }

  /** Insert or update by (business, mode, af_key). */
  const upsert = async (s: Scope, table: PgTable, rows: Row[]) => {
    if (rows.length === 0) return;
    sareOnly(table);
    const columns = getTableColumns(table) as Record<string, { name: string }>;
    const keys = Object.keys(rows[0]).filter((k) => k in columns);
    const set: Record<string, unknown> = { updatedAt: sql`now()` };
    for (const k of keys) if (!['id', 'businessId', 'environment'].includes(k)) set[k] = sql.raw(`excluded."${columns[k].name}"`);
    const t = table as unknown as typeof schema.sareUnits;
    for (let i = 0; i < rows.length; i += BATCH) {
      const values = rows.slice(i, i + BATCH).map((row) => Object.fromEntries(keys.map((k) => [k, row[k]]))) as (typeof t.$inferInsert)[];
      await txOf(s).insert(t).values(values).onConflictDoUpdate({ target: [t.businessId, t.environment, t.afKey], set });
    }
  };

  try {
    // 1. First import only: remove the fake demo rows the seed made in Real Estate live.
    const removed = await scoped(async (s) => {
      const tx = txOf(s);
      const [imported] = await s.db.select({ id: schema.sareUnits.id }).from(schema.sareUnits).where(and(s.where(schema.sareUnits, 'include'), isNotNull(schema.sareUnits.afKey))).limit(1);
      if (imported) return 0; // real data is here: nothing is ever cleared again
      let n = 0;
      for (const table of [schema.sareDepositDeductions as PgTable, ...tables.map(([, t]) => t).reverse()]) {
        const name = sareOnly(table);
        const t = table as unknown as typeof schema.sareUnits;
        const made = 'afKey' in getTableColumns(table) ? isNull(t.afKey) : undefined;
        const [byPerson] = await s.db.select({ id: t.id }).from(t).where(and(eq(t.businessId, businessId), eq(t.environment, ENVIRONMENT), made, isNotNull(t.createdBy))).limit(1);
        if (byPerson) throw new Error(`Refusing to clear demo data: ${name} holds rows made by a person in Real Estate live.`);
        const rows = await tx.delete(t).where(and(eq(t.businessId, businessId), eq(t.environment, ENVIRONMENT), made, isNull(t.createdBy))).returning({ id: t.id });
        n += rows.length;
      }
      // The demo seed's fake people in the shared customers list (reserved example addresses, made by the seed): archived, not deleted.
      const fake = await tx
        .update(customers)
        .set({ archivedAt: new Date() })
        .where(and(eq(customers.businessId, businessId), eq(customers.environment, ENVIRONMENT), isNull(customers.externalRef), isNull(customers.createdBy), isNull(customers.archivedAt), sql`${customers.email} ~* '@([a-z0-9-]+\\.)*example\\.(com|org|net)$'`))
        .returning({ id: customers.id });
      if (fake.length) console.log(`Archived ${fake.length} fake demo customers (Real Estate live only).`);
      return n;
    });
    if (removed) console.log(`Removed ${removed} fake demo rows from Real Estate live.`);

    // 2. Load every table, parents first, in one transaction. What the console runs is read in the
    // same transaction, so a lease switched a moment ago is already left alone.
    const kept = await scoped(async (s) => {
      const here = await loadConsoleLeases(s);
      const result = keepConsoleLeases(mapped, here.leases, here.ledger);
      mapped = result.mapped;
      for (const [key, table] of tables) await upsert(s, table, mapped.rows[key]);
      await logActivity(txOf(s), s.ctx, {
        action: 'import',
        entityType: 'sare.unit',
        entityId: 'appfolio',
        summary: `Imported from the AppFolio exports: ${mapped.rows.units.length} units, ${mapped.rows.leases.length} leases, ${mapped.rows.people.length} people, ${mapped.rows.ledger.length} ledger entries, ${mapped.rows.workOrders.length} work orders`,
      });
      return result.kept;
    });

    // 2b. Remove imported rows that are no longer in the exports (children first), so a lease whose
    // dates were corrected in AppFolio does not stay behind as a second copy. Rows made in the app are
    // never removed, and an imported lease that has a deposit deduction recorded on it is kept.
    if (!process.argv.includes('--no-prune')) {
      const { pruned, keptBack } = await scoped(async (s) => {
        let n = 0;
        const withDeductions = new Set((await s.db.selectDistinct({ leaseId: schema.sareDepositDeductions.leaseId }).from(schema.sareDepositDeductions).where(and(eq(schema.sareDepositDeductions.businessId, businessId), eq(schema.sareDepositDeductions.environment, ENVIRONMENT)))).map((r) => r.leaseId));
        // Leases billed in the console (a line posted here, or a recurring charge) are kept too: their history stays whole.
        const L = schema.sareLedgerEntries;
        const R = schema.sareRecurringCharges;
        for (const r of await s.db.selectDistinct({ leaseId: L.leaseId }).from(L).where(and(eq(L.businessId, businessId), eq(L.environment, ENVIRONMENT), isNotNull(L.billingKey), isNotNull(L.leaseId)))) withDeductions.add(r.leaseId!);
        for (const r of await s.db.selectDistinct({ leaseId: R.leaseId }).from(R).where(and(eq(R.businessId, businessId), eq(R.environment, ENVIRONMENT)))) withDeductions.add(r.leaseId);
        const currentLeases = new Set(mapped.rows.leases.map((row) => row.id));
        const keptLeases = [...withDeductions].filter((id) => !currentLeases.has(id) && !kept.leases?.has(id));
        // People the resident portal knows (a conversation, a payment, an emergency contact), or on a lease kept back.
        const usedPeople = await peopleInUse(s, keptLeases);
        const usedLines = await linesInUse(s);
        for (const [key, table] of [...tables].reverse()) {
          sareOnly(table);
          const t = table as unknown as typeof schema.sareUnits;
          const keep = new Set(mapped.rows[key].map((row) => row.afKey));
          const own = kept[key] ?? new Set<string>();
          const existing = await s.db.select().from(t).where(and(eq(t.businessId, businessId), eq(t.environment, ENVIRONMENT), isNotNull(t.afKey)));
          const gone = existing
            .filter((row) => !keep.has(row.afKey!) && !own.has(row.id) && !(key === 'parties' && kept.leases?.has((row as unknown as { leaseId: string }).leaseId)) && !(key === 'people' && usedPeople.has(row.id)) && !(key === 'ledger' && usedLines.has(row.id)))
            .filter((row) => !(key === 'leases' && keptLeases.includes(row.id)) && !(key === 'parties' && keptLeases.includes((row as unknown as { leaseId: string }).leaseId)))
            .map((row) => row.id);
          for (let i = 0; i < gone.length; i += BATCH) await txOf(s).delete(t).where(and(eq(t.businessId, businessId), eq(t.environment, ENVIRONMENT), inArray(t.id, gone.slice(i, i + BATCH))));
          n += gone.length;
        }
        return { pruned: n, keptBack: keptLeases.length };
      });
      if (pruned) console.log(`Removed ${pruned} imported rows that are no longer in the exports.`);
      if (keptBack) console.log(`Kept ${keptBack} imported lease(s) that are no longer in the exports because a deposit deduction or console billing is recorded on them: review them by hand.`);
    }

    // 3. Counts in the database now.
    const counts = await scoped(async (s) => {
      const out: Record<string, { imported: number; madeHere: number }> = {};
      for (const [, table] of tables) {
        const t = table as unknown as typeof schema.sareUnits;
        const [row] = await s.db.select({ imported: sql<number>`count(*) filter (where af_key is not null)::int`, all: sql<number>`count(*)::int` }).from(t).where(and(eq(t.businessId, businessId), eq(t.environment, ENVIRONMENT)));
        out[getTableName(table)] = { imported: row.imported, madeHere: row.all - row.imported };
      }
      return out;
    });
    fs.writeFileSync(COUNTS_FILE, JSON.stringify({ importedAt: new Date().toISOString(), demoRowsRemoved: removed, source: mapped.sourceCounts, database: counts, notes: mapped.skipped }, null, 2) + '\n');
    console.log('In the database now (Real Estate live): imported / made here');
    for (const [name, c] of Object.entries(counts)) console.log(`  ${String(c.imported).padStart(7)} / ${String(c.madeHere).padStart(3)}  ${name}`);
    for (const [why, n] of Object.entries(mapped.skipped)) console.log(`  note: ${n} × ${why}`);
  } finally {
    await closeDb();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
