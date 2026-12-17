/**
 * The rules of monthly billing, as plain functions (no database). Months are 'YYYY-MM'; days are
 * 'YYYY-MM-DD'; money is integer cents. The defaults behind them come from AppFolio's own charge
 * history (docs/real-estate/DECISIONS.md RE-30): rent on the 1st, prorated by the day when a lease
 * starts or ends mid-month, one person charged per lease unless roommates' shares are set.
 */
import { addDays, daysBetween } from './rules';

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The first and last day of a month, and how many days it has. */
export function monthRange(month: string): { from: string; to: string; days: number } {
  const m = MONTH.exec(month);
  if (!m) throw new Error(`Not a month: ${month}`);
  const days = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(days).padStart(2, '0')}`, days };
}

export function isMonth(value: string): boolean {
  return MONTH.test(value);
}

export function monthOf(day: string): string {
  return day.slice(0, 7);
}

export function nextMonth(month: string): string {
  const { to } = monthRange(month);
  const date = new Date(`${to}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 7);
}

/** Whole months from one month to another (negative when `to` is earlier). */
export function monthsBetween(from: string, to: string): number {
  monthRange(from);
  monthRange(to);
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
}

/** How far back a month can still be posted (catching up a missed month), and how far ahead. */
export const POSTABLE_MONTHS_BACK = 12;
export const POSTABLE_MONTHS_AHEAD = 1;

/** Can charges be posted for this month, seen from `current`? A typo like 1990-01 or 2099-12 cannot. */
export function isPostableMonth(month: string, current: string): boolean {
  if (!isMonth(month)) return false;
  const ahead = monthsBetween(current, month);
  return ahead <= POSTABLE_MONTHS_AHEAD && ahead >= -POSTABLE_MONTHS_BACK;
}

/** Is this a real calendar day ('2027-02-30' is not)? */
export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** "2027-01" → "January 2027", as AppFolio writes the rent line. */
export function monthLabel(month: string): string {
  monthRange(month);
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

type Span = { startDate: string | null; endDate: string | null };

/** How many days of the month the lease covers (0 when none, or when it has no start date). */
export function coveredDays(lease: Span, month: string): number {
  if (!lease.startDate) return 0;
  const { from, to } = monthRange(month);
  const first = lease.startDate > from ? lease.startDate : from;
  const last = lease.endDate && lease.endDate < to ? lease.endDate : to;
  return first > last ? 0 : daysBetween(first, last) + 1;
}

/** The days of the month a lease covers, first to last (null when none). */
export function spanIn(lease: Span, month: string): { first: string; last: string } | null {
  if (!lease.startDate) return null;
  const { from, to } = monthRange(month);
  const first = lease.startDate > from ? lease.startDate : from;
  const last = lease.endDate && lease.endDate < to ? lease.endDate : to;
  return first > last ? null : { first, last };
}

type Signable = Span & { status: string; signing: string | null };

/**
 * Can this lease be billed at all, seen on `today`? A future lease only once its lease is signed or
 * on file (a pencilled name is not a tenancy, RE-21). A past lease only when its end date has come:
 * it ran to that date, so a month it covered can still be billed (a utility bill entered late).
 * AppFolio marks a lease that was replaced or ended early as past but keeps its original end date,
 * sometimes a year off; those dates are not true, so such a lease is not billed.
 */
export function isBillable(lease: Signable, today: string): boolean {
  if (!lease.startDate) return false;
  if (lease.status === 'future') return lease.signing === 'signed' || lease.signing === 'on_file';
  if (lease.status === 'past') return lease.endDate !== null && lease.endDate <= today;
  return true;
}

/** Which lease wins on a unit when two overlap: one people live under now, then a signed future one, then an ended one. */
const STATUS_RANK: Record<string, number> = { current: 0, notice: 0, future: 1, past: 2 };

/**
 * One tenancy per unit per day: leases on the same unit whose days in the month overlap cannot both
 * be billed. A lease people live under now wins, then the one covering more days, then the one that
 * started later (the newer lease); the others are returned as overlapping, for a manager to fix. Leases that follow each
 * other (one ends the 15th, the next starts the 16th) are both billed.
 */
export function withoutOverlaps<L extends Span & { id: string; unitId: string; status?: string }>(leases: L[], month: string): { billed: L[]; overlapping: L[] } {
  const rank = (l: L) => STATUS_RANK[l.status ?? 'current'] ?? 0;
  const ranked = leases
    .map((lease) => ({ lease, span: spanIn(lease, month) }))
    .filter((x): x is { lease: L; span: { first: string; last: string } } => x.span !== null)
    .sort((a, b) => rank(a.lease) - rank(b.lease) || coveredDays(b.lease, month) - coveredDays(a.lease, month) || (b.lease.startDate ?? '').localeCompare(a.lease.startDate ?? ''));
  const taken = new Map<string, { first: string; last: string }[]>();
  const billed: L[] = [];
  const overlapping: L[] = [];
  for (const { lease, span } of ranked) {
    const spans = taken.get(lease.unitId) ?? [];
    if (spans.some((o) => span.first <= o.last && o.first <= span.last)) { overlapping.push(lease); continue; }
    taken.set(lease.unitId, [...spans, span]);
    billed.push(lease);
  }
  return { billed, overlapping };
}

/** Rent for part of a month, by the day, to the nearest cent. */
export function prorate(rentCents: number, days: number, daysInMonth: number): number {
  return days >= daysInMonth ? rentCents : Math.round((rentCents * days) / daysInMonth);
}

/**
 * Splits a total by weight, to the cent, so the parts add up to the total exactly (largest
 * remainder; a tie goes to the earlier part).
 */
export function splitTotal(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, w) => a + w, 0);
  if (!weights.length || sum <= 0) throw new Error('Nothing to split the amount between.');
  const exact = weights.map((w) => (totalCents * w) / sum);
  const parts = exact.map(Math.floor);
  let left = totalCents - parts.reduce((a, p) => a + p, 0);
  const order = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    if (weights[i] > 0) {
      parts[i] += 1;
      left -= 1;
    }
  }
  return parts;
}

