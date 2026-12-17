/**
 * Adding up Shopify orders, with no database code (sales.test.ts). Sales are what buyers paid for
 * each product after discounts, before tax and shipping. Cancelled, fully refunded and unpaid
 * orders are left out; partial refunds are shown on their own line, because Shopify records them on
 * the order and not always on a product.
 */
import { isSold } from './import-parse';
import { localDay, yearEarlier } from './rules';
import type { OrderLine, ProductKind } from './types';

export type SaleOrder = { placedAt: Date; financialStatus: string; canceledAt: Date | null; refundedCents: number; lines: OrderLine[] };
export type Amount = { units: number; cents: number };
export type Period = { from: string; to: string };

export const PERIODS = [
  { key: 'year', label: 'Calendar year' },
  { key: 'school', label: 'School year (from July)' },
] as const;
export type PeriodKey = (typeof PERIODS)[number]['key'];

/** This year so far, and the same stretch a year earlier. */
export function periodsFor(key: PeriodKey, today: string): { current: Period; previous: Period } {
  const year = Number(today.slice(0, 4));
  const start = key === 'year' ? `${year}-01-01` : today.slice(5) >= '07-01' ? `${year}-07-01` : `${year - 1}-07-01`;
  return { current: { from: start, to: today }, previous: { from: yearEarlier(start), to: yearEarlier(today) } };
}

const add = (a: Amount | undefined, line: OrderLine): Amount => ({ units: (a?.units ?? 0) + line.quantity, cents: (a?.cents ?? 0) + line.netCents });

export type Totals = { orders: number; refundsCents: number; total: Amount; byKind: Map<ProductKind, Amount>; byProduct: Map<string, Amount & { kind: ProductKind; productId: string | null }>; byMonth: Map<string, number> };

export function addUp(orders: SaleOrder[], period: Period, timeZone: string): Totals {
  const totals: Totals = { orders: 0, refundsCents: 0, total: { units: 0, cents: 0 }, byKind: new Map(), byProduct: new Map(), byMonth: new Map() };
  for (const order of orders) {
    const day = localDay(order.placedAt, timeZone);
    if (day < period.from || day > period.to || !isSold(order)) continue;
    totals.orders += 1;
    totals.refundsCents += order.refundedCents;
    for (const line of order.lines) {
      totals.total = add(totals.total, line);
      totals.byKind.set(line.kind, add(totals.byKind.get(line.kind), line));
      const product = totals.byProduct.get(line.title);
      totals.byProduct.set(line.title, { ...add(product, line), kind: line.kind, productId: line.productId ?? product?.productId ?? null });
      totals.byMonth.set(day.slice(0, 7), (totals.byMonth.get(day.slice(0, 7)) ?? 0) + line.netCents);
    }
  }
  return totals;
}

/** "+12%", "−5%", or null when there is nothing to compare with. */
export function changeText(now: number, before: number): string | null {
  if (before <= 0) return null;
  const percent = Math.round(((now - before) / before) * 100);
  return percent < 0 ? `−${-percent}%` : `+${percent}%`;
}

/** The months of a period, oldest first ("2026-07", …). */
export function monthsOf(period: Period): string[] {
  const out: string[] = [];
  for (let [y, m] = period.from.slice(0, 7).split('-').map(Number); `${y}-${String(m).padStart(2, '0')}` <= period.to.slice(0, 7); m === 12 ? ((y += 1), (m = 1)) : (m += 1)) out.push(`${y}-${String(m).padStart(2, '0')}`);
  return out;
}
