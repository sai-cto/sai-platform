/**
 * The connection to a business's Shopify store: READ ONLY. It asks the Admin API for orders and
 * customers and nothing else. There is no code here that changes anything in Shopify, and `ask()`
 * refuses any request that is not a plain query.
 *
 * Each store is switched on by its own environment variables (never the code, the settings or the
 * database), where PREFIX is the module's, e.g. CBB:
 *   PREFIX_SHOPIFY_CLIENT_ID + PREFIX_SHOPIFY_CLIENT_SECRET   an app made in Shopify's Dev Dashboard, or
 *   PREFIX_SHOPIFY_ADMIN_TOKEN                                an existing custom app's token.
 * PREFIX_SHOPIFY_STORE overrides the store's address (the part before .myshopify.com).
 */
import { z } from 'zod';
import { ValidationError } from '@/core/errors';
import type { CheckedOrder } from './money';
import { orderKey } from './text';
import type { RiskLevel, ShopLine, SourceCustomer, SourceOrder } from './types';

const API_VERSION = '2026-10';
const TIMEOUT_MS = 15_000;
/** Small pages keep each request under Shopify's cost limit. */
const ORDERS_PER_PAGE = 10;
const CUSTOMERS_PER_PAGE = 100;
const CHECK_PER_PAGE = 250;
const MAX_CHECK_PAGES = 40;

export type Env = Record<string, string | undefined>;
export type Fetch = typeof fetch;
export type ShopAddressBook = { envPrefix: string; defaultStore: string };
type Credentials = { token: string } | { clientId: string; clientSecret: string };
export type Connection = { host: string; credentials: Credentials };

/** The store's connection, or null when it is not set up. */
export function connectionFor(shop: ShopAddressBook, env: Env = process.env): Connection | null {
  const value = (name: string) => env[`${shop.envPrefix}_SHOPIFY_${name}`]?.trim() || undefined;
  const store = value('STORE') ?? shop.defaultStore;
  // The credentials only ever go to a Shopify address.
  if (!/^[a-z0-9][a-z0-9-]*$/.test(store)) return null;
  const host = `https://${store}.myshopify.com`;
  const token = value('ADMIN_TOKEN');
  if (token) return { host, credentials: { token } };
  const clientId = value('CLIENT_ID');
  const clientSecret = value('CLIENT_SECRET');
  return clientId && clientSecret ? { host, credentials: { clientId, clientSecret } } : null;
}

/** A failure in words that are safe to show and store: never a token, never Shopify's raw reply. */
export class ShopifyError extends ValidationError {}
/** Shopify said "too many requests for now": what was read so far is kept, the rest waits. */
class Throttled extends Error {}

