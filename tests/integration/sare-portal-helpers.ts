/** A small made-up household per test, so portal tests never share a lease or an email. */
import { accountPortalContext } from '@/core/accounts/account-portal';
import { withScope } from '@/core/db/scope';
import { updateModuleSettings } from '@/core/modules/config';
import { createRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { leaseEntity, leasePartyEntity, ledgerEntryEntity, personEntity, propertyEntity, unitEntity } from '@/modules/sare/entities';
import { monthOf } from '@/modules/sare/billing-rules';
import { loadResident, type Resident } from '@/modules/sare/portal/access';
import { accountForToken, signInForDemo } from '@/modules/sare/portal/auth';
import { leaseYearStart } from '@/modules/sare/rules';
import type { LeaseStatus, PartyRole } from '@/modules/sare/schema';
import { today } from '@/modules/sare/services/portfolio';
import { settingsDefaults, type SareSettings } from '@/modules/sare/settings';
import { USERS, asOwner, ctxFor, systemContext } from './helpers';

export const office = () => ctxFor(USERS.sareAdmin, 'sare', 'sandbox');
export const portalCtx = (): Promise<BusinessContext> => accountPortalContext('sare', 'sandbox', 'Resident portal');
const system = () => systemContext('sare', 'sandbox');

export async function portalSettings(changes: Partial<SareSettings> = {}): Promise<void> {
  await updateModuleSettings(await office(), { ...settingsDefaults, residentPortal: true, onlinePayments: true, ...changes });
}

const made: Household[] = [];

/** Takes the households away again and resets the settings: other tests count what is in test mode. */
export async function cleanUp(): Promise<void> {
  await updateModuleSettings(await office(), { ...settingsDefaults });
  const leases = made.map((h) => h.leaseId);
  const units = made.map((h) => h.unitId);
  const properties = made.map((h) => h.propertyId);
  const people = made.flatMap((h) => h.people.map((p) => p.id));
  await asOwner(async (sql) => {
    // Unfinished payments too: another test's scheduled run would go on with them.
    await sql`update sare_rent_payments set archived_at = now() where lease_id = any(${leases})`;
    await sql`update sare_autopays set archived_at = now() where lease_id = any(${leases})`;
    await sql`update sare_ledger_entries set archived_at = now() where lease_id = any(${leases})`;
    await sql`update sare_lease_parties set archived_at = now() where lease_id = any(${leases})`;
    await sql`update sare_work_orders set archived_at = now() where lease_id = any(${leases})`;
    await sql`update sare_leases set archived_at = now() where id = any(${leases})`;
    await sql`update sare_units set archived_at = now() where id = any(${units})`;
    await sql`update sare_properties set archived_at = now() where id = any(${properties})`;
    await sql`update sare_people set archived_at = now() where id = any(${people})`;
  });
  made.length = 0;
}

let count = 0;
const unique = () => `${Date.now().toString(36)}${(count += 1)}`;

export type Member = { role: PartyRole; share?: number; signsFor?: number };
export type Household = { leaseId: string; unitId: string; propertyId: string; people: { id: string; email: string }[]; rentCents: number };

/** A lease with these people on it, for the current lease year, with this month's rent charged unless `billed` is false. */
export async function household(members: Member[], options: { rentCents?: number; billed?: boolean; status?: LeaseStatus; endDate?: string; propertyId?: string } = {}): Promise<Household> {
  const ctx = await system();
  const key = unique();
  const rentCents = options.rentCents ?? 180000;
  const year = leaseYearStart(today());
  return withScope(ctx, 'sare.records.write', async (s) => {
    const propertyId = options.propertyId ?? (await createRecord(s, propertyEntity, { name: `Test Hall ${key}`, kind: 'residential', address: '1 Example St, Ithaca, NY' })).id;
    const unit = await createRecord(s, unitEntity, { propertyId, name: `T${key}`, bedrooms: 1 });
    const lease = await createRecord(s, leaseEntity, { unitId: unit.id, status: options.status ?? 'current', startDate: `${year}-06-01`, endDate: options.endDate ?? `${year + 1}-05-31`, rentCents, depositCents: rentCents, signing: 'signed' });
    const people: Household['people'] = [];
    for (const [i] of members.entries()) {
      const email = `p${i}.${key}@example.com`;
      const person = await createRecord(s, personEntity, { firstName: `Person${i}`, lastName: `Test${key}`, email, phone: '607-555-0199' });
      people.push({ id: person.id, email });
    }
    for (const [i, m] of members.entries()) {
      await createRecord(s, leasePartyEntity, { leaseId: lease.id, personId: people[i].id, role: m.role, isPrimary: i === 0, rentShareCents: m.share ?? null, cosignsForId: m.signsFor === undefined ? null : people[m.signsFor].id });
    }
    if (options.billed !== false) {
      const shares = members.map((m, i) => ({ i, share: m.share })).filter((x) => x.share);
      const lines = shares.length > 1 ? shares.map((x) => ({ personId: people[x.i].id, cents: x.share! })) : [{ personId: people[0].id, cents: rentCents }];
      for (const line of lines) {
        await createRecord(s, ledgerEntryEntity, { leaseId: lease.id, unitId: unit.id, personId: line.personId, day: `${monthOf(today())}-01`, kind: 'charge', account: 'Residential Rent Revenue', description: 'Rent', amountCents: line.cents, paidCents: 0, billingKey: `rent:${lease.id}:${monthOf(today())}:${line.personId}:${line.cents}` });
      }
    }
    const home = { leaseId: lease.id, unitId: unit.id, propertyId, people, rentCents };
    made.push(home);
    return home;
  });
}

/** Signs this person in (without the email step) and returns them as the services see them. */
export async function resident(email: string): Promise<Resident> {
  const ctx = await portalCtx();
  const signedIn = await signInForDemo(ctx, email, 'Test');
  if (!signedIn.ok) throw new Error(signedIn.message);
  const session = await accountForToken(ctx, signedIn.token);
  return (await loadResident(ctx, session!.account))!;
}
