/**
 * The rules of the student-rental year, as plain functions (no database). The data shows one cycle:
 * leases run June → May, next year's leasing happens the autumn before, everyone moves out in May.
 */
export const TIME_ZONE = 'America/New_York';

/** The month a lease year starts (June). */
const LEASE_YEAR_START_MONTH = 6;
/** A unit counts as leased for a lease year when a lease covers this day of it (1 September). */
const COVER_MONTH_DAY = '09-01';

/** Today's date in Ithaca, 'YYYY-MM-DD'. */
export function dayInZone(at: Date, timeZone = TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

/** The calendar year a lease year starts in: December 2026 → 2026; March 2027 → 2026. */
export function leaseYearStart(day: string): number {
  const year = Number(day.slice(0, 4));
  return Number(day.slice(5, 7)) >= LEASE_YEAR_START_MONTH ? year : year - 1;
}

/** 2026 → "2026-27". */
export function leaseYearLabel(startYear: number): string {
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/** "2026-27" → 2026 (null when it is not a lease year). */
export function parseLeaseYear(label: string | null | undefined): number | null {
  const m = /^(\d{4})-\d{2}$/.exec(label ?? '');
  return m ? Number(m[1]) : null;
}

/** The first and last day of a lease year. */
export function leaseYearRange(startYear: number): { from: string; to: string } {
  return { from: `${startYear}-06-01`, to: `${startYear + 1}-05-31` };
}

type LeaseSpan = { status: string; startDate: string | null; endDate: string | null; moveIn: string | null };

/** Does this lease cover the lease year that starts in `startYear`? */
export function coversLeaseYear(lease: LeaseSpan, startYear: number): boolean {
  if (lease.status === 'past') return false;
  const day = `${startYear}-${COVER_MONTH_DAY}`;
  const start = lease.startDate ?? lease.moveIn;
  if (start && start > day) return false;
  // A lease with no end date (some commercial tenants) runs until someone ends it.
  return !lease.endDate || lease.endDate >= day;
}

/** A lease people are living under today: AppFolio's "Current" and "Notice". */
export function isActive(status: string): boolean {
  return status === 'current' || status === 'notice';
}

export type AgingBuckets = { current: number; days31to60: number; over60: number };

/** Which aging bucket an unpaid charge falls in, by how long ago it was charged. */
export function agingBucket(chargeDay: string, today: string): keyof AgingBuckets {
  const age = daysBetween(chargeDay, today);
  if (age <= 30) return 'current';
  return age <= 60 ? 'days31to60' : 'over60';
}

export function percent(part: number, whole: number): string {
  return whole === 0 ? '—' : `${((part / whole) * 100).toFixed(1)}%`;
}
