/**
 * The life of a lease: add, change its terms, move in, give notice, move out, renew, cancel. A lease
 * AppFolio still runs is changed there (requireRunHere); a new one on its unit can be made here.
 * Who is on it is in lease-people.ts, and the daily run that moves leases along in lease-rollover.ts.
 */
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { authorize, can } from '@/core/rbac/permissions';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatDay } from '@/ui/format';
import { isDay } from '../billing-rules';
import { applicationEntity, leaseEntity, leasePartyEntity } from '../entities';
import { isSigned, leaseYearOf, statusPatch, type LeaseState } from '../lease-rules';
import { P } from '../permissions';
import { parseDollars } from '../portal/payments';
import { sareRentPayments } from '../portal/schema';
import { sareApplications, sareLedgerEntries, sareUnits, type LeaseSigning } from '../schema';
import { clearShares, copyParties, personFor, type PersonInput } from './lease-people';
import { editableLease, lockedLease, lockUnit, refuseOverlap, refuseTwice, type Lease } from './lease-store';
import { requireId } from './leases';
import { today } from './portfolio';

const day = z.string().refine(isDay, 'Choose a date');
const dollars = (what: string) =>
  z.string().transform((v, ctx) => {
    const cents = parseDollars(v);
    if (cents === null) ctx.addIssue({ code: 'custom', message: `Enter the ${what} in dollars, like 1850.00.` });
    return cents ?? 0;
  });
export const SIGNING_CHOICES = ['none', 'out_for_signing', 'signed', 'on_file'] as const;
const termsInput = z.object({
  startDate: day,
  endDate: day.or(z.literal('')),
  rent: dollars('monthly rent'),
  deposit: dollars('deposit'),
  signing: z.enum(SIGNING_CHOICES, { message: 'Choose where the lease document stands.' }),
  notes: z.string().trim().max(2000),
});
export type TermsInput = { startDate: string; endDate: string; rent: string; deposit: string; signing: string; notes: string };

/** The columns the form sets. Signed leases get the day they were first marked signed. */
function termsOf(raw: TermsInput, before?: Lease) {
  const parsed = termsInput.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const v = parsed.data;
  if (v.endDate && v.endDate <= v.startDate) throw new ValidationError('The lease must end after it starts.');
  const signing: LeaseSigning | null = v.signing === 'none' ? null : v.signing;
  return {
    startDate: v.startDate, endDate: v.endDate || null, leaseYear: leaseYearOf(v.startDate), rentCents: v.rent, depositCents: v.deposit,
    signing, countersignedOn: signing === 'signed' ? (before?.countersignedOn ?? today()) : null, notes: v.notes || null,
  };
}

async function createLease(s: Scope, unitId: string, terms: ReturnType<typeof termsOf>): Promise<Lease> {
  if (terms.endDate && terms.endDate < today()) throw new ValidationError('That lease has already ended. Check the dates.');
  await refuseOverlap(s, { unitId, ...terms });
  const state: LeaseState = { ...terms, status: 'future', moveIn: null, moveOut: null };
  return createRecord(s, leaseEntity, { unitId, ...terms, status: 'future', ...statusPatch(state, today()) });
}

/** A new lease with its first resident, who holds the rent. Roommates and co-signers are added on its page. */
export async function addLease(ctx: BusinessContext, raw: TermsInput & { unitId: string; person: PersonInput; applicationId?: string }): Promise<Lease> {
  const terms = termsOf(raw);
  authorize(ctx, P.moneyRead); // its rent and deposit, as on the page
  return withScope(ctx, P.recordsWrite, async (s) => {
    const unitId = requireId(raw.unitId, 'unit');
    if ((await s.db.$count(sareUnits, and(s.where(sareUnits), eq(sareUnits.id, unitId)))) === 0) throw new NotFoundError('That unit was not found.');
    await lockUnit(s, unitId);
    const person = await personFor(s, raw.person);
    await refuseTwice(s, { unitId, ...terms }, [person.id]);
    const lease = await createLease(s, unitId, terms);
    await createRecord(s, leasePartyEntity, { leaseId: lease.id, personId: person.id, role: 'resident', isPrimary: true });
    if (raw.applicationId) await markConverted(s, raw.applicationId);
    return lease;
  });
}

