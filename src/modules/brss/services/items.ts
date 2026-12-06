/** Items and the warehouse: finding items, their locations, and items with no location. */
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import { NotFoundError, ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { ARTICLE_STATUSES, ARTICLE_TYPES, WAREHOUSES } from '../constants';
import { articleEntity } from '../entities';
import { P } from '../permissions';
import { brssArticles, brssOrderArticles, brssOrders, type ArticleStatus, type ArticleType } from '../schema';
import { PAGE_SIZE, blankToNull, isUuid, likePattern, oneOf } from './common';
import { setLocationInScope, type LocationInput } from './crew';

export type ItemFilters = { q?: string; status?: string; type?: string; warehouse?: string; missing?: boolean; page?: number; limit?: number };

/** In our hands with no warehouse, section, row or pallet recorded (and no order-level location). */
export function missingLocationCondition(): SQL {
  return sql`${brssArticles.warehouse} is null and ${brssArticles.section} is null and ${brssArticles.row} is null and ${brssArticles.pallet} is null and ${brssArticles.status} in ('in_warehouse', 'stored', 'ready_for_delivery', 'on_truck_to_warehouse')
    and exists (select 1 from ${brssOrderArticles} oa join ${brssOrders} o on o.id = oa.order_id where oa.article_id = ${brssArticles.id} and oa.archived_at is null and o.archived_at is null and o.is_test = false and o.status in ('open', 'activated') and o.delivered_on is null and o.items_discarded_on is null and o.order_location is null)`;
}

export async function queryItems(s: Scope, f: ItemFilters) {
  const conditions: (SQL | undefined)[] = [s.where(brssArticles)];
  if (f.status && (ARTICLE_STATUSES as string[]).includes(f.status)) conditions.push(eq(brssArticles.status, f.status as ArticleStatus));
  if (f.type && (ARTICLE_TYPES as string[]).includes(f.type)) conditions.push(eq(brssArticles.type, f.type as ArticleType));
  if (f.warehouse && (WAREHOUSES as readonly string[]).includes(f.warehouse)) conditions.push(eq(brssArticles.warehouse, f.warehouse));
  if (f.missing) conditions.push(missingLocationCondition());
  const term = f.q?.trim();
  if (term) {
    const pattern = likePattern(term);
    conditions.push(or(ilike(brssArticles.articleNumber, pattern), ilike(brssArticles.description, pattern), ilike(sql`${customers.firstName} || ' ' || ${customers.lastName}`, pattern), sql`exists (select 1 from ${brssOrderArticles} oa join ${brssOrders} o on o.id = oa.order_id where oa.article_id = ${brssArticles.id} and o.order_number ilike ${pattern})`));
  }
  const where = and(...conditions);
  const limit = f.limit ?? PAGE_SIZE;
  const rows = await s.db
    .select({ article: brssArticles, firstName: customers.firstName, lastName: customers.lastName, orderNumber: sql<string | null>`(select o.order_number from ${brssOrderArticles} oa join ${brssOrders} o on o.id = oa.order_id where oa.article_id = ${brssArticles.id} and oa.archived_at is null order by o.order_date desc limit 1)`, orderId: sql<string | null>`(select o.id from ${brssOrderArticles} oa join ${brssOrders} o on o.id = oa.order_id where oa.article_id = ${brssArticles.id} and oa.archived_at is null order by o.order_date desc limit 1)` })
    .from(brssArticles)
    .leftJoin(customers, eq(customers.id, brssArticles.customerId))
    .where(where)
    .orderBy(desc(brssArticles.articleNumber))
    .limit(limit)
    .offset(((f.page ?? 1) - 1) * limit);
  const [count] = await s.db.select({ n: sql<number>`count(*)::int` }).from(brssArticles).leftJoin(customers, eq(customers.id, brssArticles.customerId)).where(where);
  return { rows, total: count?.n ?? 0 };
}

export function listItems(ctx: BusinessContext, f: ItemFilters) {
  return withScope(ctx, P.ordersRead, (s) => queryItems(s, f));
}

/** Crew lookup: find an item by its number to set its location (no customer details). */
export function findItemsByNumber(ctx: BusinessContext, q: string) {
  return withScope(ctx, P.itemsRead, async (s) => {
    const term = q.trim();
    if (term.length < 3) return [];
    return s.db.select().from(brssArticles).where(and(s.where(brssArticles), ilike(brssArticles.articleNumber, likePattern(term)))).orderBy(asc(brssArticles.articleNumber)).limit(25);
  });
}

export function getItem(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.ordersRead, async (s) => {
    if (!isUuid(id)) throw new NotFoundError();
    const [article] = await s.db.select().from(brssArticles).where(and(s.where(brssArticles), eq(brssArticles.id, id))).limit(1);
    if (!article) throw new NotFoundError();
    const orders = await s.db.select({ id: brssOrders.id, orderNumber: brssOrders.orderNumber, status: brssOrders.status, orderDate: brssOrders.orderDate, orderLocation: brssOrders.orderLocation, warehouseNotes: brssOrders.warehouseNotes }).from(brssOrderArticles).innerJoin(brssOrders, eq(brssOrders.id, brssOrderArticles.orderId)).where(and(s.where(brssOrderArticles), eq(brssOrderArticles.articleId, id))).orderBy(desc(brssOrders.orderDate));
    const [customer] = article.customerId ? await s.db.select().from(customers).where(and(s.where(customers, 'include'), eq(customers.id, article.customerId))).limit(1) : [];
    return { article, orders, customer: customer ?? null };
  });
}

