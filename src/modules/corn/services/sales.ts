/** The Sales page's numbers: read-only, from the copy of Shopify's orders. */
import { and, desc, gte, sql } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { addDays, localDay } from '../rules';
import { addUp, periodsFor, type PeriodKey } from '../sales';
import { cornOrders } from '../schema';

const RECENT = 15;

/** Orders from a day on, read a day early because days are cut in Ithaca time by addUp(). */
function ordersFrom(s: Scope, day: string) {
  return s.db
    .select({ placedAt: cornOrders.placedAt, financialStatus: cornOrders.financialStatus, canceledAt: cornOrders.canceledAt, refundedCents: cornOrders.refundedCents, lines: cornOrders.lines })
    .from(cornOrders)
    .where(and(s.where(cornOrders), gte(cornOrders.placedAt, new Date(`${addDays(day, -1)}T00:00:00Z`))));
}

/** What sold in the last so many days, today included. */
export async function salesLastDays(s: Scope, days: number, now: Date = new Date()) {
  const today = localDay(now, s.ctx.business.timeZone);
  const period = { from: addDays(today, 1 - days), to: today };
  const orders = await ordersFrom(s, period.from);
  return addUp(orders, period, s.ctx.business.timeZone);
}

export async function loadSales(s: Scope, key: PeriodKey, today: string) {
  const { current, previous } = periodsFor(key, today);
  const orders = await ordersFrom(s, previous.from);
  const recent = await s.db.select().from(cornOrders).where(s.where(cornOrders)).orderBy(desc(cornOrders.placedAt)).limit(RECENT);
  const [span] = await s.db.select({ first: sql<string | null>`min(${cornOrders.placedAt})`, count: sql<number>`count(*)::int` }).from(cornOrders).where(s.where(cornOrders));
  const timeZone = s.ctx.business.timeZone;
  return { current, previous, now: addUp(orders, current, timeZone), before: addUp(orders, previous, timeZone), recent, orderCount: span.count, firstOrderAt: span.first ? new Date(span.first) : null };
}