async function accessToken({ host, credentials }: Connection, fetcher: Fetch): Promise<string> {
  if ('token' in credentials) return credentials.token;
  const response = await fetcher(`${host}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: credentials.clientId, client_secret: credentials.clientSecret }),
    // The secret goes to Shopify's own address and never follows a redirect elsewhere.
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (!response) throw new ShopifyError('Shopify did not answer. It will be tried again.');
  if (!response.ok) throw new ShopifyError('Shopify refused the sign-in. The tech team should check the app’s client ID and secret, and that the app is installed on this store.');
  const body = z.object({ access_token: z.string().min(1) }).safeParse(await response.json().catch(() => null));
  if (!body.success) throw new ShopifyError('Shopify’s sign-in reply could not be read.');
  return body.data.access_token;
}

// ---- what is asked for ---------------------------------------------------------------------------

const money = z.object({ shopMoney: z.object({ amount: z.string() }) });
const text = z.string().nullable();
const pageInfo = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() });
const lineSchema = z.object({
  id: z.string(),
  title: z.string(),
  variantTitle: text,
  quantity: z.number(),
  currentQuantity: z.number(),
  originalTotalSet: money,
  discountAllocations: z.array(z.object({ allocatedAmountSet: money })),
  customAttributes: z.array(z.object({ key: z.string(), value: text })),
});
const linesSchema = z.object({ pageInfo: z.object({ hasNextPage: z.boolean() }), nodes: z.array(lineSchema) });
const customerSchema = z.object({
  legacyResourceId: z.coerce.string(),
  firstName: text,
  lastName: text,
  note: text,
  defaultEmailAddress: z.object({ emailAddress: text }).nullable(),
  defaultPhoneNumber: z.object({ phoneNumber: text }).nullable(),
});
const addressSchema = z.object({ name: text, company: text, address1: text, address2: text, city: text, provinceCode: text, zip: text, phone: text });
const orderSchema = z.object({
  id: z.string(),
  legacyResourceId: z.coerce.string(),
  name: z.string(),
  email: text,
  phone: text,
  test: z.boolean(),
  note: text,
  tags: z.array(z.string()),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  cancelledAt: z.coerce.date().nullable(),
  displayFinancialStatus: text,
  displayFulfillmentStatus: text,
  totalPriceSet: money,
  totalRefundedSet: money,
  totalDiscountsSet: money.nullable(),
  totalShippingPriceSet: money,
  totalTaxSet: money.nullable(),
  customer: customerSchema.nullable(),
  billingAddress: z.object({ name: text }).nullable(),
  shippingAddress: addressSchema.nullable(),
  shippingLine: z.object({ title: text }).nullable(),
  risk: z.object({ assessments: z.array(z.object({ riskLevel: z.string() })) }),
  fulfillments: z.array(z.object({ createdAt: z.coerce.date() })),
  lineItems: linesSchema,
});
const ordersReply = z.object({ orders: z.object({ pageInfo, nodes: z.array(orderSchema) }) });
const linesReply = z.object({ order: z.object({ lineItems: linesSchema }).nullable() });
const customersReply = z.object({ customers: z.object({ pageInfo, nodes: z.array(customerSchema.extend({ updatedAt: z.coerce.date() })) }) });
const checkReply = z.object({ orders: z.object({ pageInfo, nodes: z.array(z.object({ name: z.string(), legacyResourceId: z.coerce.string(), test: z.boolean(), totalPriceSet: money, totalRefundedSet: money })) }) });
const countReply = z.object({ customersCount: z.object({ count: z.number() }).nullable(), currentAppInstallation: z.object({ accessScopes: z.array(z.object({ handle: z.string() })) }) });

const CUSTOMER_FIELDS = 'legacyResourceId firstName lastName note defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber }';
const MONEY_FIELDS = '{ shopMoney { amount } }';
const LINE_FIELDS = `pageInfo { hasNextPage } nodes {
  id title variantTitle quantity currentQuantity
  originalTotalSet ${MONEY_FIELDS}
  discountAllocations { allocatedAmountSet ${MONEY_FIELDS} }
  customAttributes { key value }
}`;
const ORDERS_QUERY = `query Orders($first: Int!, $after: String, $search: String) {
  orders(first: $first, after: $after, query: $search, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id legacyResourceId name email phone test note tags createdAt updatedAt cancelledAt displayFinancialStatus displayFulfillmentStatus
      totalPriceSet ${MONEY_FIELDS} totalRefundedSet ${MONEY_FIELDS} totalDiscountsSet ${MONEY_FIELDS} totalShippingPriceSet ${MONEY_FIELDS} totalTaxSet ${MONEY_FIELDS}
      customer { ${CUSTOMER_FIELDS} }
      billingAddress { name }
      shippingAddress { name company address1 address2 city provinceCode zip phone }
      shippingLine { title }
      risk { assessments { riskLevel } }
      fulfillments(first: 5) { createdAt }
      lineItems(first: 10) { ${LINE_FIELDS} }
    }
  }
}`;
const LINES_QUERY = `query OrderLines($id: ID!) { order(id: $id) { lineItems(first: 100) { ${LINE_FIELDS} } } }`;
const CUSTOMERS_QUERY = `query Customers($first: Int!, $after: String, $search: String) {
  customers(first: $first, after: $after, query: $search, sortKey: UPDATED_AT) { pageInfo { hasNextPage endCursor } nodes { updatedAt ${CUSTOMER_FIELDS} } }
}`;
const CHECK_QUERY = `query Check($first: Int!, $after: String) {
  orders(first: $first, after: $after, sortKey: CREATED_AT) { pageInfo { hasNextPage endCursor } nodes { name legacyResourceId test totalPriceSet ${MONEY_FIELDS} totalRefundedSet ${MONEY_FIELDS} } }
}`;
const COUNT_QUERY = 'query Counts { customersCount { count } currentAppInstallation { accessScopes { handle } } }';

const replyEnvelope = z.object({ data: z.unknown(), errors: z.array(z.object({ extensions: z.object({ code: z.string().optional() }).optional() })).optional() });

type Session = { host: string; token: string; fetcher: Fetch };

async function open(connection: Connection, fetcher: Fetch): Promise<Session> {
  return { host: connection.host, token: await accessToken(connection, fetcher), fetcher };
}

async function ask<T>({ host, token, fetcher }: Session, query: string, variables: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
  if (!/^\s*query\b/.test(query)) throw new Error('The Shopify connection only reads.');
  const response = await fetcher(`${host}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables }),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (!response) throw new ShopifyError('Shopify did not answer. It will be tried again.');
  if (response.status === 429) throw new Throttled();
  if (response.status === 401 || response.status === 403) throw new ShopifyError('Shopify refused the access token. The tech team should check that the app is installed and the token is current.');
  if (!response.ok) throw new ShopifyError(`Shopify answered with an error (${response.status}). It will be tried again.`);
  const reply = replyEnvelope.safeParse(await response.json().catch(() => null));
  if (!reply.success) throw new ShopifyError('Shopify’s reply could not be read.');
  const codes = (reply.data.errors ?? []).map((e) => e.extensions?.code);
  if (codes.includes('THROTTLED')) throw new Throttled();
  if (codes.includes('ACCESS_DENIED')) throw new ShopifyError('The Shopify app is missing a permission. It needs read_orders, read_all_orders and read_customers, and access to customer names, emails, phones and addresses.');
  if (codes.length) throw new ShopifyError('Shopify could not answer the question. It will be tried again.');
  const data = schema.safeParse(reply.data.data);
  if (!data.success) throw new ShopifyError('Shopify’s reply was not in the expected form.');
  return data.data;
}

