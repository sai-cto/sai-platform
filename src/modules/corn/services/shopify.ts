/**
 * The Shopify connection: READ ONLY. It asks the store's Admin API for orders and nothing else.
 * There is no code here that changes anything in Shopify, and `ask()` refuses any request that is
 * not a plain query.
 *
 * Switched on by environment variables (never in the code, the settings or the database):
 *   CORNELLIAN_SHOPIFY_CLIENT_ID + CORNELLIAN_SHOPIFY_CLIENT_SECRET   an app made in Shopify's Dev
 *                                                                     Dashboard (the current way), or
 *   CORNELLIAN_SHOPIFY_ADMIN_TOKEN                                    an existing custom app's token.
 * Without them the module works from imported files and every page says so.
 */
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { and, desc, eq } from 'drizzle-orm';
import { importEntity } from '../entities';
import { makeLine, type SourceOrder } from '../import-parse';
import { P } from '../permissions';
import { orderKey } from '../rules';
import { cornImports } from '../schema';
import { STORE_HANDLE } from '../shopify-links';
import { applyOrders, lockImports, matchWaitingResponses } from './imports';

const API_VERSION = '2026-10';
const HOST = `https://${STORE_HANDLE}.myshopify.com`;
const TIMEOUT_MS = 15_000;
/** Small pages keep each request under Shopify's cost limit; a run reads at most 400 orders. */
const ORDERS_PER_PAGE = 10;
const MAX_PAGES = 40;
/** The scheduler runs inside a database transaction, so it reads a little at a time; the next run goes on from there. */
const MAX_PAGES_SCHEDULED = 5;
const LONG_READ = 100;

type Env = Record<string, string | undefined>;
type Credentials = { token: string } | { clientId: string; clientSecret: string };

