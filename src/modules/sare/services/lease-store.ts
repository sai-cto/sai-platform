/** What every lease tool starts with: the lease locked and editable here, and no two leases on a unit at once. */
import { and, eq, inArray, ne } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import type { Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { authorize } from '@/core/rbac/permissions';
import { formatDay } from '@/ui/format';
import { isSigned, spansOverlap } from '../lease-rules';
import { P } from '../permissions';
import { lockLeaseMoney } from '../portal/ledger';
import { sareLeaseParties, sareLeases, type LeaseStatus } from '../schema';
import { partiesOf, requireId, type Party } from './leases';
import { leaseNames } from './portfolio';
import { requireRunHere } from './switchover';

export type Lease = typeof sareLeases.$inferSelect;

export function lockUnit(s: Scope, unitId: string): Promise<void> {
  return takeLock(s, `unit-leases:${unitId}`);
}

async function find(s: Scope, leaseId: string): Promise<Lease> {
  const [lease] = await s.db.select().from(sareLeases).where(and(s.where(sareLeases), eq(sareLeases.id, requireId(leaseId, 'lease'))));
  if (!lease) throw new NotFoundError('That lease was not found.');
  return lease;
}

/** The lease and its people, with the unit and the lease's money locked until the change is saved. */
export async function lockedLease(s: Scope, leaseId: string): Promise<{ lease: Lease; parties: Party[] }> {
  authorize(s.ctx, P.moneyRead); // every tool decides what rent is owed
  await lockUnit(s, (await find(s, leaseId)).unitId);
  await lockLeaseMoney(s, leaseId);
  const lease = await find(s, leaseId); // read again: it may have changed while we waited
  return { lease, parties: (await partiesOf(s, [leaseId])).get(leaseId) ?? [] };
}

/** As lockedLease, for a lease the console runs and that has one of these statuses. */
export async function editableLease(s: Scope, leaseId: string, statuses: LeaseStatus[], otherwise: string): Promise<{ lease: Lease; parties: Party[] }> {
  const found = await lockedLease(s, leaseId);
  requireRunHere(found.lease);
  if (!statuses.includes(found.lease.status)) throw new ValidationError(otherwise);
  return found;
}

type Span = { unitId: string; startDate: string | null; endDate: string | null };

/** A unit has one tenancy at a time. Names pencilled in without a lease do not count. Call with the unit locked. */
export async function refuseOverlap(s: Scope, wanted: Span, exceptId?: string): Promise<void> {
  const others = await s.db.select().from(sareLeases).where(and(s.where(sareLeases), eq(sareLeases.unitId, wanted.unitId), ne(sareLeases.status, 'past')));
  const other = others.find((l) => l.id !== exceptId && (l.status !== 'future' || isSigned(l.signing)) && spansOverlap(l, wanted));
  if (!other) return;
  const name = (await leaseNames(s, [other.id])).get(other.id) ?? 'someone';
  const until = other.endDate ? `to ${formatDay(other.endDate)}` : 'with no end date. Set one on that lease first';
  throw new ValidationError(`This unit already has a lease for ${name} ${other.startDate ? `from ${formatDay(other.startDate)} ` : ''}${until}.`);
}

/** The same person twice on one unit at one time is the same lease entered twice, signed or not. */
export async function refuseTwice(s: Scope, wanted: Span, personIds: string[]): Promise<void> {
  const rows = await s.db
    .select({ lease: sareLeases })
    .from(sareLeases)
    .innerJoin(sareLeaseParties, eq(sareLeaseParties.leaseId, sareLeases.id))
    .where(and(s.where(sareLeases), s.where(sareLeaseParties), eq(sareLeases.unitId, wanted.unitId), ne(sareLeases.status, 'past'), inArray(sareLeaseParties.personId, personIds)));
  if (rows.some((r) => spansOverlap(r.lease, wanted))) throw new ValidationError('This person already has a lease on this unit for that time. Open that lease and change it instead.');
}
