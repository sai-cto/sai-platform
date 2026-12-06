/**
 * PERFORMANCE (managers): revenue and orders over a date range, by service and by order type.
 *
 * Every number is one SQL sum over the imported (or new) rows, BRSS's own data and mode only:
 *   - Collected: Charge payments by the day they were paid (New York time), minus refunds on them.
 *     $1 card checks (Authorize) and $0 records are not money. Matches Salesforce's own payment
 *     totals to the cent (docs/brss/migration-report.md).
 *   - Charged: orders by the day they were placed (test orders left out). Line charges by service
 *     add up to the orders' subtotal; subtotal + tax - discounts + tips = the orders' total.
 *   - Outstanding: what is still owed on those orders (not cancelled, with unpaid lines).
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import type { BusinessContext } from '@/core/tenancy/context';
import { TIME_ZONE } from '../constants';
import { P } from '../permissions';
import { bucketFor, bucketKeys, serviceOf, SERVICES, yearEarlier, type Bucket, type DayRange, type Service } from '../rules';
import { brssAppointments, brssCustomerProfiles, brssOrderItems, brssOrders, brssPayments, type AppointmentType, type LineKind, type OrderType } from '../schema';
import { today } from './common';

type Money = { cents: number; count: number };
export type Performance = {
  range: DayRange;
  bucket: Bucket;
  collected: { grossCents: number; refundedCents: number; netCents: number; payments: number; withoutOrderCents: number; withoutOrder: number };
  orders: { count: number; cancelled: number; subtotalCents: number; taxCents: number; discountCents: number; tipCents: number; totalCents: number; outstandingCents: number; outstandingOrders: number };
  services: Record<Service, Money>;
  orderTypes: { type: OrderType | null; count: number; totalCents: number }[];
  visits: Record<AppointmentType, number>;
  /** One row per bucket (day, month or year), empty buckets included. lastYearCents: the same period a year earlier. */
  series: { key: string; collectedCents: number; lastYearCents: number | null; services: Record<Service, number>; visits: Record<AppointmentType, number> }[];
  /** Where the customers of the orders placed came from (their Salesforce "Referrer"). */
  referrers: { referrer: string | null; orders: number; totalCents: number }[];
  /** Collected, by card brand (or how it was paid when there is no card). */
  cardBrands: { brand: string; cents: number; count: number }[];
  lastYear: { netCents: number; orders: number; totalCents: number } | null;
};

const n = (v: unknown) => Number(v ?? 0);
const zeroServices = () => Object.fromEntries(SERVICES.map((s) => [s, 0])) as Record<Service, number>;

/** Day of a payment, in New York (Salesforce's and the business's calendar). */
const paidDay = sql`(${brssPayments.paidAt} at time zone ${TIME_ZONE})::date`;

function inRange(day: SQL | typeof brssOrders.orderDate, r: DayRange): SQL | undefined {
  return and(r.from ? sql`${day} >= ${r.from}::date` : undefined, r.to ? sql`${day} <= ${r.to}::date` : undefined);
}
const bucketOf = (day: SQL | typeof brssOrders.orderDate, b: Bucket) => sql<string>`to_char(${day}, ${b === 'day' ? 'YYYY-MM-DD' : b === 'month' ? 'YYYY-MM' : 'YYYY'})`;

async function collected(s: Scope, r: DayRange) {
  const [row] = await s.db
    .select({
      gross: sql<string>`coalesce(sum(${brssPayments.amountCents}), 0)`,
      refunded: sql<string>`coalesce(sum(${brssPayments.refundedCents}), 0)`,
      count: sql<number>`count(*)::int`,
      withoutOrder: sql<string>`coalesce(sum(${brssPayments.amountCents}) filter (where ${brssPayments.orderId} is null), 0)`,
      withoutOrderCount: sql<number>`(count(*) filter (where ${brssPayments.orderId} is null))::int`,
    })
    .from(brssPayments)
    .where(and(s.where(brssPayments), eq(brssPayments.kind, 'charge'), inRange(paidDay, r)));
  return row;
}

const liveOrders = (s: Scope, r: DayRange) => and(s.where(brssOrders), eq(brssOrders.isTest, false), inRange(brssOrders.orderDate, r));