export function shopifyCredentials(env: Env = process.env): Credentials | null {
  const token = env.CORNELLIAN_SHOPIFY_ADMIN_TOKEN?.trim();
  if (token) return { token };
  const clientId = env.CORNELLIAN_SHOPIFY_CLIENT_ID?.trim();
  const clientSecret = env.CORNELLIAN_SHOPIFY_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export const isShopifyConnected = (env: Env = process.env): boolean => shopifyCredentials(env) !== null;

/** A failure in words that are safe to show and store: never a token, never Shopify's raw reply. */
export class ShopifyError extends ValidationError {}

type Fetch = typeof fetch;

async function accessToken(credentials: Credentials, fetcher: Fetch): Promise<string> {
  if ('token' in credentials) return credentials.token;
  const response = await fetcher(`${HOST}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: credentials.clientId, client_secret: credentials.clientSecret }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (!response) throw new ShopifyError('Shopify did not answer. It will be tried again.');
  if (!response.ok) throw new ShopifyError('Shopify refused the sign-in. Check the app’s client ID and secret, and that the app is installed on the store.');
  const body = z.object({ access_token: z.string().min(1) }).safeParse(await response.json().catch(() => null));
  if (!body.success) throw new ShopifyError('Shopify’s sign-in reply could not be read.');
  return body.data.access_token;
}

const money = z.object({ shopMoney: z.object({ amount: z.string() }) });
const lineSchema = z.object({
  title: z.string(),
  variantTitle: z.string().nullable(),
  quantity: z.number(),
  currentQuantity: z.number(),
  originalTotalSet: money,
  discountAllocations: z.array(z.object({ allocatedAmountSet: money })),
  product: z.object({ legacyResourceId: z.coerce.string() }).nullable(),
});
const linesSchema = z.object({ pageInfo: z.object({ hasNextPage: z.boolean() }), nodes: z.array(lineSchema) });
const orderSchema = z.object({
  id: z.string(),
  legacyResourceId: z.coerce.string(),
  name: z.string(),
  email: z.string().nullable(),
  test: z.boolean(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  cancelledAt: z.coerce.date().nullable(),
  displayFinancialStatus: z.string().nullable(),
  totalPriceSet: money,
  totalRefundedSet: money,
  billingAddress: z.object({ name: z.string().nullable() }).nullable(),
  shippingAddress: z.object({ name: z.string().nullable() }).nullable(),
  lineItems: linesSchema,
});
const ordersReply = z.object({ orders: z.object({ pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }), nodes: z.array(orderSchema) }) });
const linesReply = z.object({ order: z.object({ lineItems: linesSchema }).nullable() });

const LINE_FIELDS = `pageInfo { hasNextPage } nodes {
  title variantTitle quantity currentQuantity
  originalTotalSet { shopMoney { amount } }
  discountAllocations { allocatedAmountSet { shopMoney { amount } } }
  product { legacyResourceId }
}`;
const ORDERS_QUERY = `query Orders($first: Int!, $after: String, $search: String!) {
  orders(first: $first, after: $after, query: $search, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id legacyResourceId name email test createdAt updatedAt cancelledAt displayFinancialStatus
      totalPriceSet { shopMoney { amount } }
      totalRefundedSet { shopMoney { amount } }
      billingAddress { name }
      shippingAddress { name }
      lineItems(first: 10) { ${LINE_FIELDS} }
    }
  }
}`;
const LINES_QUERY = `query OrderLines($id: ID!) { order(id: $id) { lineItems(first: 100) { ${LINE_FIELDS} } } }`;

const replyEnvelope = z.object({ data: z.unknown(), errors: z.array(z.object({ extensions: z.object({ code: z.string().optional() }).optional() })).optional() });

/** Shopify said "too many requests for now": what was read so far is kept, the rest waits. */
class Throttled extends Error {}

async function ask<T>(token: string, query: string, variables: Record<string, unknown>, schema: z.ZodType<T>, fetcher: Fetch): Promise<T> {
  if (!/^\s*query\b/.test(query)) throw new Error('The Shopify connection only reads.');
  const response = await fetcher(`${HOST}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (!response) throw new ShopifyError('Shopify did not answer. It will be tried again.');
  if (response.status === 429) throw new Throttled();
  if (response.status === 401 || response.status === 403) throw new ShopifyError('Shopify refused the access token. Check that the app is installed and the token is current.');
  if (!response.ok) throw new ShopifyError(`Shopify answered with an error (${response.status}). It will be tried again.`);
  const reply = replyEnvelope.safeParse(await response.json().catch(() => null));
  if (!reply.success) throw new ShopifyError('Shopify’s reply could not be read.');
  const codes = (reply.data.errors ?? []).map((e) => e.extensions?.code);
  if (codes.includes('THROTTLED')) throw new Throttled();
  if (codes.includes('ACCESS_DENIED')) throw new ShopifyError('The Shopify app is missing a permission. It needs read_orders, read_all_orders and read_products, and customer name and email.');
  if (codes.length) throw new ShopifyError('Shopify could not answer the question. It will be tried again.');
  const data = schema.safeParse(reply.data.data);
  if (!data.success) throw new ShopifyError('Shopify’s reply was not in the expected form.');
  return data.data;
}

const cents = (set: z.infer<typeof money>) => Math.round(Number(set.shopMoney.amount) * 100);

export function toSourceOrder(order: z.infer<typeof orderSchema>, lines: z.infer<typeof lineSchema>[]): SourceOrder {
  return {
    orderNumber: orderKey(order.name) ?? order.legacyResourceId,
    shopifyId: order.legacyResourceId,
    placedAt: order.createdAt,
    financialStatus: (order.displayFinancialStatus ?? 'paid').toLowerCase(),
    canceledAt: order.cancelledAt,
    totalCents: cents(order.totalPriceSet),
    refundedCents: cents(order.totalRefundedSet),
    lines: lines.map((l) =>
      makeLine({ title: l.title, variant: l.variantTitle, quantity: l.quantity, netCents: cents(l.originalTotalSet) - l.discountAllocations.reduce((sum, d) => sum + cents(d.allocatedAmountSet), 0), productId: l.product?.legacyResourceId }),
    ),
    currentQuantities: lines.map((l) => l.currentQuantity),
    buyerName: order.billingAddress?.name ?? order.shippingAddress?.name ?? null,
    buyerEmail: order.email?.toLowerCase() ?? null,
  };
}

export type ShopifyBatch = { orders: SourceOrder[]; /** Everything changed up to here has been read. */ syncedTo: Date | null; more: boolean; /** Why it stopped early, for the person to read. */ failure?: string };

/** Orders changed since a moment, oldest change first. What was read before a failure is kept, so the next run starts after it. */
export async function fetchOrders(since: Date, credentials: Credentials, fetcher: Fetch = fetch, maxPages = MAX_PAGES): Promise<ShopifyBatch> {
  const token = await accessToken(credentials, fetcher);
  const search = `updated_at:>='${since.toISOString()}'`;
  let batch: ShopifyBatch = { orders: [], syncedTo: null, more: false };
  let after: string | null = null;
  try {
    for (let page = 0; page < maxPages; page += 1) {
      const { orders }: z.infer<typeof ordersReply> = await ask(token, ORDERS_QUERY, { first: ORDERS_PER_PAGE, after, search }, ordersReply, fetcher);
      const read: SourceOrder[] = [];
      for (const node of orders.nodes) {
        if (node.test) continue;
        const lines = node.lineItems.pageInfo.hasNextPage ? ((await ask(token, LINES_QUERY, { id: node.id }, linesReply, fetcher)).order?.lineItems.nodes ?? node.lineItems.nodes) : node.lineItems.nodes;
        read.push(toSourceOrder(node, lines));
      }
      batch = { orders: [...batch.orders, ...read], syncedTo: orders.nodes.at(-1)?.updatedAt ?? batch.syncedTo, more: orders.pageInfo.hasNextPage };
      if (!orders.pageInfo.hasNextPage) break;
      after = orders.pageInfo.endCursor;
    }
  } catch (error) {
    const busy = error instanceof Throttled;
    if (!busy && !(error instanceof ShopifyError)) throw error;
    if (!batch.syncedTo) throw busy ? new ShopifyError('Shopify is busy. It will be tried again.') : error;
    return { ...batch, more: true, ...(busy ? {} : { failure: error.message }) };
  }
  return batch;
}

// ---- keeping the console up to date -----------------------------------------------------------------

/** The credentials are one store's, so no other business may ever read it, even with this module switched on. */
const isStoresOwnBusiness = (ctx: BusinessContext) => ctx.business.slug === 'corn';

async function syncRow(s: Scope) {
  const [row] = await s.db.select().from(cornImports).where(and(s.where(cornImports), eq(cornImports.kind, 'shopify'))).orderBy(desc(cornImports.createdAt)).limit(1);
  return row;
}

/** The first sync goes back far enough to compare this school year with the last one. */
export function firstSyncFrom(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear() - 2, 6, 1));
}

