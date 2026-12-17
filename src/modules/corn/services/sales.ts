/** The Sales page's numbers: read-only, from the copy of Shopify's orders. */
import { and, desc, gte, sql } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { addDays } from '../rules';
import { addUp, periodsFor, type PeriodKey } from '../sales';
import { cornOrders } from '../schema';

const RECENT = 15;

export async function loadSales(s: Scope, key: PeriodKey, today: string) {
  const { current, previous } = periodsFor(key, today);
  const orders = await s.db
    .select({ placedAt: cornOrders.placedAt, financialStatus: cornOrders.financialStatus, canceledAt: cornOrders.canceledAt, refundedCents: cornOrders.refundedCents, lines: cornOrders.lines })
    .from(cornOrders)
    // A day early, because days are cut in Ithaca time below.
    .where(and(s.where(cornOrders), gte(cornOrders.placedAt, new Date(`${addDays(previous.from, -1)}T00:00:00Z`))));
  const recent = await s.db.select().from(cornOrders).where(s.where(cornOrders)).orderBy(desc(cornOrders.placedAt)).limit(RECENT);
  const [span] = await s.db.select({ first: sql<string | null>`min(${cornOrders.placedAt})`, count: sql<number>`count(*)::int` }).from(cornOrders).where(s.where(cornOrders));
  const timeZone = s.ctx.business.timeZone;
  return { current, previous, now: addUp(orders, current, timeZone), before: addUp(orders, previous, timeZone), recent, orderCount: span.count, firstOrderAt: span.first ? new Date(span.first) : null };
}