/** Location (and status, description) of one item. Crew may do this for any item by number. */
export function updateItem(ctx: BusinessContext, id: string, raw: LocationInput & { status?: string; description?: string; setStatus?: boolean; setDescription?: boolean }) {
  return withScope(ctx, P.itemsWrite, async (s) => {
    if (!isUuid(id)) throw new NotFoundError();
    const [article] = await s.db.select().from(brssArticles).where(and(s.where(brssArticles), eq(brssArticles.id, id))).limit(1);
    if (!article) throw new NotFoundError();
    await setLocationInScope(s, article, raw);
    const patch: Record<string, unknown> = {};
    if (raw.setStatus && raw.status) patch.status = oneOf(raw.status, ARTICLE_STATUSES, 'a status');
    if (raw.setDescription) patch.description = blankToNull(raw.description, 200);
    if (Object.keys(patch).length > 0) await updateRecord(s, articleEntity, id, patch);
  });
}

/** One location for many items at once (a whole pallet). */
export function setLocationForMany(ctx: BusinessContext, ids: string[], raw: LocationInput) {
  return withScope(ctx, P.itemsWrite, async (s) => {
    const wanted = ids.filter(isUuid).slice(0, 200);
    if (wanted.length === 0) throw new ValidationError('Tick the items first.');
    const rows = await s.db.select().from(brssArticles).where(and(s.where(brssArticles), inArray(brssArticles.id, wanted)));
    for (const article of rows) await setLocationInScope(s, article, raw);
    return rows.length;
  });
}

/** Sets one status on every item of an order (the old "Master Article Status"). */
export function setOrderItemsStatus(ctx: BusinessContext, orderId: string, rawStatus: string) {
  return withScope(ctx, P.ordersWrite, async (s) => {
    const status = oneOf(rawStatus, ARTICLE_STATUSES, 'a status');
    const rows = await s.db.select({ id: brssArticles.id }).from(brssOrderArticles).innerJoin(brssArticles, eq(brssArticles.id, brssOrderArticles.articleId)).where(and(s.where(brssOrderArticles), eq(brssOrderArticles.orderId, orderId), isNull(brssArticles.archivedAt)));
    for (const row of rows) await updateRecord(s, articleEntity, row.id, { status });
    return rows.length;
  });
}