// ---- turning replies into our own shapes ----------------------------------------------------------

const cents = (set: z.infer<typeof money> | null): number => Math.round(Number(set?.shopMoney.amount ?? 0) * 100);
const clean = (value: string | null | undefined): string | null => value?.trim() || null;

const RISK_ORDER: RiskLevel[] = ['low', 'medium', 'high'];
function worstRisk(levels: string[]): RiskLevel | null {
  const known = levels.map((l) => RISK_ORDER.indexOf(l.toLowerCase() as RiskLevel)).filter((at) => at >= 0);
  return known.length ? RISK_ORDER[Math.max(...known)] : null;
}

const toCustomer = (c: z.infer<typeof customerSchema>): SourceCustomer => ({
  shopifyId: c.legacyResourceId,
  firstName: c.firstName?.trim() ?? '',
  lastName: c.lastName?.trim() ?? '',
  email: clean(c.defaultEmailAddress?.emailAddress)?.toLowerCase() ?? null,
  phone: clean(c.defaultPhoneNumber?.phoneNumber),
  note: clean(c.note),
});

const toLine = (l: z.infer<typeof lineSchema>): ShopLine => ({
  lineId: l.id.split('/').at(-1) ?? null,
  title: l.title,
  variant: l.variantTitle && l.variantTitle !== 'Default Title' ? l.variantTitle : null,
  quantity: l.quantity,
  currentQuantity: l.currentQuantity,
  netCents: cents(l.originalTotalSet) - l.discountAllocations.reduce((sum, d) => sum + cents(d.allocatedAmountSet), 0),
  properties: l.customAttributes.map((a) => ({ key: a.key, value: a.value?.trim() ?? '' })).filter((a) => a.value),
});

export function toSourceOrder(order: z.infer<typeof orderSchema>, lines: z.infer<typeof lineSchema>[]): SourceOrder {
  const customer = order.customer ? toCustomer(order.customer) : null;
  const ship = order.shippingAddress;
  return {
    orderNumber: orderKey(order.name) ?? order.legacyResourceId,
    shopifyId: order.legacyResourceId,
    placedAt: order.createdAt,
    financialStatus: (order.displayFinancialStatus ?? 'paid').toLowerCase(),
    fulfillmentStatus: (order.displayFulfillmentStatus ?? 'unfulfilled').toLowerCase(),
    fulfilledAt: order.fulfillments[0]?.createdAt ?? null,
    canceledAt: order.cancelledAt,
    discountCents: cents(order.totalDiscountsSet),
    shippingCents: cents(order.totalShippingPriceSet),
    taxCents: cents(order.totalTaxSet),
    totalCents: cents(order.totalPriceSet),
    refundedCents: cents(order.totalRefundedSet),
    customer,
    buyerName: clean(`${customer?.firstName ?? ''} ${customer?.lastName ?? ''}`) ?? clean(order.billingAddress?.name) ?? clean(ship?.name),
    buyerEmail: clean(order.email)?.toLowerCase() ?? customer?.email ?? null,
    buyerPhone: clean(order.phone) ?? clean(ship?.phone) ?? customer?.phone ?? null,
    shipTo: ship ? { name: clean(ship.name), company: clean(ship.company), address1: clean(ship.address1), address2: clean(ship.address2), city: clean(ship.city), province: clean(ship.provinceCode), zip: clean(ship.zip), phone: clean(ship.phone) } : null,
    shippingMethod: clean(order.shippingLine?.title),
    note: clean(order.note),
    tags: order.tags,
    risk: worstRisk(order.risk.assessments.map((a) => a.riskLevel)),
    lines: lines.map(toLine),
  };
}

