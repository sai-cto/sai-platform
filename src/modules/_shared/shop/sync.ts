/**
 * Keeping a module's copy of its Shopify store up to date, from the live connection or from
 * Shopify's CSV exports. Safe to run as often as anyone likes: orders are recognised by their order
 * number and customers by their Shopify id, so reading the same thing twice changes nothing.
 *
 * What an order MEANS (beds to deliver, packages to expect) is the module's own business: it passes
 * `applyOrder`, which runs once per order after its copy is saved.
 */
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import { ValidationError } from '@/core/errors';
import type { EntityDef } from '@/core/modules/contract';
import { customerEntity } from '@/core/records/core-entities';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { ShopifyError, connectionFor, fetchCustomers, fetchForCheck, fetchOrders, type Batch, type Fetch, type ShopAddressBook } from './client';
import { parseCustomersCsv, parseOrdersCsv } from './csv';
import { compareOrders, totalsOf } from './money';
import { likeJsonb } from './text';
import type { ShopOrder, ShopOrdersTable, ShopSync, ShopSyncsTable } from './tables';
import type { Outcome, ReadFrom, ShopCheck, ShopTotals, SourceCustomer, SourceOrder, SyncCounts, SyncKind, SyncProblem } from './types';

/** Everything the shared code needs to know about one module's store. */
export type Shop = ShopAddressBook & {
  /** The business the store belongs to. No other business may ever read it, even with the module switched on. */
  slug: string;
  orders: EntityDef<ShopOrdersTable>;
  syncs: EntityDef<ShopSyncsTable>;
  /** The module permission for bringing data in. */
  permission: string;
  /** What an import writes on the way (customers, the module's work). Whoever may import gets these for the import only. */
  writes: string[];
  /** Turns a saved order into the module's own work. Says whether that changed anything. */
  applyOrder: (s: Scope, order: ShopOrder) => Promise<boolean>;
};

type Customer = typeof customers.$inferSelect;

/** Pages read at once: by a person pressing the button, and by the scheduler (which holds a database transaction open). */
const PAGES_BY_HAND = 60;
const PAGES_SCHEDULED = 5;
const MAX_PROBLEMS = 50;

const emptyCounts = (rowsRead = 0, problems: SyncProblem[] = []): SyncCounts => ({ rowsRead, created: 0, updated: 0, unchanged: 0, problems });
const count = (counts: SyncCounts, outcome: Outcome): SyncCounts => ({ ...counts, [outcome]: counts[outcome] + 1 });
const add = (a: SyncCounts, b: SyncCounts): SyncCounts => ({ rowsRead: a.rowsRead + b.rowsRead, created: a.created + b.created, updated: a.updated + b.updated, unchanged: a.unchanged + b.unchanged, problems: [...a.problems, ...b.problems].slice(0, MAX_PROBLEMS) });
const changedIn = (counts: SyncCounts): number => counts.created + counts.updated;
const didChange = (before: { updatedAt: Date }, after: { updatedAt: Date }): boolean => before.updatedAt.getTime() !== after.updatedAt.getTime();

/** Bringing data in is one right, so it must not stop halfway because the person may not, say, add customers by hand. */
const asImporter = (ctx: BusinessContext, shop: Shop): BusinessContext => (ctx.permissions.has(shop.permission) ? { ...ctx, permissions: new Set([...ctx.permissions, ...shop.writes]) } : ctx);

/** One import (or website order) at a time, so two people pressing the button cannot both create the same order. */
export const lockImports = (s: Scope, shop: Shop) => takeLock(s, `${shop.slug}.shopify`);

// ---- customers -------------------------------------------------------------------------------------

/** The console's customers who came from Shopify, by Shopify id. Archived ones too: an import never brings them back. */
async function customersByShopifyId(s: Scope): Promise<Map<string, Customer>> {
  const rows = await s.db.select().from(customers).where(and(s.where(customers, 'include'), isNotNull(customers.externalRef)));
  return new Map(rows.map((c) => [c.externalRef!, c]));
}

const known = <T extends Record<string, unknown>>(values: T): Partial<T> => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== '')) as Partial<T>;

