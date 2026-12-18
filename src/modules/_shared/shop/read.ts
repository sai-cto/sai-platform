/** Reading the copied orders and the customers behind them: lists, one customer, and the CSV export. */
import { and, desc, eq, ilike, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import { NotFoundError } from '@/core/errors';
import { csvText, logListExport } from '@/core/records/export';
import type { StaffExport } from '@/core/modules/contract';
import { isUuid } from '@/core/ids';
import { PAGE_SIZE } from '../kit/services';
import { localDay } from './days';
import { UNPAID_STATUSES, WAITING_STATUSES, keptCents } from './money';
import type { ShopOrder, ShopOrdersTable } from './tables';
import { containsPattern, words } from './text';

export const ORDER_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'refunded', label: 'Refunded' },
  { key: 'risk', label: 'Fraud warning' },
] as const;
export type OrderFilter = (typeof ORDER_FILTERS)[number]['key'];
export const orderFilter = (text: string | undefined): OrderFilter => ORDER_FILTERS.find((f) => f.key === text)?.key ?? 'all';

function orderWhere(s: Scope, t: ShopOrdersTable, query: string, filter: OrderFilter): SQL | undefined {
  const like = containsPattern(query.replace(/^#/, ''));
  const parts: (SQL | undefined)[] = [s.where(t)];
  if (query.trim()) parts.push(or(ilike(t.orderNumber, like), ilike(t.buyerName, like), ilike(t.buyerEmail, like), ilike(t.buyerPhone, like), sql`${t.lines}::text ilike ${like}`));
  if (filter === 'refunded') parts.push(or(sql`${t.refundedCents} > 0`, isNotNull(t.canceledAt)));
  if (filter === 'risk') parts.push(inArray(t.risk, ['medium', 'high']));
  return and(...parts);
}

export async function listOrders(s: Scope, t: ShopOrdersTable, options: { query?: string; filter?: OrderFilter; page?: number; limit?: number }): Promise<{ rows: ShopOrder[]; total: number }> {
  const where = orderWhere(s, t, options.query ?? '', options.filter ?? 'all');
  const limit = options.limit ?? PAGE_SIZE;
  const rows = await s.db.select().from(t).where(where).orderBy(desc(t.placedAt), desc(t.orderNumber)).limit(limit).offset(((options.page ?? 1) - 1) * limit);
  const [{ n }] = await s.db.select({ n: sql<number>`count(*)::int` }).from(t).where(where);
  return { rows, total: n };
}

/** Orders Shopify has no money for yet. They are not work until they are paid, so somebody should see them. */
export const unpaidOrders = (s: Scope, t: ShopOrdersTable): Promise<ShopOrder[]> =>
  s.db.select().from(t).where(and(s.where(t), isNull(t.canceledAt), inArray(t.financialStatus, [...WAITING_STATUSES]))).orderBy(desc(t.placedAt)).limit(20);

/** Just the money of every order, for adding up. */
export const orderMoney = (s: Scope, t: ShopOrdersTable) =>
  s.db.select({ id: t.id, orderNumber: t.orderNumber, placedAt: t.placedAt, financialStatus: t.financialStatus, canceledAt: t.canceledAt, totalCents: t.totalCents, refundedCents: t.refundedCents, discountCents: t.discountCents, lines: t.lines }).from(t).where(s.where(t));

export async function getOrder(s: Scope, t: ShopOrdersTable, id: string): Promise<ShopOrder> {
  const [row] = isUuid(id) ? await s.db.select().from(t).where(and(s.where(t, 'include'), eq(t.id, id))).limit(1) : [];
  if (!row) throw new NotFoundError('That order was not found.');
  return row;
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

export async function exportOrders(s: Scope, t: ShopOrdersTable, entityType: string, filename: string, options: { query?: string; filter?: OrderFilter }): Promise<StaffExport> {
  const { rows } = await listOrders(s, t, { ...options, limit: 5000 });
  const header = ['Order', 'Date', 'Buyer', 'Email', 'Phone', 'Items', 'Discount', 'Total', 'Refunded', 'Kept', 'Payment', 'Fraud warning'];
  const body = rows.map((o) => [`#${o.orderNumber}`, localDay(o.placedAt, s.ctx.business.timeZone), o.buyerName, o.buyerEmail, o.buyerPhone, o.lines.map((l) => `${l.quantity} × ${l.title}${l.variant ? `, ${l.variant}` : ''}`).join('; '), dollars(o.discountCents), dollars(o.totalCents), dollars(o.refundedCents), dollars(keptCents(o)), words(o.financialStatus), o.risk && o.risk !== 'low' ? words(o.risk) : '']);
  await logListExport(s, { entityType, list: 'orders', label: 'orders', filters: { search: options.query || null, show: options.filter ?? null }, rows: rows.length });
  return { filename, csv: csvText(header, body), rows: rows.length };
}

// ---- customers -------------------------------------------------------------------------------------

export const CUSTOMER_FILTERS = [
  { key: 'ordered', label: 'Ordered' },
  { key: 'repeat', label: 'More than once' },
  { key: 'never', label: 'Never ordered' },
  { key: 'all', label: 'Everyone' },
] as const;
export type CustomerFilter = (typeof CUSTOMER_FILTERS)[number]['key'];
export const customerFilter = (text: string | undefined): CustomerFilter => CUSTOMER_FILTERS.find((f) => f.key === text)?.key ?? 'ordered';

export type Customer = typeof customers.$inferSelect;
export type CustomerRow = { customer: Customer; orders: number; keptCents: number; lastOrderAt: Date | null };

export const nameOf = (c: Pick<Customer, 'firstName' | 'lastName' | 'organizationName' | 'email' | 'phone'>): string => `${c.firstName ?? ''} ${c.lastName ?? ''}`.trim() || c.organizationName || c.email || c.phone || 'No name';

export async function listCustomers(s: Scope, t: ShopOrdersTable, options: { query?: string; filter?: CustomerFilter; page?: number; limit?: number }): Promise<{ rows: CustomerRow[]; total: number }> {
  const limit = options.limit ?? PAGE_SIZE;
  const bought = s.db
    .select({
      customerId: t.customerId,
      orders: sql<number>`count(*)::int`.as('order_count'),
      kept: sql<number>`coalesce(sum(case when ${t.financialStatus} in (${sql.join(UNPAID_STATUSES.map((u) => sql`${u}`), sql`, `)}) then 0 else ${t.totalCents} - ${t.refundedCents} end), 0)::int`.as('kept_cents'),
      lastOrderAt: sql<string | null>`max(${t.placedAt})`.as('last_order_at'),
    })
    .from(t)
    .where(s.where(t))
    .groupBy(t.customerId)
    .as('bought');
  const query = options.query?.trim() ?? '';
  const like = containsPattern(query);
  const filter = options.filter ?? 'all';
  const where = and(
    s.where(customers),
    query ? or(ilike(customers.email, like), ilike(customers.phone, like), ilike(customers.organizationName, like), sql`concat_ws(' ', ${customers.firstName}, ${customers.lastName}) ilike ${like}`) : undefined,
    filter === 'ordered' ? isNotNull(bought.customerId) : filter === 'never' ? isNull(bought.customerId) : filter === 'repeat' ? sql`${bought.orders} > 1` : undefined,
  );
  const rows = await s.db.select({ customer: customers, orders: bought.orders, kept: bought.kept, lastOrderAt: bought.lastOrderAt }).from(customers).leftJoin(bought, eq(bought.customerId, customers.id)).where(where).orderBy(sql`${bought.lastOrderAt} desc nulls last`, desc(customers.createdAt), customers.id).limit(limit).offset(((options.page ?? 1) - 1) * limit);
  const [{ n }] = await s.db.select({ n: sql<number>`count(*)::int` }).from(customers).leftJoin(bought, eq(bought.customerId, customers.id)).where(where);
  return { rows: rows.map((r) => ({ customer: r.customer, orders: r.orders ?? 0, keptCents: r.kept ?? 0, lastOrderAt: r.lastOrderAt ? new Date(r.lastOrderAt) : null })), total: n };
}

export async function getCustomer(s: Scope, t: ShopOrdersTable, id: string): Promise<{ customer: Customer; orders: ShopOrder[] }> {
  const [customer] = isUuid(id) ? await s.db.select().from(customers).where(and(s.where(customers, 'include'), eq(customers.id, id))).limit(1) : [];
  if (!customer) throw new NotFoundError('That customer was not found.');
  const orders = await s.db.select().from(t).where(and(s.where(t), eq(t.customerId, id))).orderBy(desc(t.placedAt)).limit(200);
  return { customer, orders };
}

export async function exportCustomers(s: Scope, t: ShopOrdersTable, filename: string, options: { query?: string; filter?: CustomerFilter }): Promise<StaffExport> {
  const { rows } = await listCustomers(s, t, { ...options, limit: 5000 });
  const body = rows.map((r) => [nameOf(r.customer), r.customer.email, r.customer.phone, r.orders, dollars(r.keptCents), r.lastOrderAt ? localDay(r.lastOrderAt, s.ctx.business.timeZone) : '']);
  await logListExport(s, { entityType: 'core.customer', list: 'customers', label: 'customers', filters: { search: options.query || null, show: options.filter ?? null }, rows: rows.length });
  return { filename, csv: csvText(['Customer', 'Email', 'Phone', 'Orders', 'Spent', 'Last order'], body), rows: rows.length };
}