async function orderTotals(s: Scope, r: DayRange) {
  const [row] = await s.db
    .select({
      count: sql<number>`count(*)::int`,
      cancelled: sql<number>`(count(*) filter (where ${brssOrders.status} = 'cancelled'))::int`,
      subtotal: sql<string>`coalesce(sum(${brssOrders.subtotalCents}), 0)`,
      tax: sql<string>`coalesce(sum(${brssOrders.taxCents}), 0)`,
      discount: sql<string>`coalesce(sum(${brssOrders.discountCents}), 0)`,
      tip: sql<string>`coalesce(sum(${brssOrders.tipCents}), 0)`,
      total: sql<string>`coalesce(sum(${brssOrders.totalCents}), 0)`,
      outstanding: sql<string>`coalesce(sum(greatest(${brssOrders.totalCents} - ${brssOrders.paidCents}, 0)) filter (where ${brssOrders.unpaidItems} > 0 and ${brssOrders.status} <> 'cancelled'), 0)`,
      outstandingOrders: sql<number>`(count(*) filter (where ${brssOrders.unpaidItems} > 0 and ${brssOrders.status} <> 'cancelled' and ${brssOrders.totalCents} > ${brssOrders.paidCents}))::int`,
    })
    .from(brssOrders)
    .where(liveOrders(s, r));
  return row;
}