async function saveCustomer(s: Scope, source: SourceCustomer, existing: Customer | undefined): Promise<{ row: Customer; outcome: Outcome }> {
  const { shopifyId, note, ...person } = source;
  if (!existing) return { row: await createRecord(s, customerEntity, { kind: 'person', externalRef: shopifyId, notes: note, ...person }), outcome: 'created' };
  if (existing.archivedAt) return { row: existing, outcome: 'unchanged' };
  // What Shopify no longer says is not taken away here; the note is the console's own after the first read.
  const row = await updateRecord(s, customerEntity, existing.id, known(person));
  return { row, outcome: didChange(existing, row) ? 'updated' : 'unchanged' };
}

async function saveCustomers(s: Scope, rows: SourceCustomer[], problems: SyncProblem[] = []): Promise<SyncCounts> {
  if (!rows.length) return emptyCounts(0, problems);
  const saved = await customersByShopifyId(s);
  let counts = emptyCounts(rows.length, problems);
  for (const source of rows) {
    const { row, outcome } = await saveCustomer(s, source, saved.get(source.shopifyId));
    saved.set(source.shopifyId, row);
    counts = count(counts, outcome);
  }
  return counts;
}

// ---- orders ----------------------------------------------------------------------------------------

const lastTen = (phone: string | null): string => (phone ?? '').replace(/\D/g, '').slice(-10);

/** A CSV names the buyer only by email or phone: the customer already here with it, if there is exactly one. */
function customerFor(source: SourceOrder, byShopifyId: Map<string, Customer>): Customer | undefined {
  if (source.customer) return byShopifyId.get(source.customer.shopifyId);
  const people = [...byShopifyId.values()].filter((c) => !c.archivedAt);
  const byEmail = source.buyerEmail ? people.filter((c) => c.email?.toLowerCase() === source.buyerEmail) : [];
  if (byEmail.length === 1) return byEmail[0];
  const phone = lastTen(source.buyerPhone);
  const byPhone = phone.length === 10 ? people.filter((c) => lastTen(c.phone) === phone) : [];
  return byPhone.length === 1 ? byPhone[0] : undefined;
}

async function saveOrder(s: Scope, shop: Shop, source: SourceOrder, existing: ShopOrder | undefined, readFrom: ReadFrom, customerId: string | null): Promise<{ row: ShopOrder; outcome: Outcome }> {
  const { customer: _customer, orderNumber, ...facts } = source;
  void _customer;
  const rest = { ...facts, shipTo: likeJsonb(facts.shipTo), lines: likeJsonb(facts.lines) };
  if (!existing) return { row: await createRecord(s, shop.orders, { orderNumber, ...rest, readFrom, customerId }), outcome: 'created' };
  // A file may be older than what the live connection read, so it only ever adds missing orders.
  if (existing.archivedAt || (readFrom === 'file' && existing.readFrom === 'shopify')) return { row: existing, outcome: 'unchanged' };
  // A file without the order form's answers never takes away the ones already here.
  const lines = readFrom === 'file' ? likeJsonb(facts.lines.map((line, at) => (line.properties.length || existing.lines[at]?.title !== line.title ? line : { ...line, properties: existing.lines[at].properties }))) : rest.lines;
  const row = await updateRecord(s, shop.orders, existing.id, { ...rest, lines, shopifyId: rest.shopifyId ?? existing.shopifyId, readFrom, customerId: customerId ?? existing.customerId });
  return { row, outcome: didChange(existing, row) ? 'updated' : 'unchanged' };
}

async function saveOrders(s: Scope, shop: Shop, rows: SourceOrder[], readFrom: ReadFrom, problems: SyncProblem[] = []): Promise<SyncCounts> {
  if (!rows.length) return emptyCounts(0, problems);
  const table = shop.orders.table;
  const saved = new Map((await s.db.select().from(table).where(s.where(table, 'include'))).map((o) => [o.orderNumber, o]));
  const people = await customersByShopifyId(s);
  let counts = emptyCounts(rows.length, problems);
  for (const source of rows) {
    const buyer = source.customer;
    // An order can arrive before its customer does; the customer's own changes come with the customer read.
    if (buyer && !people.has(buyer.shopifyId)) people.set(buyer.shopifyId, (await saveCustomer(s, buyer, undefined)).row);
    const { row, outcome } = await saveOrder(s, shop, source, saved.get(source.orderNumber), readFrom, customerFor(source, people)?.id ?? null);
    saved.set(source.orderNumber, row);
    const workChanged = row.archivedAt ? false : await shop.applyOrder(s, row);
    counts = count(counts, outcome === 'unchanged' && workChanged ? 'updated' : outcome);
  }
  return counts;
}

// ---- the live connection ---------------------------------------------------------------------------

