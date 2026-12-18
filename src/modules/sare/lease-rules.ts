/** When a lease is future, current or past, as plain functions (no database). Days are 'YYYY-MM-DD'. */
import { leaseYearLabel, leaseYearStart } from './rules';
import type { LeaseSigning, LeaseStatus } from './schema';

type Span = { startDate: string | null; endDate: string | null };
export type LeaseState = Span & { status: LeaseStatus; signing: LeaseSigning | null; moveIn: string | null; moveOut: string | null };

/** Countersigned, or signed on paper and on file. Out for signing is not a tenancy yet. */
export function isSigned(signing: LeaseSigning | null): boolean {
  return signing === 'signed' || signing === 'on_file';
}

/** Do two leases share a day? No start means "since always", no end means "until someone ends it". */
export function spansOverlap(a: Span, b: Span): boolean {
  return (a.startDate ?? '0000') <= (b.endDate ?? '9999') && (b.startDate ?? '0000') <= (a.endDate ?? '9999');
}

/**
 * Where the lease stands on this day. A signed lease becomes current on its first day; a lease is
 * past the day after its last. People who leave early stay on notice until the lease itself ends,
 * because it goes on being billed. An unsigned lease never starts by itself.
 */
export function statusOn(lease: LeaseState, day: string): LeaseStatus {
  if (lease.status === 'past') return 'past';
  const over = lease.endDate !== null && lease.endDate < day;
  if (lease.status !== 'future') return over ? 'past' : lease.status;
  if (!isSigned(lease.signing) || !lease.startDate || lease.startDate > day) return 'future';
  return over ? 'past' : 'current';
}

/** What to change on the lease so it stands right on this day: nothing when it already does. */
export function statusPatch(lease: LeaseState, day: string): Partial<Pick<LeaseState, 'status' | 'moveIn' | 'moveOut'>> {
  const status = statusOn(lease, day);
  if (status === lease.status) return {};
  return {
    status,
    ...(status === 'current' && !lease.moveIn ? { moveIn: lease.startDate } : {}),
    ...(status === 'past' && !lease.moveOut ? { moveOut: lease.endDate } : {}),
  };
}

/** "2027-28" for a lease starting in June 2027. */
export function leaseYearOf(startDate: string): string {
  return leaseYearLabel(leaseYearStart(startDate));
}
