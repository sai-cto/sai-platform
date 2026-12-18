/** Who is on a lease: adding and removing residents, co-signers and occupants, and who holds the rent. */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { authorize } from '@/core/rbac/permissions';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatMoney } from '@/ui/format';
import { leasePartyEntity, ledgerEntryEntity, personEntity } from '../entities';
import { P } from '../permissions';
import { paysSeparately, PENDING, unusedPayments } from '../portal/balance';
import { autopayEntity } from '../portal/entities';
import { claimEmail } from '../portal/office-people';
import { sareAutopays, sareRentPayments } from '../portal/schema';
import { sareLedgerEntries, sarePeople } from '../schema';
import { editableLease, refuseTwice, type Lease } from './lease-store';
import type { Party, Person } from './leases';
import { fullName } from './portfolio';

const NOT_PAST = 'This lease has ended, so its people cannot be changed.';

const personInput = z.object({
  firstName: z.string().trim().max(100),
  lastName: z.string().trim().min(1, 'Enter a last name, or the company’s name.').max(200),
  email: z.union([z.literal(''), z.email('That email is not valid.').max(200)]),
  phone: z.string().trim().max(40, 'That phone number is too long.'),
});
export type PersonInput = { firstName: string; lastName: string; email: string; phone: string };

/**
 * The person with this name and email, or a new one. An email belongs to one person: it is how they
 * sign in to the portal, so giving one out needs the portal permission too.
 */
export async function personFor(s: Scope, raw: PersonInput): Promise<Person> {
  const parsed = personInput.safeParse({ ...raw, email: raw.email.trim().toLowerCase() });
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const { email, phone, ...name } = parsed.data;
  if (!email) return createRecord(s, personEntity, { ...name, email: null, phone: phone || null });
  authorize(s.ctx, P.portalWrite);
  const [known] = (await s.db.select().from(sarePeople).where(and(s.where(sarePeople), eq(sql`lower(trim(${sarePeople.email}))`, email)))).filter((p) => fullName(p).toLowerCase() === fullName(name).toLowerCase());
  if (known) return phone && !known.phone ? updateRecord(s, personEntity, known.id, { phone }) : known;
  const person = await createRecord(s, personEntity, { ...name, email: null, phone: phone || null });
  await claimEmail(s, person, email);
  return updateRecord(s, personEntity, person.id, { email });
}

/** Roommates' shares no longer add up once the rent or the roommates change: the rent is owed together until they are set again. */
export async function clearShares(s: Scope, parties: Party[]): Promise<boolean> {
  const shared = parties.filter((p) => p.rentShareCents !== null);
  for (const p of shared) await updateRecord(s, leasePartyEntity, p.id, { rentShareCents: null });
  return shared.length > 0;
}

const roleInput = z.enum(['resident', 'cosigner', 'occupant'], { message: 'Choose what this person is on the lease.' });

/** Adds someone. Returns whether the roommates' shares were cleared (a new resident changes the split). */
export async function addPerson(ctx: BusinessContext, leaseId: string, raw: PersonInput & { role: string; cosignsForId: string }): Promise<{ sharesCleared: boolean }> {
  const role = roleInput.safeParse(raw.role);
  if (!role.success) throw new ValidationError(role.error.issues[0].message);
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { lease, parties } = await editableLease(s, leaseId, ['future', 'current', 'notice'], NOT_PAST);
    const signsFor = role.data === 'cosigner' && raw.cosignsForId ? parties.find((p) => p.personId === raw.cosignsForId && p.role === 'resident') : undefined;
    if (role.data === 'cosigner' && raw.cosignsForId && !signsFor) throw new ValidationError('Choose a resident on this lease to co-sign for.');
    const person = await personFor(s, raw);
    if (parties.some((p) => p.personId === person.id)) throw new ValidationError(`${fullName(person)} is already on this lease.`);
    const sharesCleared = role.data === 'resident' && (await clearShares(s, parties));
    const holds = role.data === 'resident' && !parties.some((p) => p.role === 'resident' && p.isPrimary);
    await createRecord(s, leasePartyEntity, { leaseId: lease.id, personId: person.id, role: role.data, isPrimary: holds, cosignsForId: signsFor?.personId ?? null });
    return { sharesCleared };
  });
}

/** Puts the rent in this resident's name: the next rent is charged to them (unless everyone has a share). */
export async function makeRentHolder(ctx: BusinessContext, leaseId: string, partyId: string): Promise<void> {
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { parties } = await editableLease(s, leaseId, ['future', 'current', 'notice'], NOT_PAST);
    const next = parties.find((p) => p.id === partyId);
    if (!next || next.role !== 'resident') throw new ValidationError('Choose a resident on this lease.');
    for (const p of parties.filter((x) => x.isPrimary && x.id !== next.id)) await updateRecord(s, leasePartyEntity, p.id, { isPrimary: false });
    await updateRecord(s, leasePartyEntity, next.id, { isPrimary: true });
  });
}