export const isConnected = (shop: Shop): boolean => connectionFor(shop) !== null;

async function liveRow(s: Scope, shop: Shop): Promise<ShopSync | undefined> {
  const t = shop.syncs.table;
  const [row] = await s.db.select().from(t).where(and(s.where(t), eq(t.kind, 'shopify'))).orderBy(desc(t.createdAt)).limit(1);
  return row;
}

type Read = { customers: Batch<SourceCustomer>; orders: Batch<SourceOrder> };

async function readStore(shop: Shop, before: ShopSync | undefined, maxPages: number, fetcher: Fetch): Promise<Read> {
  const connection = connectionFor(shop);
  if (!connection) throw new ValidationError('Shopify is not connected yet.');
  const people = await fetchCustomers(connection, before?.customersSyncedTo ?? null, maxPages, fetcher);
  const orders = await fetchOrders(connection, before?.ordersSyncedTo ?? null, maxPages, fetcher);
  return { customers: people, orders };
}

const movedOn = (from: Date | null, to: Date | null): boolean => to !== null && to.getTime() !== from?.getTime();

export type SyncResult = { read: number; changed: number; more: boolean };

async function saveRead(s: Scope, shop: Shop, read: Read, byName: string): Promise<SyncResult> {
  await lockImports(s, shop);
  const before = await liveRow(s, shop);
  const counts = add(await saveCustomers(s, read.customers.rows), await saveOrders(s, shop, read.orders.rows, 'shopify'));
  const failures = [read.customers.failure, read.orders.failure].flatMap((message) => (message ? [{ row: 0, message }] : []));
  const more = read.customers.more || read.orders.more;
  const changed = changedIn(counts);
  // One row for the live connection, refreshed only when something changed: it runs every 15 minutes,
  // and a "nothing new" entry each time would bury the activity log.
  const values = {
    kind: 'shopify' as const,
    byName,
    ...counts,
    problems: [...failures, ...counts.problems],
    customersSyncedTo: read.customers.syncedTo ?? before?.customersSyncedTo ?? null,
    ordersSyncedTo: read.orders.syncedTo ?? before?.ordersSyncedTo ?? null,
  };
  if (!before) await createRecord(s, shop.syncs, values);
  else if (changed || more || before.problems.length || movedOn(before.customersSyncedTo, values.customersSyncedTo) || movedOn(before.ordersSyncedTo, values.ordersSyncedTo)) await updateRecord(s, shop.syncs, before.id, values);
  return { read: counts.rowsRead, changed, more };
}

async function saveFailure(s: Scope, shop: Shop, message: string): Promise<void> {
  const before = await liveRow(s, shop);
  const problems = [{ row: 0, message }];
  if (!before) await createRecord(s, shop.syncs, { kind: 'shopify', byName: 'Automatic', problems });
  else if (before.problems[0]?.message !== message) await updateRecord(s, shop.syncs, before.id, { problems });
}

/** The scheduled read (every 15 minutes): Live only, this store's own business only, and only once it is connected. */
export async function syncInScope(s: Scope, shop: Shop, fetcher: Fetch = fetch): Promise<string> {
  if (s.ctx.business.slug !== shop.slug) return 'not this business';
  if (s.ctx.environment !== 'live') return 'live only';
  if (!isConnected(shop)) return 'not connected';
  try {
    const { read, changed } = await saveRead(s, shop, await readStore(shop, await liveRow(s, shop), PAGES_SCHEDULED, fetcher), 'Automatic');
    return `${read} read, ${changed} changed`;
  } catch (error) {
    if (!(error instanceof ShopifyError)) throw error;
    await saveFailure(s, shop, error.message);
    return 'failed';
  }
}

function requireOwnLiveStore(ctx: BusinessContext, shop: Shop): void {
  if (ctx.business.slug !== shop.slug) throw new ValidationError('This store belongs to another business.');
  if (ctx.environment !== 'live') throw new ValidationError('Shopify is only read in Live. Test mode has made-up orders.');
  if (!isConnected(shop)) throw new ValidationError('Shopify is not connected yet.');
}

/** "Check Shopify now". Shopify is read first, with no database transaction held open, then saved in one go. */
export async function syncNow(ctx: BusinessContext, shop: Shop, fetcher: Fetch = fetch, maxPages = PAGES_BY_HAND): Promise<SyncResult> {
  const before = await withScope(ctx, shop.permission, (s) => liveRow(s, shop));
  requireOwnLiveStore(ctx, shop);
  const read = await readStore(shop, before, maxPages, fetcher);
  return withScope(asImporter(ctx, shop), shop.permission, (s) => saveRead(s, shop, read, ctx.actor.name));
}