type Party = { personId: string; isPrimary: boolean; role: string; rentShareCents: number | null };
export type RentLine = { personId: string | null; amountCents: number };

/**
 * Who a month's rent is charged to. AppFolio puts it all on the resident who holds the rent; once
 * every roommate's share is set and the shares add up to the lease's rent, each pays their share.
 */
export function rentLines(lease: { rentCents: number }, parties: Party[], amountCents: number): RentLine[] {
  const residents = parties.filter((p) => p.role === 'resident');
  const shared = residents.filter((p) => (p.rentShareCents ?? 0) > 0);
  const sharesTotal = shared.reduce((a, p) => a + (p.rentShareCents ?? 0), 0);
  if (shared.length > 1 && sharesTotal === lease.rentCents) {
    const parts = splitTotal(amountCents, shared.map((p) => p.rentShareCents ?? 0));
    return shared.map((p, i) => ({ personId: p.personId, amountCents: parts[i] }));
  }
  const holder = residents.find((p) => p.isPrimary);
  return [{ personId: holder?.personId ?? null, amountCents }];
}

/** New York Real Property Law 238-a: a late fee on an apartment only after five days, and at most this. */
export const MIN_GRACE_DAYS = 5;
const MAX_LATE_FEE_CENTS = 5000;
const MAX_LATE_FEE_PERCENT = 5;

/** The fee for one late lease: on an apartment $50 or 5% of the monthly rent, whichever is less; a shop pays what is set. */
export function lateFeeCents(setCents: number, monthlyRentCents: number, kind: string): number {
  if (kind === 'commercial') return setCents;
  return Math.min(setCents, MAX_LATE_FEE_CENTS, Math.floor((monthlyRentCents * MAX_LATE_FEE_PERCENT) / 100));
}

/**
 * Is a late fee due for a month's rent on this day? Rent is due on the 1st; with 5 grace days it can
 * be paid through the 6th, and the fee comes on the 7th (a day later than AppFolio posted it).
 */
export function lateFeeDue(day: string, month: string, graceDays: number): boolean {
  const { from } = monthRange(month);
  return daysBetween(from, day) > graceDays;
}

/**
 * The last day a charge can be dated and still be late on `day`. Each rent line is due on its own
 * date (the 1st, or the day a lease starts mid-month), so a lease starting the 20th is not late on the 7th.
 */
export function lateCutoff(day: string, graceDays: number): string {
  return addDays(day, -graceDays - 1);
}

/** The accounts the billing posts to, named as in AppFolio so old and new lines group together. */
export const ACCOUNTS = {
  residentialRent: 'Residential Rent Revenue',
  commercialRent: 'Commercial Base Rent Revenue',
  lateFee: 'Late Fee',
  utility: 'Utility Reimbursement Fee',
} as const;
export const RENT_ACCOUNTS = [ACCOUNTS.residentialRent, ACCOUNTS.commercialRent];