/** The application the lease was made from is done. */
async function markConverted(s: Scope, applicationId: string): Promise<void> {
  if (!can(s.ctx, P.leasingWrite)) return;
  const found = await s.db.$count(sareApplications, and(s.where(sareApplications), eq(sareApplications.id, requireId(applicationId, 'application'))));
  if (found > 0) await updateRecord(s, applicationEntity, applicationId, { status: 'converted' });
}

/**
 * Corrects a lease: dates, rent, deposit, the document, notes. Rent already charged stays as it is.
 * A lease that ended too early opens again when its end date is moved ahead.
 */
export async function updateTerms(ctx: BusinessContext, leaseId: string, raw: TermsInput): Promise<{ sharesCleared: boolean }> {
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { lease, parties } = await editableLease(s, leaseId, ['future', 'current', 'notice', 'past'], '');
    const terms = termsOf(raw, lease);
    const now = today();
    const reopened = lease.status === 'past' && (!terms.endDate || terms.endDate >= now);
    if (lease.status !== 'future' && terms.startDate > now) throw new ValidationError('People already live under this lease, so it cannot start in the future.');
    if ((lease.status === 'current' || lease.status === 'notice') && terms.endDate && terms.endDate < now) throw new ValidationError('That end date has passed. Use “Move out” to end the lease.');
    if (lease.moveOut && lease.status === 'notice' && terms.endDate && terms.endDate < lease.moveOut) throw new ValidationError(`They move out on ${formatDay(lease.moveOut)}, after that end date. Change the notice first.`);
    const state: LeaseState = { ...terms, status: reopened ? 'current' : lease.status, moveIn: lease.moveIn, moveOut: reopened ? null : lease.moveOut };
    if (state.status !== 'past') await refuseOverlap(s, { unitId: lease.unitId, ...terms }, lease.id);
    await updateRecord(s, leaseEntity, lease.id, { ...terms, status: state.status, moveOut: state.moveOut, ...statusPatch(state, now), ...(terms.endDate === lease.endDate ? {} : { endBeforeNotice: null }) });
    return { sharesCleared: terms.rentCents !== lease.rentCents && (await clearShares(s, parties)) };
  });
}

function dayOf(raw: string): string {
  const parsed = day.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  return parsed.data;
}

/** They got the keys. On a signed future lease this starts it, also some days before its first rent. */
export async function moveIn(ctx: BusinessContext, leaseId: string, rawDay: string): Promise<void> {
  const moved = dayOf(rawDay);
  if (moved > today()) throw new ValidationError('Record the move-in on the day it happens, or after.');
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { lease } = await editableLease(s, leaseId, ['future', 'current'], 'Only a future or current lease has a move-in.');
    if (lease.status === 'future') {
      if (!isSigned(lease.signing)) throw new ValidationError('The lease is not signed yet. Mark it signed or on file first.');
      await refuseOverlap(s, { unitId: lease.unitId, startDate: moved, endDate: lease.endDate }, lease.id);
    }
    if (lease.endDate && moved > lease.endDate) throw new ValidationError('That is after the lease ends.');
    await updateRecord(s, leaseEntity, lease.id, { moveIn: moved, status: 'current' });
  });
}

/** In endBeforeNotice: the lease went month to month. */
const NO_END = 'none';

/** They told us they are leaving. The lease keeps its end date, and its rent, unless it ends on that day too. */
export async function giveNotice(ctx: BusinessContext, leaseId: string, input: { moveOut: string; endsLease: boolean }): Promise<{ endDate: string }> {
  const leaving = dayOf(input.moveOut);
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { lease } = await editableLease(s, leaseId, ['current', 'notice'], 'Only a lease people live under now can be on notice.');
    if (leaving < today()) throw new ValidationError('That day has passed. Use “Move out” instead.');
    if (lease.endDate && leaving > lease.endDate) throw new ValidationError(`The lease ends on ${formatDay(lease.endDate)}. Change its end date first if they stay longer.`);
    const endDate = input.endsLease || !lease.endDate ? leaving : lease.endDate;
    await updateRecord(s, leaseEntity, lease.id, { status: 'notice', moveOut: leaving, endDate, endBeforeNotice: lease.status === 'notice' ? lease.endBeforeNotice : (lease.endDate ?? NO_END) });
    return { endDate };
  });
}