/** Reads every order and the customer count from Shopify again and puts them next to what is here. */
export async function checkTotals(ctx: BusinessContext, shop: Shop, now: Date = new Date(), fetcher: Fetch = fetch): Promise<ShopCheck> {
  const before = await withScope(ctx, shop.permission, (s) => liveRow(s, shop));
  requireOwnLiveStore(ctx, shop);
  if (!before) throw new ValidationError('Read the orders from Shopify first.');
  const theirs = await fetchForCheck(connectionFor(shop)!, fetcher);
  return withScope(ctx, shop.permission, async (s) => {
    const t = shop.orders.table;
    const here = await s.db.select({ orderNumber: t.orderNumber, totalCents: t.totalCents, refundedCents: t.refundedCents }).from(t).where(s.where(t, 'include'));
    const [people] = await s.db.select({ n: sql<number>`count(*)::int` }).from(customers).where(and(s.where(customers, 'include'), isNotNull(customers.externalRef)));
    const lastCheck: ShopCheck = { at: now.toISOString(), shopify: totalsOf(theirs.orders, theirs.customers), console: totalsOf(here, people.n), differences: compareOrders(theirs.orders, here) };
    const problems = theirs.seesAllOrders ? [] : [{ row: 0, message: 'The Shopify app may only read the last 60 days of orders. Add the read_all_orders permission, then check again.' }];
    await updateRecord(s, shop.syncs, before.id, { lastCheck, ...(problems.length ? { problems } : {}) });
    return lastCheck;
  });
}

// ---- files -----------------------------------------------------------------------------------------

export type FileKind = Exclude<SyncKind, 'shopify'>;
export const FILE_KINDS: FileKind[] = ['customers_file', 'orders_file'];

export async function importFile(ctx: BusinessContext, shop: Shop, kind: FileKind, text: string): Promise<SyncCounts> {
  return withScope(asImporter(ctx, shop), shop.permission, async (s) => {
    await lockImports(s, shop);
    const save = async (): Promise<SyncCounts> => {
      if (kind === 'customers_file') {
        const file = parseCustomersCsv(text);
        return saveCustomers(s, file.rows, file.problems);
      }
      const file = parseOrdersCsv(text);
      return saveOrders(s, shop, file.rows, 'file', file.problems);
    };
    const counts = await save();
    await createRecord(s, shop.syncs, { kind, byName: ctx.actor.name, ...counts, problems: counts.problems.slice(0, MAX_PROBLEMS) });
    return counts;
  });
}

export async function recentSyncs(s: Scope, shop: Shop, limit = 10): Promise<ShopSync[]> {
  const t = shop.syncs.table;
  return s.db.select().from(t).where(s.where(t)).orderBy(desc(t.updatedAt)).limit(limit);
}

/** When this was last brought up to date, and what went wrong if it did not work. For the pages. */
export async function syncStatus(s: Scope, shop: Shop): Promise<{ connected: boolean; live: ShopSync | null }> {
  return { connected: isConnected(shop), live: (await liveRow(s, shop)) ?? null };
}

/** What is here right now, for the side-by-side table. */
export async function totalsHere(s: Scope, shop: Shop): Promise<ShopTotals> {
  const t = shop.orders.table;
  const here = await s.db.select({ orderNumber: t.orderNumber, totalCents: t.totalCents, refundedCents: t.refundedCents }).from(t).where(s.where(t, 'include'));
  const [people] = await s.db.select({ n: sql<number>`count(*)::int` }).from(customers).where(and(s.where(customers, 'include'), isNotNull(customers.externalRef)));
  return totalsOf(here, people.n);
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** The CSV a form sent, as text. */
export async function uploadedText(form: FormData): Promise<string> {
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) throw new ValidationError('Choose the file first.');
  if (file.size > MAX_FILE_BYTES) throw new ValidationError('That file is larger than 10 MB.');
  return file.text();
}

export function importMessage(counts: SyncCounts): string {
  const rows = `Read ${counts.rowsRead}: ${counts.created} new, ${counts.updated} changed, ${counts.unchanged} already up to date.`;
  return counts.problems.length ? `${rows} ${counts.problems.length} to check, listed under Last updates.` : rows;
}
