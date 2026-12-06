/** Units, leases and the people on them: the lists and the detail pages. Read only. */
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { NotFoundError } from '@/core/errors';
import { addDays } from '../rules';
import { sareDepositDeductions, sareInspections, sareLeaseParties, sareLeases, sarePeople, sareProperties, sareUnits, sareUnitTurns, sareWorkOrders, type LeaseStatus } from '../schema';
import { ENDING_SOON_DAYS } from './dashboard';
import { leaseNames, today } from './portfolio';

export const PAGE_SIZE = 50;

/** No list has more pages than this; a larger number in the URL is treated as page 1. */
const MAX_PAGE = 10_000;

export function pageOf(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= MAX_PAGE ? n : 1;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An id from a URL or a form: anything that is not an id is simply "not found". */
export function requireId(id: string, what: string): string {
  if (!UUID.test(id)) throw new NotFoundError(`That ${what} was not found.`);
  return id;
}

export type Person = typeof sarePeople.$inferSelect;
export type Party = typeof sareLeaseParties.$inferSelect & { person: Person };

/** Everyone on these leases, residents first, the rent holder at the top. */
export async function partiesOf(s: Scope, leaseIds: string[]): Promise<Map<string, Party[]>> {
  const out = new Map<string, Party[]>();
  if (leaseIds.length === 0) return out;
  const rows = await s.db
    .select({ party: sareLeaseParties, person: sarePeople })
    .from(sareLeaseParties)
    .innerJoin(sarePeople, eq(sarePeople.id, sareLeaseParties.personId))
    .where(and(s.where(sareLeaseParties), inArray(sareLeaseParties.leaseId, leaseIds)))
    .orderBy(sql`case ${sareLeaseParties.role} when 'resident' then 0 when 'occupant' then 1 else 2 end`, desc(sareLeaseParties.isPrimary), asc(sarePeople.lastName));
  for (const { party, person } of rows) out.set(party.leaseId, [...(out.get(party.leaseId) ?? []), { ...party, person }]);
  return out;
}

export async function getUnitDetail(s: Scope, unitId: string) {
  requireId(unitId, 'unit');
  const [row] = await s.db.select({ unit: sareUnits, property: sareProperties }).from(sareUnits).innerJoin(sareProperties, eq(sareProperties.id, sareUnits.propertyId)).where(and(s.where(sareUnits), eq(sareUnits.id, unitId)));
  if (!row) throw new NotFoundError('That unit was not found.');
  const [leases, workOrders, turns, inspections] = await Promise.all([
    s.db.select().from(sareLeases).where(and(s.where(sareLeases), eq(sareLeases.unitId, unitId))).orderBy(desc(sareLeases.startDate)),
    s.db.select().from(sareWorkOrders).where(and(s.where(sareWorkOrders), eq(sareWorkOrders.unitId, unitId))).orderBy(desc(sareWorkOrders.requestedAt)).limit(15),
    s.db.select().from(sareUnitTurns).where(and(s.where(sareUnitTurns), eq(sareUnitTurns.unitId, unitId))).orderBy(desc(sareUnitTurns.moveOutDate)),
    s.db.select().from(sareInspections).where(and(s.where(sareInspections), eq(sareInspections.unitId, unitId))).orderBy(desc(sareInspections.day)),
  ]);
  const [parties, [orderCount]] = await Promise.all([
    partiesOf(s, leases.filter((l) => l.status !== 'past').map((l) => l.id)),
    s.db.select({ n: sql<number>`count(*)::int` }).from(sareWorkOrders).where(and(s.where(sareWorkOrders), eq(sareWorkOrders.unitId, unitId))),
  ]);
  const names = await leaseNames(s, leases.map((l) => l.id));
  return { ...row, leases, parties, names, workOrders, workOrderCount: orderCount.n, turns, inspections };
}

export async function getLeaseDetail(s: Scope, leaseId: string) {
  requireId(leaseId, 'lease');
  const [row] = await s.db
    .select({ lease: sareLeases, unit: sareUnits, property: sareProperties })
    .from(sareLeases)
    .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
    .innerJoin(sareProperties, eq(sareProperties.id, sareUnits.propertyId))
    .where(and(s.where(sareLeases), eq(sareLeases.id, leaseId)));
  if (!row) throw new NotFoundError('That lease was not found.');
  const [parties, deductions] = await Promise.all([
    partiesOf(s, [leaseId]),
    s.db.select().from(sareDepositDeductions).where(and(s.where(sareDepositDeductions), eq(sareDepositDeductions.leaseId, leaseId))).orderBy(asc(sareDepositDeductions.createdAt)),
  ]);
  return { ...row, parties: parties.get(leaseId) ?? [], deductions };
}

export type LeaseFilter = { status?: string; year?: string; q?: string; page: number };
export const LEASE_FILTERS = ['active', 'notice', 'future', 'ending', 'past', 'all'] as const;

/** Leases, newest first. "active" = people living there now; "ending" = ends within 90 days. */
export async function listLeases(s: Scope, filter: LeaseFilter) {
  const day = today();
  const statusWhere = (() => {
    switch (filter.status) {
      case 'notice': return eq(sareLeases.status, 'notice');
      case 'future': return eq(sareLeases.status, 'future');
      case 'past': return eq(sareLeases.status, 'past');
      case 'all': return undefined;
      case 'ending': return and(inArray(sareLeases.status, ['current', 'notice']), gte(sareLeases.endDate, day), lte(sareLeases.endDate, addDays(day, ENDING_SOON_DAYS)));
      default: return inArray(sareLeases.status, ['current', 'notice'] as LeaseStatus[]);
    }
  })();
  const q = filter.q?.trim();
  // A search matches the unit name or anyone on the lease.
  const matching = q
    ? sql`(${ilike(sareUnits.name, `%${q}%`)} or exists (select 1 from ${sareLeaseParties} lp join ${sarePeople} pe on pe.id = lp.person_id where lp.lease_id = ${sareLeases.id} and (pe.first_name || ' ' || pe.last_name) ilike ${`%${q}%`}))`
    : undefined;
  const where = and(s.where(sareLeases), statusWhere, filter.year ? eq(sareLeases.leaseYear, filter.year) : undefined, matching);
  const [rows, [count], years] = await Promise.all([
    s.db
      .select({ lease: sareLeases, unitName: sareUnits.name, kind: sareProperties.kind })
      .from(sareLeases)
      .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
      .innerJoin(sareProperties, eq(sareProperties.id, sareUnits.propertyId))
      .where(where)
      .orderBy(desc(sareLeases.startDate), asc(sareUnits.name), asc(sareLeases.id))
      .limit(PAGE_SIZE)
      .offset((filter.page - 1) * PAGE_SIZE),
    s.db.select({ n: sql<number>`count(*)::int` }).from(sareLeases).innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId)).where(where),
    s.db.selectDistinct({ year: sareLeases.leaseYear }).from(sareLeases).where(s.where(sareLeases)).orderBy(desc(sareLeases.leaseYear)),
  ]);
  const ids = rows.map((r) => r.lease.id);
  const [names, parties] = await Promise.all([leaseNames(s, ids), partiesOf(s, ids)]);
  return {
    rows: rows.map((r) => ({ ...r, name: names.get(r.lease.id) ?? null, residents: (parties.get(r.lease.id) ?? []).filter((p) => p.role === 'resident').length, cosigners: (parties.get(r.lease.id) ?? []).filter((p) => p.role === 'cosigner').length })),
    total: count.n,
    years: years.map((y) => y.year).filter((y): y is string => !!y),
  };
}