export function performance(ctx: BusinessContext, range: DayRange): Promise<Performance> {
  return withScope(ctx, P.reportsRead, async (s) => {
    const now = today();
    const [first] = await s.db.select({ day: sql<string | null>`min(${brssOrders.orderDate})::text`, last: sql<string | null>`max(${brssOrders.orderDate})::text` }).from(brssOrders).where(and(s.where(brssOrders), eq(brssOrders.isTest, false)));
    // Visits can be booked ahead (and a few predate the first order), so all time spans them too.
    const [visitSpan] = await s.db.select({ first: sql<string | null>`min(${brssAppointments.day})::text`, last: sql<string | null>`max(${brssAppointments.day})::text` }).from(brssAppointments).where(s.where(brssAppointments));
    const earliest = [first?.day, visitSpan?.first].filter((d): d is string => !!d).sort()[0] ?? null;
    const latest = [now, first?.last, visitSpan?.last].filter((d): d is string => !!d).sort().at(-1)!;
    const bucket = bucketFor(range, earliest, now);

    const [money, totals] = [await collected(s, range), await orderTotals(s, range)];

    // Line charges by kind, and by kind and period, on the orders placed in the range.
    const lineRows = await s.db
      .select({ kind: brssOrderItems.kind, key: bucketOf(brssOrders.orderDate, bucket), cents: sql<string>`sum(${brssOrderItems.totalCents})`, count: sql<number>`count(*)::int` })
      .from(brssOrderItems)
      .innerJoin(brssOrders, eq(brssOrders.id, brssOrderItems.orderId))
      .where(and(s.where(brssOrderItems), liveOrders(s, range)))
      .groupBy(brssOrderItems.kind, sql`2`);
    const services = Object.fromEntries(SERVICES.map((k) => [k, { cents: 0, count: 0 }])) as Record<Service, Money>;
    for (const row of lineRows) {
      const sv = services[serviceOf(row.kind as LineKind)];
      sv.cents += n(row.cents);
      sv.count += row.count;
    }

    const payRows = await s.db
      .select({ key: bucketOf(paidDay, bucket), cents: sql<string>`sum(${brssPayments.amountCents} - ${brssPayments.refundedCents})` })
      .from(brssPayments)
      .where(and(s.where(brssPayments), eq(brssPayments.kind, 'charge'), inRange(paidDay, range)))
      .groupBy(sql`1`);

    // An order with two types counts once under each (Storage + Ship to Home is both).
    const typeRows = new Map<OrderType | null, { count: number; totalCents: number }>();
    for (const o of await s.db.select({ types: brssOrders.types, total: brssOrders.totalCents }).from(brssOrders).where(liveOrders(s, range))) {
      for (const t of o.types.length ? o.types : [null]) {
        const row = typeRows.get(t) ?? { count: 0, totalCents: 0 };
        row.count += 1;
        row.totalCents += o.total;
        typeRows.set(t, row);
      }
    }

    const visitRows = await s.db
      .select({ type: brssAppointments.type, key: bucketOf(sql`${brssAppointments.day}`, bucket), count: sql<number>`count(*)::int` })
      .from(brssAppointments)
      // Salesforce left most finished visits "Confirmed", so: every visit that day that was not cancelled or a no-show.
      .where(and(s.where(brssAppointments), sql`${brssAppointments.status} not in ('cancelled', 'no_show')`, inRange(sql`${brssAppointments.day}`, range)))
      .groupBy(brssAppointments.type, sql`2`);

    const referrerRows = await s.db
      .select({ referrer: brssCustomerProfiles.referrer, orders: sql<number>`count(*)::int`, total: sql<string>`sum(${brssOrders.totalCents})` })
      .from(brssOrders)
      .leftJoin(brssCustomerProfiles, and(eq(brssCustomerProfiles.customerId, brssOrders.customerId), s.where(brssCustomerProfiles)))
      .where(liveOrders(s, range))
      .groupBy(brssCustomerProfiles.referrer);

    const brandRows = await s.db
      .select({ brand: sql<string>`coalesce(nullif(${brssPayments.cardBrand}, ''), initcap(${brssPayments.method}))`, cents: sql<string>`sum(${brssPayments.amountCents} - ${brssPayments.refundedCents})`, count: sql<number>`count(*)::int` })
      .from(brssPayments)
      .where(and(s.where(brssPayments), eq(brssPayments.kind, 'charge'), inRange(paidDay, range)))
      .groupBy(sql`1`);

    // The periods to draw: the whole range (all time: from the first order or visit to today or the last booking).
    const from = range.from ?? earliest ?? now;
    const to = range.to ?? latest;
    const keys = bucketKeys(bucket, from, to);
    const before = yearEarlier(range);
    const byKey = new Map(keys.map((key) => [key, { key, collectedCents: 0, lastYearCents: before ? 0 : null, services: zeroServices(), visits: { pickup: 0, delivery: 0, supplies: 0, packing: 0 } as Record<AppointmentType, number> }]));
    for (const row of payRows) {
      const b = byKey.get(row.key);
      if (b) b.collectedCents += n(row.cents);
    }
    for (const row of lineRows) {
      const b = byKey.get(row.key);
      if (b) b.services[serviceOf(row.kind as LineKind)] += n(row.cents);
    }
    for (const row of visitRows) {
      const b = byKey.get(row.key);
      if (b) b.visits[row.type] += row.count;
    }
    // The same periods a year earlier, filed under this year's period (2025-03 under 2026-03).
    if (before) {
      const rows = await s.db
        .select({ key: bucketOf(paidDay, bucket), cents: sql<string>`sum(${brssPayments.amountCents} - ${brssPayments.refundedCents})` })
        .from(brssPayments)
        .where(and(s.where(brssPayments), eq(brssPayments.kind, 'charge'), inRange(paidDay, before)))
        .groupBy(sql`1`);
      for (const row of rows) {
        const key = `${Number(row.key.slice(0, 4)) + 1}${row.key.slice(4)}`;
        const b = byKey.get(key) ?? (key.endsWith('-02-28') ? byKey.get(key.replace(/-28$/, '-29')) : undefined);
        if (b && b.lastYearCents !== null) b.lastYearCents += n(row.cents);
      }
    }

    const lastYear = before ? await (async () => {
      const [m, t] = [await collected(s, before), await orderTotals(s, before)];
      return { netCents: n(m.gross) - n(m.refunded), orders: t.count, totalCents: n(t.total) };
    })() : null;

    const visits = { pickup: 0, delivery: 0, supplies: 0, packing: 0 } as Record<AppointmentType, number>;
    for (const v of visitRows) visits[v.type] += v.count;

    return {
      range,
      bucket,
      collected: { grossCents: n(money.gross), refundedCents: n(money.refunded), netCents: n(money.gross) - n(money.refunded), payments: money.count, withoutOrderCents: n(money.withoutOrder), withoutOrder: money.withoutOrderCount },
      orders: {
        count: totals.count,
        cancelled: totals.cancelled,
        subtotalCents: n(totals.subtotal),
        taxCents: n(totals.tax),
        discountCents: n(totals.discount),
        tipCents: n(totals.tip),
        totalCents: n(totals.total),
        outstandingCents: n(totals.outstanding),
        outstandingOrders: totals.outstandingOrders,
      },
      services,
      orderTypes: [...typeRows].map(([type, r]) => ({ type, ...r })).sort((a, b) => b.totalCents - a.totalCents),
      visits,
      series: [...byKey.values()],
      referrers: referrerRows.map((r) => ({ referrer: r.referrer, orders: r.orders, totalCents: n(r.total) })).sort((a, b) => b.orders - a.orders),
      cardBrands: brandRows.map((r) => ({ brand: r.brand, cents: n(r.cents), count: r.count })).sort((a, b) => b.cents - a.cents),
      lastYear,
    };
  });
}
