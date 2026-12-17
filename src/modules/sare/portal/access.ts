/**
 * WHO IS ASKING, AND WHAT IS THEIRS. Every portal service takes a Resident, built here from the
 * signed-in account and nothing else. It is worked out again on each request, so ending a lease,
 * archiving a person or changing their email changes what the account opens at once.
 *
 * An account reaches a lease only through a person on that lease whose email is the account's.
 */
import { and, desc, eq, gte, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError } from '@/core/errors';
import { asPortalPerson } from '@/core/accounts/account-portal';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { addDays, isActive } from '../rules';
import { sareLeaseParties, sareLeases, sarePeople, sareProperties, sareUnits, type PartyRole } from '../schema';
import { fullName, today } from '../services/portfolio';
import { sarePortalAccounts } from './schema';

/** Someone who moved out can still see their last bills, statement and documents for this long. */
export const AFTER_MOVE_OUT_DAYS = 180;

export type Account = typeof sarePortalAccounts.$inferSelect;
export type Person = typeof sarePeople.$inferSelect;
export type PartyRow = typeof sareLeaseParties.$inferSelect;

export type ResidentLease = typeof sareLeases.$inferSelect & {
  unit: typeof sareUnits.$inferSelect;
  property: typeof sareProperties.$inferSelect;
  /** This person's own place on the lease. */
  personId: string;
  role: PartyRole;
  isPrimary: boolean;
  parties: PartyRow[];
  /** Roommates and co-signers pay; an occupant (a partner, a child) does not see the money. */
  seesMoney: boolean;
  /** People who live there ask for repairs; a co-signer does not. */
  livesThere: boolean;
};

export type Resident = { ctx: BusinessContext; account: Account; person: Person; name: string; leases: ResidentLease[] };

/** The people this email belongs to, newest record first. */
function peopleWithEmail(s: Scope, email: string): Promise<Person[]> {
  return s.db.select().from(sarePeople).where(and(s.where(sarePeople), eq(sql`lower(trim(${sarePeople.email}))`, email))).orderBy(desc(sarePeople.createdAt));
}

const STATUS_ORDER: Record<string, number> = { current: 0, notice: 0, future: 1, past: 2 };

/** The leases these people may open: the ones running or coming, and a recently ended one. */
export async function openLeases(s: Scope, personIds: string[], day = today()): Promise<ResidentLease[]> {
  if (!personIds.length) return [];
  const rows = await s.db
    .select({ lease: sareLeases, party: sareLeaseParties, unit: sareUnits, property: sareProperties })
    .from(sareLeaseParties)
    .innerJoin(sareLeases, and(eq(sareLeases.id, sareLeaseParties.leaseId), isNull(sareLeases.archivedAt)))
    .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
    .innerJoin(sareProperties, eq(sareProperties.id, sareUnits.propertyId))
    .where(and(s.where(sareLeaseParties), inArray(sareLeaseParties.personId, personIds), or(ne(sareLeases.status, 'past'), gte(sareLeases.endDate, addDays(day, -AFTER_MOVE_OUT_DAYS)))));
  // A future lease with no lease document yet is only a name pencilled in (RE-21).
  const mine = rows.filter((r) => r.lease.status !== 'future' || r.lease.signing !== null);
  const leaseIds = [...new Set(mine.map((r) => r.lease.id))];
  const parties = leaseIds.length ? await s.db.select().from(sareLeaseParties).where(and(s.where(sareLeaseParties), inArray(sareLeaseParties.leaseId, leaseIds))) : [];
  const roleRank: Record<PartyRole, number> = { resident: 0, occupant: 1, cosigner: 2 };
  return leaseIds
    .map((id): ResidentLease => {
      const own = mine.filter((r) => r.lease.id === id).sort((a, b) => roleRank[a.party.role] - roleRank[b.party.role])[0];
      const { role } = own.party;
      return { ...own.lease, unit: own.unit, property: own.property, personId: own.party.personId, role, isPrimary: own.party.isPrimary, parties: parties.filter((p) => p.leaseId === id), seesMoney: role !== 'occupant', livesThere: role !== 'cosigner' };
    })
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (b.startDate ?? '').localeCompare(a.startDate ?? ''));
}

/**
 * Can someone with this email use the portal at all? Returns the person it would open. An email two
 * different people on a lease share opens nothing: whoever reads that mailbox would see, and could
 * pay from, both. The office sees those under "Who can sign in" and gives each their own.
 */
export async function residentForEmail(s: Scope, email: string): Promise<{ person: Person; leases: ResidentLease[] } | null> {
  const people = await peopleWithEmail(s, email);
  const leases = await openLeases(s, people.map((p) => p.id));
  if (!leases.length) return null;
  const onLease = people.filter((p) => leases.some((l) => l.parties.some((party) => party.personId === p.id)));
  if (new Set(onLease.map((p) => fullName(p).toLowerCase())).size > 1) return null;
  return { person: people.find((p) => p.id === leases[0].personId)!, leases };
}

/** The resident behind an account, or null when nothing is theirs any more. */
export async function loadResident(ctx: BusinessContext, account: Account): Promise<Resident | null> {
  if (account.disabledAt || account.archivedAt) return null;
  const found = await withScope(ctx, P.propertiesRead, (s) => residentForEmail(s, account.email));
  if (!found) return null;
  const name = fullName(found.person);
  return { ctx: asPortalPerson(ctx, name), account, person: found.person, name, leases: found.leases };
}

/** The lease a page opens on: the one they live under, else the next one, else the last. */
export function mainLease(r: Resident): ResidentLease {
  return r.leases[0];
}

/** A lease named in a form or an address, only if it is theirs. */
export function ownLease(r: Resident, leaseId: string): ResidentLease {
  const lease = r.leases.find((l) => l.id === leaseId);
  if (!lease) throw new NotFoundError('That lease was not found.');
  return lease;
}

export function payableLeases(r: Resident): ResidentLease[] {
  return r.leases.filter((l) => l.seesMoney);
}

/** Their own person ids: one, except when two records share this email. */
export function ownPersonIds(r: Resident): string[] {
  return [...new Set(r.leases.map((l) => l.personId))];
}

export function livesNow(lease: ResidentLease): boolean {
  return lease.livesThere && isActive(lease.status);
}