async function saveBatch(s: Scope, batch: ShopifyBatch, byName: string): Promise<{ changed: number; read: number }> {
  await lockImports(s);
  const before = await syncRow(s);
  const counts = await applyOrders(s, batch.orders, [], 'shopify');
  await matchWaitingResponses(s);
  const changed = counts.created + counts.updated;
  const longRead = batch.more || counts.rowsRead >= LONG_READ;
  // One row for the sync, refreshed only when something changed: it runs every 15 minutes, and a
  // "nothing new" entry each time would bury the activity log. After a long read the place it got to
  // is saved as well, so the next one starts from there.
  const values = { kind: 'shopify' as const, byName, ...counts, problems: batch.failure ? [{ row: 0, message: batch.failure }] : [], syncedTo: batch.syncedTo ?? before?.syncedTo ?? null };
  if (!before) await createRecord(s, importEntity, values);
  else if (changed || longRead || before.problems.length) await updateRecord(s, importEntity, before.id, values);
  return { changed, read: counts.rowsRead };
}

async function saveFailure(s: Scope, message: string, byName: string): Promise<void> {
  const before = await syncRow(s);
  const problems = [{ row: 0, message }];
  if (!before) await createRecord(s, importEntity, { kind: 'shopify', byName, problems });
  else if (before.problems[0]?.message !== message) await updateRecord(s, importEntity, before.id, { problems });
}

/** The scheduled sync (every 15 minutes), in Live only and only once Shopify is connected. */
export async function syncShopifyInScope(s: Scope, now: Date, fetcher: Fetch = fetch): Promise<string> {
  const credentials = shopifyCredentials();
  if (!isStoresOwnBusiness(s.ctx)) return 'not this business';
  if (s.ctx.environment !== 'live') return 'live only';
  if (!credentials) return 'not connected';
  const since = (await syncRow(s))?.syncedTo ?? firstSyncFrom(now);
  try {
    const { changed, read } = await saveBatch(s, await fetchOrders(since, credentials, fetcher, MAX_PAGES_SCHEDULED), 'Automatic');
    return `${read} read, ${changed} changed`;
  } catch (error) {
    if (!(error instanceof ShopifyError)) throw error;
    await saveFailure(s, error.message, 'Automatic');
    return 'failed';
  }
}

/** "Check Shopify now" on the Update data page. */
export async function syncShopifyNow(ctx: BusinessContext, fetcher: Fetch = fetch): Promise<{ changed: number; read: number; more: boolean }> {
  const credentials = shopifyCredentials();
  if (!isStoresOwnBusiness(ctx)) throw new ValidationError('This store belongs to the Cornellian.');
  if (ctx.environment !== 'live') throw new ValidationError('Shopify is only read in Live. Test mode has made-up orders.');
  if (!credentials) throw new ValidationError('Shopify is not connected yet.');
  const since = (await withScope(ctx, P.importsWrite, syncRow))?.syncedTo ?? firstSyncFrom(new Date());
  // Read from Shopify first, with no database transaction held open, then save in one go.
  const batch = await fetchOrders(since, credentials, fetcher);
  const saved = await withScope(ctx, P.importsWrite, (s) => saveBatch(s, batch, ctx.actor.name));
  return { ...saved, more: batch.more };
}
