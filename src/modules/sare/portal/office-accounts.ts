/** The office's list of who can sign in to the portal, and switching one person's access off. */
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { sareLeaseParties, sareLeases, sarePeople, sareUnits, type PartyRole } from '../schema';
import { portalAccountEntity } from './entities';
import { sarePortalAccounts } from './schema';

export type AccessRow = {
  personId: string; name: string; email: string | null; unitName: string; role: PartyRole; leaseId: string;
  accountId: string | null; lastSignInAt: Date | null; disabled: boolean;
  /** Someone else on a lease uses the same email, so neither can sign in. */
  sharesEmail: boolean;
};
export type AccessFilter = 'all' | 'joined' | 'waiting' | 'no-email' | 'shared' | 'off';

const inFilter: Record<AccessFilter, (r: AccessRow) => boolean> = {
  all: () => true,
  joined: (r) => r.lastSignInAt !== null && !r.disabled,
  waiting: (r) => r.lastSignInAt === null && r.email !== null && !r.disabled && !r.sharesEmail,
  'no-email': (r) => r.email === null,
  shared: (r) => r.sharesEmail,
  off: (r) => r.disabled,
};
export const ACCESS_FILTERS = Object.keys(inFilter) as AccessFilter[];

/** Everyone on a lease that runs now or starts later, with whether they have signed in. */
export async function portalAccess(s: Scope): Promise<AccessRow[]> {
  const rows = await s.db
    .select({
      personId: sarePeople.id, firstName: sarePeople.firstName, lastName: sarePeople.lastName, email: sarePeople.email, unitName: sareUnits.name, role: sareLeaseParties.role, leaseId: sareLeases.id,
      accountId: sarePortalAccounts.id, lastSignInAt: sarePortalAccounts.lastSignInAt, disabledAt: sarePortalAccounts.disabledAt,
    })
    .from(sareLeaseParties)
    .innerJoin(sarePeople, and(eq(sarePeople.id, sareLeaseParties.personId), isNull(sarePeople.archivedAt)))
    .innerJoin(sareLeases, and(eq(sareLeases.id, sareLeaseParties.leaseId), isNull(sareLeases.archivedAt)))
    .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
    .leftJoin(sarePortalAccounts, and(s.where(sarePortalAccounts), eq(sarePortalAccounts.email, sql`lower(trim(${sarePeople.email}))`)))
    .where(and(s.where(sareLeaseParties), inArray(sareLeases.status, ['current', 'notice', 'future'])))
    .orderBy(asc(sareUnits.name), desc(sareLeases.startDate), asc(sarePeople.lastName));
  const seen = new Map<string, AccessRow>();
  for (const { firstName, lastName, disabledAt, email, ...row } of rows) {
    if (!seen.has(row.personId)) seen.set(row.personId, { ...row, email: email?.trim() || null, name: `${firstName} ${lastName}`.trim(), disabled: disabledAt !== null, sharesEmail: false });
  }
  const people = [...seen.values()];
  const namesByEmail = new Map<string, Set<string>>();
  for (const { email, name } of people) if (email) namesByEmail.set(email.toLowerCase(), new Set([...(namesByEmail.get(email.toLowerCase()) ?? []), name.toLowerCase()]));
  return people.map((p) => ({ ...p, sharesEmail: p.email !== null && namesByEmail.get(p.email.toLowerCase())!.size > 1 }));
}

export const filterAccess = (rows: AccessRow[], filter: AccessFilter): AccessRow[] => rows.filter(inFilter[filter]);

/** Off: every open sign-in stops working at once (each request checks this), and no new one is possible. */
export function setPortalAccess(ctx: BusinessContext, accountId: string, on: boolean): Promise<void> {
  return withScope(ctx, P.portalWrite, async (s) => {
    const [row] = isUuid(accountId) ? await s.db.select({ id: sarePortalAccounts.id }).from(sarePortalAccounts).where(and(s.where(sarePortalAccounts), eq(sarePortalAccounts.id, accountId))) : [];
    if (!row) throw new NotFoundError('That account was not found.');
    await updateRecord(s, portalAccountEntity, row.id, { disabledAt: on ? null : new Date() });
  });
}