/** `syncedTo`: everything changed up to here has been read. `failure`: why it stopped early, for a person to read. */
export type Batch<T> = { rows: T[]; syncedTo: Date | null; more: boolean; failure?: string };

type PageOf<T> = { rows: T[]; lastChange: Date | null; next: string | null };

/** Reads pages until the end or `maxPages`. What was read before a failure is kept, so the next run starts after it. */
async function readPages<T>(maxPages: number, readPage: (after: string | null) => Promise<PageOf<T>>): Promise<Batch<T>> {
  let batch: Batch<T> = { rows: [], syncedTo: null, more: false };
  let after: string | null = null;
  try {
    for (let page = 0; page < maxPages; page += 1) {
      const read: PageOf<T> = await readPage(after);
      batch = { rows: [...batch.rows, ...read.rows], syncedTo: read.lastChange ?? batch.syncedTo, more: read.next !== null };
      if (read.next === null) break;
      after = read.next;
    }
  } catch (error) {
    const busy = error instanceof Throttled;
    if (!busy && !(error instanceof ShopifyError)) throw error;
    if (!batch.syncedTo) throw busy ? new ShopifyError('Shopify is busy. It will be tried again.') : error;
    return { ...batch, more: true, ...(busy ? {} : { failure: error.message }) };
  }
  return batch;
}

const changedSince = (since: Date | null): string | null => (since ? `updated_at:>='${since.toISOString()}'` : null);
const nextOf = (info: z.infer<typeof pageInfo>): string | null => (info.hasNextPage ? info.endCursor : null);

/** Orders changed since a moment (null: every order there is), oldest change first. */
export async function fetchOrders(connection: Connection, since: Date | null, maxPages: number, fetcher: Fetch = fetch): Promise<Batch<SourceOrder>> {
  const session = await open(connection, fetcher);
  return readPages(maxPages, async (after) => {
    const { orders } = await ask(session, ORDERS_QUERY, { first: ORDERS_PER_PAGE, after, search: changedSince(since) }, ordersReply);
    const rows: SourceOrder[] = [];
    for (const node of orders.nodes) {
      if (node.test) continue;
      const lines = node.lineItems.pageInfo.hasNextPage ? ((await ask(session, LINES_QUERY, { id: node.id }, linesReply)).order?.lineItems.nodes ?? node.lineItems.nodes) : node.lineItems.nodes;
      rows.push(toSourceOrder(node, lines));
    }
    return { rows, lastChange: orders.nodes.at(-1)?.updatedAt ?? null, next: nextOf(orders.pageInfo) };
  });
}

/** Customers changed since a moment (null: every customer, those who never ordered included). */
export async function fetchCustomers(connection: Connection, since: Date | null, maxPages: number, fetcher: Fetch = fetch): Promise<Batch<SourceCustomer>> {
  const session = await open(connection, fetcher);
  return readPages(maxPages, async (after) => {
    const { customers } = await ask(session, CUSTOMERS_QUERY, { first: CUSTOMERS_PER_PAGE, after, search: changedSince(since) }, customersReply);
    return { rows: customers.nodes.map(toCustomer), lastChange: customers.nodes.at(-1)?.updatedAt ?? null, next: nextOf(customers.pageInfo) };
  });
}

/** Shopify's own list of orders and money, read fresh, for a side-by-side check. */
export async function fetchForCheck(connection: Connection, fetcher: Fetch = fetch): Promise<{ orders: CheckedOrder[]; customers: number; seesAllOrders: boolean }> {
  const session = await open(connection, fetcher);
  try {
    const counts = await ask(session, COUNT_QUERY, {}, countReply);
    const scopes = counts.currentAppInstallation.accessScopes.map((scope) => scope.handle);
    let orders: CheckedOrder[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_CHECK_PAGES; page += 1) {
      const reply: z.infer<typeof checkReply> = await ask(session, CHECK_QUERY, { first: CHECK_PER_PAGE, after }, checkReply);
      orders = [...orders, ...reply.orders.nodes.filter((o) => !o.test).map((o) => ({ orderNumber: orderKey(o.name) ?? o.legacyResourceId, totalCents: cents(o.totalPriceSet), refundedCents: cents(o.totalRefundedSet) }))];
      after = nextOf(reply.orders.pageInfo);
      if (!after) return { orders, customers: counts.customersCount?.count ?? 0, seesAllOrders: scopes.includes('read_all_orders') };
    }
    throw new ShopifyError('This store has more orders than the check can read at once.');
  } catch (error) {
    if (error instanceof Throttled) throw new ShopifyError('Shopify is busy. Try again in a minute.');
    throw error;
  }
}