/** What keeps someone from leaving the lease's books: a payment on its way, or their own open part. */
async function refuseOpenMoney(s: Scope, lease: Lease, parties: Party[], leaving: Party[]): Promise<void> {
  const ids = leaving.map((p) => p.personId);
  const pending = await s.db.$count(sareRentPayments, and(s.where(sareRentPayments), eq(sareRentPayments.leaseId, lease.id), inArray(sareRentPayments.personId, ids), inArray(sareRentPayments.status, PENDING)));
  if (pending > 0) throw new ValidationError('A payment from them is still on its way. Wait until it has cleared.');
  if (!paysSeparately({ rentCents: lease.rentCents, parties })) return;
  const charges = await openChargesOf(s, lease.id, ids);
  const credit = (await unusedPayments(s, lease.id)).filter((p) => p.entry.personId && ids.includes(p.entry.personId)).reduce((a, p) => a + p.leftCents, 0);
  const owed = charges.reduce((a, c) => a + c.amountCents - (c.paidCents ?? 0), 0);
  if (owed !== 0 || credit !== 0) throw new ValidationError(owed > credit ? `They still owe ${formatMoney(owed - credit)} of their own part. Record the payment or add a credit first.` : `They have ${formatMoney(credit - owed)} paid ahead. Refund it first.`);
}

function openChargesOf(s: Scope, leaseId: string, personIds: string[]) {
  return s.db.select().from(sareLedgerEntries).where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.leaseId, leaseId), eq(sareLedgerEntries.kind, 'charge'), inArray(sareLedgerEntries.personId, personIds), sql`${sareLedgerEntries.amountCents} <> coalesce(${sareLedgerEntries.paidCents}, 0)`));
}

/**
 * Takes someone off the lease, with whoever co-signed for them. They stop seeing it in the portal at
 * once and their autopay stops. What the lease owes together moves to the resident who holds it.
 */
export async function removePerson(ctx: BusinessContext, leaseId: string, partyId: string): Promise<{ sharesCleared: boolean; cosigners: number }> {
  authorize(ctx, P.billingWrite); // open charges may change hands
  return withScope(ctx, P.recordsWrite, async (s) => {
    const { lease, parties } = await editableLease(s, leaseId, ['future', 'current', 'notice'], NOT_PAST);
    const party = parties.find((p) => p.id === partyId);
    if (!party) throw new NotFoundError('That person is no longer on this lease.');
    const residents = parties.filter((p) => p.role === 'resident');
    if (party.role === 'resident' && residents.length < 2) throw new ValidationError('A lease needs at least one resident. Add the new one first, or end the lease.');
    if (party.role === 'resident' && party.isPrimary) throw new ValidationError('They hold the rent. Choose another resident to hold it first.');
    const cosigners = party.role === 'resident' ? parties.filter((p) => p.role === 'cosigner' && p.cosignsForId === party.personId) : [];
    const leaving = [party, ...cosigners];
    await refuseOpenMoney(s, lease, parties, leaving);
    const holder = residents.find((p) => p.isPrimary && p.id !== party.id) ?? residents.find((p) => p.id !== party.id)!;
    for (const charge of await openChargesOf(s, lease.id, leaving.map((p) => p.personId))) await updateRecord(s, ledgerEntryEntity, charge.id, { personId: holder.personId, party: fullName(holder.person) });
    const autopays = await s.db.select({ id: sareAutopays.id }).from(sareAutopays).where(and(s.where(sareAutopays), eq(sareAutopays.leaseId, lease.id), inArray(sareAutopays.personId, leaving.map((p) => p.personId))));
    for (const { id } of autopays) await archiveRecord(s, autopayEntity, id);
    const sharesCleared = party.role === 'resident' && (await clearShares(s, parties));
    for (const p of leaving) await archiveRecord(s, leasePartyEntity, p.id);
    return { sharesCleared, cosigners: cosigners.length };
  });
}

/** Copies the people who stay onto a new lease. A co-signer comes only with the resident they signed for. */
export async function copyParties(s: Scope, lease: Lease, staying: Party[], keepShares: boolean): Promise<void> {
  const residents = staying.filter((p) => p.role === 'resident');
  if (!residents.length) throw new ValidationError('Choose at least one resident who stays.');
  const orphan = staying.find((p) => p.role === 'cosigner' && p.cosignsForId && !residents.some((r) => r.personId === p.cosignsForId));
  if (orphan) throw new ValidationError(`${fullName(orphan.person)} co-signs for someone who is not staying. Untick them too.`);
  await refuseTwice(s, lease, staying.map((p) => p.personId));
  const holder = residents.find((p) => p.isPrimary) ?? residents[0];
  for (const p of staying) await createRecord(s, leasePartyEntity, { leaseId: lease.id, personId: p.personId, role: p.role, isPrimary: p.id === holder.id, cosignsForId: p.cosignsForId, rentShareCents: keepShares ? p.rentShareCents : null });
}