/** People (residents and co-signers) by name, email or phone, with the lease they are on most recently. */
export async function listPeople(s: Scope, filter: { q?: string; role?: string; page: number }) {
  const q = filter.q?.trim();
  const matching = q ? or(ilike(sql`${sarePeople.firstName} || ' ' || ${sarePeople.lastName}`, `%${q}%`), ilike(sarePeople.email, `%${q}%`), ilike(sarePeople.phone, `%${q}%`)) : undefined;
  const roleWhere = filter.role === 'resident' || filter.role === 'cosigner' ? sql`exists (select 1 from ${sareLeaseParties} lp where lp.person_id = ${sarePeople.id} and lp.role = ${filter.role})` : undefined;
  const where = and(s.where(sarePeople), matching, roleWhere);
  const [people, [count]] = await Promise.all([
    s.db.select().from(sarePeople).where(where).orderBy(asc(sarePeople.lastName), asc(sarePeople.firstName), asc(sarePeople.id)).limit(PAGE_SIZE).offset((filter.page - 1) * PAGE_SIZE),
    s.db.select({ n: sql<number>`count(*)::int` }).from(sarePeople).where(where),
  ]);
  const latest = await latestLeaseOf(s, people.map((p) => p.id));
  return { rows: people.map((person) => ({ person, latest: latest.get(person.id) ?? null })), total: count.n };
}

type PersonLease = { leaseId: string; role: string; status: LeaseStatus; leaseYear: string | null; startDate: string | null; endDate: string | null; unitId: string; unitName: string };

async function leasesOfPeople(s: Scope, personIds: string[]): Promise<Map<string, PersonLease[]>> {
  const out = new Map<string, PersonLease[]>();
  if (personIds.length === 0) return out;
  const rows = await s.db
    .select({ personId: sareLeaseParties.personId, leaseId: sareLeases.id, role: sareLeaseParties.role, status: sareLeases.status, leaseYear: sareLeases.leaseYear, startDate: sareLeases.startDate, endDate: sareLeases.endDate, unitId: sareUnits.id, unitName: sareUnits.name })
    .from(sareLeaseParties)
    .innerJoin(sareLeases, eq(sareLeases.id, sareLeaseParties.leaseId))
    .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
    .where(and(s.where(sareLeaseParties), inArray(sareLeaseParties.personId, personIds)))
    .orderBy(desc(sareLeases.startDate));
  for (const { personId, ...lease } of rows) out.set(personId, [...(out.get(personId) ?? []), lease]);
  return out;
}

async function latestLeaseOf(s: Scope, personIds: string[]): Promise<Map<string, PersonLease>> {
  const all = await leasesOfPeople(s, personIds);
  return new Map([...all].map(([personId, leases]) => [personId, leases[0]]));
}

export async function getPerson(s: Scope, personId: string) {
  requireId(personId, 'person');
  const [person] = await s.db.select().from(sarePeople).where(and(s.where(sarePeople), eq(sarePeople.id, personId)));
  if (!person) throw new NotFoundError('That person was not found.');
  const leases = (await leasesOfPeople(s, [personId])).get(personId) ?? [];
  return { person, leases };
}
