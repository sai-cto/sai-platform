/** Adding up a store's orders, with no database code (money.test.ts). */
import { localDay } from './days';
import type { ShopLine, ShopTotals } from './types';

export type MoneyOrder = { placedAt: Date; financialStatus: string; canceledAt: Date | null; totalCents: number; refundedCents: number };

/** Statuses where no money ever arrived. */
const NOT_PAID = ['pending', 'authorized', 'voided', 'expired'];
export const UNPAID_STATUSES: readonly string[] = NOT_PAID;

export const isPaid = (order: Pick<MoneyOrder, 'financialStatus'>): boolean => !NOT_PAID.includes(order.financialStatus);

/** Called off: cancelled, refunded in full or never charged. */
export const isCalledOff = (order: Pick<MoneyOrder, 'financialStatus' | 'canceledAt'>): boolean => order.canceledAt !== null || ['refunded', 'voided', 'expired'].includes(order.financialStatus);

/** Placed, but no money yet. It becomes work the moment Shopify says it is paid. */
export const WAITING_STATUSES: readonly string[] = ['pending', 'authorized'];

/** What the business kept of an order. */
export const keptCents = (order: MoneyOrder): number => (isPaid(order) ? order.totalCents - order.refundedCents : 0);

/**
 * Units of a line the customer still gets. Shopify counts a unit as gone once ANY refund is entered
 * against it, even a small price correction ("refund 1 item, $50 of $275"). So a unit only counts
 * as gone when at least half of its price went back. Nothing is owed on an order nobody paid.
 */
export function unitsKept(line: Pick<ShopLine, 'quantity' | 'currentQuantity' | 'netCents'>, order: Pick<MoneyOrder, 'financialStatus' | 'canceledAt' | 'refundedCents'> & { lines: Pick<ShopLine, 'quantity' | 'currentQuantity' | 'netCents'>[] }): number {
  if (isCalledOff(order) || !isPaid(order)) return 0;
  if (line.currentQuantity >= line.quantity) return line.quantity;
  const goneCents = order.lines.reduce((sum, l) => sum + (l.quantity ? (l.netCents / l.quantity) * (l.quantity - l.currentQuantity) : 0), 0);
  return order.refundedCents * 2 < goneCents ? line.quantity : line.currentQuantity;
}

export type Period = { from: string; to: string };
export type MoneySummary = { orders: number; takenCents: number; refundedCents: number; keptCents: number; byMonth: Map<string, number> };

/** Orders placed in a stretch of days (both ends included), in the business's own time. */
export function inPeriod<T extends MoneyOrder>(orders: T[], period: Period | null, timeZone: string): T[] {
  if (!period) return orders;
  return orders.filter((o) => {
    const day = localDay(o.placedAt, timeZone);
    return day >= period.from && day <= period.to;
  });
}

export function addUpMoney(orders: MoneyOrder[], timeZone: string): MoneySummary {
  const paid = orders.filter(isPaid);
  const byMonth = new Map<string, number>();
  for (const o of paid) {
    const month = localDay(o.placedAt, timeZone).slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + keptCents(o));
  }
  const takenCents = paid.reduce((sum, o) => sum + o.totalCents, 0);
  const refundedCents = paid.reduce((sum, o) => sum + o.refundedCents, 0);
  return { orders: paid.length, takenCents, refundedCents, keptCents: takenCents - refundedCents, byMonth };
}

export type CheckedOrder = { orderNumber: string; totalCents: number; refundedCents: number };

/** Every order number that is missing on one side, or whose money is not the same on both. */
export function compareOrders(shopify: CheckedOrder[], here: CheckedOrder[]): string[] {
  const mine = new Map(here.map((o) => [o.orderNumber, o]));
  const theirs = new Set(shopify.map((o) => o.orderNumber));
  const changed = shopify.filter((o) => {
    const match = mine.get(o.orderNumber);
    return !match || match.totalCents !== o.totalCents || match.refundedCents !== o.refundedCents;
  });
  return [...changed, ...here.filter((o) => !theirs.has(o.orderNumber))].map((o) => o.orderNumber).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export const totalsOf = (orders: CheckedOrder[], customers: number): ShopTotals => ({
  orders: orders.length,
  customers,
  totalCents: orders.reduce((sum, o) => sum + o.totalCents, 0),
  refundedCents: orders.reduce((sum, o) => sum + o.refundedCents, 0),
});

export const PERIODS = [
  { key: 'month', label: 'This month' },
  { key: 'last-month', label: 'Last month' },
  { key: 'year', label: 'This school year' },
  { key: 'last-year', label: 'Last school year' },
  { key: 'all', label: 'All time' },
] as const;
export type PeriodKey = (typeof PERIODS)[number]['key'];
export const periodKey = (text: string | undefined, fallback: PeriodKey = 'year'): PeriodKey => PERIODS.find((p) => p.key === text)?.key ?? fallback;

/** A school year runs from July 1 to June 30. Null = everything. */
export function periodOf(key: PeriodKey, today: string): Period | null {
  if (key === 'all') return null;
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
  if (key === 'month') return { from: day(year, month, 1), to: day(year, month + 1, 0) };
  if (key === 'last-month') return { from: day(year, month - 1, 1), to: day(year, month, 0) };
  const start = (month >= 7 ? year : year - 1) - (key === 'last-year' ? 1 : 0);
  return { from: day(start, 7, 1), to: day(start + 1, 6, 30) };
}