/** They are staying after all: the lease gets back the last day it had before the notice, unless the unit is taken by then. */
export async function withdrawNotice(ctx: BusinessContext, leaseId: string): Promise<{ endDate: string | null }> {
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { lease } = await editableLease(s, leaseId, ['notice'], 'This lease is not on notice.');
    const before = lease.endBeforeNotice;
    const endDate = before === null ? lease.endDate : before === NO_END ? null : before;
    if (endDate !== lease.endDate) await refuseOverlap(s, { unitId: lease.unitId, startDate: lease.startDate, endDate }, lease.id);
    await updateRecord(s, leaseEntity, lease.id, { status: 'current', moveOut: null, endDate, endBeforeNotice: null });
    return { endDate };
  });
}

/** They have left. The lease is over too, unless it runs on and they still owe its rent. */
export async function moveOut(ctx: BusinessContext, leaseId: string, input: { day: string; endsLease: boolean }): Promise<{ over: boolean; endDate: string }> {
  const left = dayOf(input.day);
  if (left > today()) throw new ValidationError('Record the move-out on the day it happens, or after. For a later day, give notice.');
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { lease } = await editableLease(s, leaseId, ['current', 'notice'], 'Only a lease people live under now has a move-out.');
    const began = lease.moveIn ?? lease.startDate;
    if (began && left < began) throw new ValidationError('That is before they moved in.');
    const endDate = input.endsLease || !lease.endDate ? left : lease.endDate;
    const over = endDate <= today();
    await updateRecord(s, leaseEntity, lease.id, { moveOut: left, endDate, status: over ? 'past' : 'notice' });
    return { over, endDate };
  });
}

/** Next year's lease on the same unit for the people who stay. The old lease is left as it is and ends by itself. */
export async function renewLease(ctx: BusinessContext, leaseId: string, raw: TermsInput & { partyIds: string[] }): Promise<Lease> {
  const terms = termsOf(raw);
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { lease: old, parties } = await lockedLease(s, leaseId);
    if (old.status !== 'current' && old.status !== 'notice') throw new ValidationError('Only a lease people live under now can be renewed.');
    if (!old.endDate) throw new ValidationError('This lease has no end date. Set one first, or just change its rent.');
    if (terms.startDate <= old.endDate) throw new ValidationError(`The new lease must start after this one ends on ${formatDay(old.endDate)}.`);
    const staying = parties.filter((p) => raw.partyIds.includes(p.id));
    const lease = await createLease(s, old.unitId, terms);
    const everyResident = parties.every((p) => p.role !== 'resident' || staying.includes(p));
    // The new lease has no one on it yet, so it cannot be mistaken for a second lease of theirs.
    await copyParties(s, lease, staying, everyResident && terms.rentCents === old.rentCents);
    return lease;
  });
}

/** Takes away a future lease entered by mistake, or one that fell through. Nothing may be charged or paid on it. */
export async function cancelLease(ctx: BusinessContext, leaseId: string): Promise<void> {
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { lease, parties } = await editableLease(s, leaseId, ['future'], 'Only a lease that has not started can be cancelled. Use “Move out” to end this one.');
    const [lines, payments] = await Promise.all([
      s.db.$count(sareLedgerEntries, and(s.where(sareLedgerEntries), eq(sareLedgerEntries.leaseId, lease.id))),
      s.db.$count(sareRentPayments, and(s.where(sareRentPayments), eq(sareRentPayments.leaseId, lease.id))),
    ]);
    if (lines + payments > 0) throw new ValidationError('There are charges or payments on this lease. Void or refund them first.');
    for (const p of parties) await archiveRecord(s, leasePartyEntity, p.id);
    await archiveRecord(s, leaseEntity, lease.id);
  });
}
