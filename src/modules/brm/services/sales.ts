/** The money and the numbers: what was sold, what size, to which dorms, and how often it was on time. */
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { localDay } from '../../_shared/shop/days';
import { inPeriod, isPaid, keptCents, type Period } from '../../_shared/shop/money';
import { orderMoney } from '../../_shared/shop/read';
import type { ShopOrder } from '../../_shared/shop/tables';
import { packagesIn, sizeLabel } from '../rules';
import { brmOrders, brmPackages } from '../schema';

/** Orders with a fraud warning that still have a package to hand over. */
export async function riskyOrders(s: Scope): Promise<ShopOrder[]> {
  const open = s.db.select({ id: brmPackages.orderId }).from(brmPackages).where(and(s.where(brmPackages), inArray(brmPackages.status, ['expected', 'here', 'out']), eq(brmPackages.canceledInShopify, false), sql`${brmPackages.orderedAt} > now() - interval '14 days'`));
  return s.db.select().from(brmOrders).where(and(s.where(brmOrders), eq(brmOrders.risk, 'high'), isNull(brmOrders.canceledAt), inArray(brmOrders.id, open))).orderBy(desc(brmOrders.placedAt)).limit(20);
}

export type SizeRow = { label: string; packages: number; cents: number };

/** An order's kept money shared out over its packages by what each one cost. */
export function salesBySize(orders: Awaited<ReturnType<typeof orderMoney>>): SizeRow[] {
  const rows = new Map<string, SizeRow>();
  for (const order of orders.filter(isPaid)) {
    const packages = packagesIn(order);
    const price = packages.reduce((n, p) => n + p.priceCents, 0);
    for (const p of packages) {
      const label = sizeLabel(p.paidSize);
      const row = rows.get(label) ?? { label, packages: 0, cents: 0 };
      rows.set(label, { label, packages: row.packages + 1, cents: row.cents + (price ? (keptCents(order) * p.priceCents) / price : keptCents(order) / packages.length) });
    }
  }
  return [...rows.values()].sort((a, b) => b.cents - a.cents);
}

const within = (day: string, period: Period | null): boolean => !period || (day >= period.from && day <= period.to);

export type Delivered = { deliveredAt: Date | null; dueOn: string | null; tries: number };

/** Of the packages the app saw from shelf to door: how many got there by their promised day. A failed try moves that day, so it counts as late. */
export function onTime(rows: Delivered[], timeZone: string): { counted: number; kept: number } {
  const known = rows.filter((r) => r.deliveredAt && r.dueOn);
  return { counted: known.length, kept: known.filter((r) => !r.tries && localDay(r.deliveredAt!, timeZone) <= r.dueOn!).length };
}

export const deliveredIn = <T extends { deliveredAt: Date | null }>(rows: T[], period: Period | null, timeZone: string): T[] => rows.filter((r) => r.deliveredAt && within(localDay(r.deliveredAt, timeZone), period));

/** Where packages go, by the dorm on them, for a period of orders. */
export async function packagesByDorm(s: Scope, period: Period | null): Promise<{ label: string; value: number }[]> {
  const rows = await s.db.select({ building: brmPackages.building, orderedAt: brmPackages.orderedAt }).from(brmPackages).where(and(s.where(brmPackages), eq(brmPackages.canceledInShopify, false)));
  const zone = s.ctx.business.timeZone;
  const counts = new Map<string, number>();
  for (const r of rows) {
    const day = r.orderedAt ? localDay(r.orderedAt, zone) : null;
    if (!day || !within(day, period)) continue;
    const label = r.building ?? 'Dorm not known';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}

export { inPeriod, orderMoney };
