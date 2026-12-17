/** What managers change about the people on a lease: contact details, and who pays which part of the rent. */
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { authorize } from '@/core/rbac/permissions';
import { archiveRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatMoney } from '@/ui/format';
import { leasePartyEntity, personEntity } from '../entities';
import { P } from '../permissions';
import { sarePeople } from '../schema';
import { getLeaseDetail, getPerson, requireId } from '../services/leases';
import { fullName } from '../services/portfolio';
import { cleanEmail, endSessions } from './auth';
import { autopayEntity, paymentMethodEntity, portalAccountEntity } from './entities';
import { lockLeaseMoney } from './ledger';
import { sareAutopays, sareEmergencyContacts, sarePaymentMethods, sarePortalAccounts } from './schema';

const contact = z.object({
  email: z.union([z.literal(''), z.email('That email is not valid.').max(200)]),
  phone: z.string().trim().max(40, 'That phone number is too long.'),
});

/**
 * The email is how someone signs in to the portal, so changing it ends the old one's access at once
 * (each request looks the person up by email). Two different people never share one: whoever reads
 * that mailbox would see both leases.
 */
export async function updateContact(ctx: BusinessContext, personId: string, raw: { email: string; phone: string }): Promise<void> {
  const parsed = contact.safeParse({ email: raw.email.trim().toLowerCase(), phone: raw.phone });
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const { email, phone } = parsed.data;
  authorize(ctx, P.portalWrite); // it decides who signs in
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { person } = await getPerson(s, personId);
    if (email && email !== person.email?.trim().toLowerCase()) await claimEmail(s, person, email);
    await updateRecord(s, personEntity, person.id, { email: email || null, phone: phone || null });
  });
}

/** Makes sure nobody else uses this email before it is put on a person, and moves their portal account to it. */
export async function claimEmail(s: Scope, person: { id: string; firstName: string; lastName: string; email: string | null }, email: string): Promise<void> {
  const others = await s.db.select({ firstName: sarePeople.firstName, lastName: sarePeople.lastName }).from(sarePeople).where(and(s.where(sarePeople), ne(sarePeople.id, person.id), eq(sql`lower(trim(${sarePeople.email}))`, email)));
  const other = others.find((o) => fullName(o).toLowerCase() !== fullName(person).toLowerCase());
  if (other) throw new ValidationError(`${fullName(other)} already uses that email. Each person needs their own to sign in.`);
  await moveAccount(s, person.id, cleanEmail(person.email ?? ''), email, others.length > 0);
}

/**
 * Someone's account follows them to their new email, so autopay and saved accounts keep working. The
 * password does not, and they sign in again: only the new mailbox opens it. An account left behind
 * by somebody who used the new email before is emptied, never inherited.
 */
async function moveAccount(s: Scope, personId: string, from: string | null, to: string, sameHuman: boolean): Promise<void> {
  const at = async (email: string) => (await s.db.select().from(sarePortalAccounts).where(and(s.where(sarePortalAccounts, 'include'), eq(sarePortalAccounts.email, email))))[0];
  const there = await at(to);
  if (there) {
    if (!sameHuman) await emptyAccount(s, there.id);
    return;
  }
  const account = from ? await at(from) : undefined;
  if (!account) return;
  const left = await s.db.$count(sarePeople, and(s.where(sarePeople), ne(sarePeople.id, personId), eq(sql`lower(trim(${sarePeople.email}))`, from)));
  if (left > 0) return;
  await endSessions(s, account.id);
  await updateRecord(s, portalAccountEntity, account.id, { email: to, passwordHash: null, failedAttempts: 0, lockedUntil: null });
}

async function emptyAccount(s: Scope, accountId: string): Promise<void> {
  await endSessions(s, accountId);
  const [autopays, methods] = await Promise.all([
    s.db.select({ id: sareAutopays.id }).from(sareAutopays).where(and(s.where(sareAutopays), eq(sareAutopays.accountId, accountId))),
    s.db.select({ id: sarePaymentMethods.id }).from(sarePaymentMethods).where(and(s.where(sarePaymentMethods), eq(sarePaymentMethods.accountId, accountId))),
  ]);
  for (const { id } of autopays) await archiveRecord(s, autopayEntity, id);
  for (const { id } of methods) await archiveRecord(s, paymentMethodEntity, id);
  await updateRecord(s, portalAccountEntity, accountId, { passwordHash: null, providerCustomerRef: null, failedAttempts: 0, lockedUntil: null });
}

export function emergencyContacts(s: Scope, personId: string) {
  return s.db.select().from(sareEmergencyContacts).where(and(s.where(sareEmergencyContacts), eq(sareEmergencyContacts.personId, requireId(personId, 'person')))).orderBy(asc(sareEmergencyContacts.createdAt));
}

/**
 * Each roommate's part of the rent. All of them together must be the rent; all empty means the rent
 * is one amount the lease owes together. Counts from the next rent that is billed.
 */
export async function setRentShares(ctx: BusinessContext, leaseId: string, shares: Map<string, number>): Promise<boolean> {
  authorize(ctx, P.billingWrite); // it decides who owes what
  return withScope(ctx, P.recordsWrite, async (s) => {
    await lockLeaseMoney(s, requireId(leaseId, 'lease'));
    const { lease, parties } = await getLeaseDetail(s, leaseId);
    const residents = parties.filter((p) => p.role === 'resident');
    if (residents.length < 2) throw new ValidationError('Only one resident is on this lease, so there is nothing to split.');
    if ([...shares.keys()].some((id) => !residents.some((p) => p.personId === id))) throw new NotFoundError('That resident is not on this lease.');
    const cents = residents.map((p) => shares.get(p.personId) ?? 0);
    const total = cents.reduce((a, c) => a + c, 0);
    const split = total > 0;
    if (cents.some((c) => c < 0)) throw new ValidationError('A share cannot be negative.');
    if (split && cents.some((c) => c === 0)) throw new ValidationError('Enter a share for every resident, or leave them all empty.');
    if (split && total !== lease.rentCents) throw new ValidationError(`The shares add up to ${formatMoney(total)}. The rent is ${formatMoney(lease.rentCents)}.`);
    for (const [i, party] of residents.entries()) {
      const next = split ? cents[i] : null;
      if (party.rentShareCents !== next) await updateRecord(s, leasePartyEntity, party.id, { rentShareCents: next });
    }
    return split;
  });
}
