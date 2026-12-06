/**
 * The portfolio as it stands today: every unit with the lease people live under now and the lease
 * (if any) that covers next lease year. The dashboard, the property pages, the rent roll and the
 * vacancy board are all views of this one answer, so their numbers always agree.
 */
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { agingBucket, coversLeaseYear, dayInZone, isActive, leaseYearStart, type AgingBuckets } from '../rules';
import { sareLeaseParties, sareLeases, sareLedgerEntries, sarePeople, sareProperties, sareUnits } from '../schema';

export type Property = typeof sareProperties.$inferSelect;
export type Unit = typeof sareUnits.$inferSelect;
export type Lease = typeof sareLeases.$inferSelect;

export type UnitState = {
  unit: Unit;
  property: Property;
  /** The lease people live under today (current or on notice). */
  active: Lease | null;
  /** The lease covering next lease year: the active one if it runs that long, else a future lease with a lease document. */
  next: Lease | null;
  /** A future resident entered for next year with no lease document yet (not counted as leased). */
  pencilled: Lease | null;
  /** The name shown for a lease: the resident who holds the rent. */
  activeName: string | null;
  nextName: string | null;
};

export type Portfolio = { today: string; thisYear: number; nextYear: number; properties: Property[]; units: UnitState[] };

export function today(now: Date = new Date()): string {
  return dayInZone(now);
}

/** "Ana Lee", or a business name. */
export function fullName(person: { firstName: string; lastName: string }): string {
  return `${person.firstName} ${person.lastName}`.trim() || 'Unnamed';
}

/** Person id → their name. */
export async function personNames(s: Scope, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await s.db.select({ id: sarePeople.id, firstName: sarePeople.firstName, lastName: sarePeople.lastName }).from(sarePeople).where(and(s.where(sarePeople), inArray(sarePeople.id, [...new Set(ids)])));
  return new Map(rows.map((r) => [r.id, fullName(r)]));
}

/** Lease id → the name of the resident who holds the rent (plus "+2" for roommates). */
export async function leaseNames(s: Scope, leaseIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (leaseIds.length === 0) return out;
  const rows = await s.db
    .select({ leaseId: sareLeaseParties.leaseId, isPrimary: sareLeaseParties.isPrimary, firstName: sarePeople.firstName, lastName: sarePeople.lastName })
    .from(sareLeaseParties)
    .innerJoin(sarePeople, eq(sarePeople.id, sareLeaseParties.personId))
    .where(and(s.where(sareLeaseParties), inArray(sareLeaseParties.leaseId, leaseIds), eq(sareLeaseParties.role, 'resident')))
    .orderBy(asc(sarePeople.lastName));
  const byLease = new Map<string, typeof rows>();
  for (const row of rows) byLease.set(row.leaseId, [...(byLease.get(row.leaseId) ?? []), row]);
  for (const [leaseId, residents] of byLease) {
    const primary = residents.find((r) => r.isPrimary) ?? residents[0];
    out.set(leaseId, residents.length > 1 ? `${fullName(primary)} +${residents.length - 1}` : fullName(primary));
  }
  return out;
}

export async function loadPortfolio(s: Scope, now: Date = new Date()): Promise<Portfolio> {
  const day = today(now);
  const thisYear = leaseYearStart(day);
  const nextYear = thisYear + 1;
  const [properties, units, leases] = await Promise.all([
    s.db.select().from(sareProperties).where(s.where(sareProperties)).orderBy(asc(sareProperties.kind), asc(sareProperties.name)),
    s.db.select().from(sareUnits).where(s.where(sareUnits)).orderBy(asc(sareUnits.name)),
    s.db.select().from(sareLeases).where(and(s.where(sareLeases), ne(sareLeases.status, 'past'))),
  ]);
  const names = await leaseNames(s, leases.map((l) => l.id));
  const propertyById = new Map(properties.map((p) => [p.id, p]));
  const byUnit = new Map<string, Lease[]>();
  for (const lease of leases) byUnit.set(lease.unitId, [...(byUnit.get(lease.unitId) ?? []), lease]);

  const states = units.map((unit): UnitState => {
    const mine = byUnit.get(unit.id) ?? [];
    const active = mine.find((l) => isActive(l.status)) ?? null;
    const futures = mine.filter((l) => l.status === 'future' && coversLeaseYear(l, nextYear));
    const next = (active && coversLeaseYear(active, nextYear) ? active : null) ?? futures.find((l) => l.signing) ?? null;
    const pencilled = next ? null : (futures[0] ?? null);
    return { unit, property: propertyById.get(unit.propertyId)!, active, next, pencilled, activeName: active ? (names.get(active.id) ?? null) : null, nextName: next ? (names.get(next.id) ?? null) : null };
  });
  // Residential first, then by unit name with numbers in order (N201 before N1001).
  states.sort((a, b) => a.property.kind.localeCompare(b.property.kind) * -1 || a.property.name.localeCompare(b.property.name) || a.unit.name.localeCompare(b.unit.name, 'en', { numeric: true }));
  return { today: day, thisYear, nextYear, properties, units: states };
}

export type Balance = { leaseId: string | null; unitId: string | null; personId: string | null; owedCents: number; aging: AgingBuckets };

/**
 * What is owed today: the unpaid part of every charge dated today or earlier (AppFolio's "amount
 * receivable"), per lease and person charged. Aged by how long ago each charge was made.
 */
export async function loadBalances(s: Scope, day: string = today()): Promise<Balance[]> {
  const unpaid = sql<number>`(${sareLedgerEntries.amountCents} - coalesce(${sareLedgerEntries.paidCents}, 0))`;
  const rows = await s.db
    .select({ leaseId: sareLedgerEntries.leaseId, unitId: sareLedgerEntries.unitId, personId: sareLedgerEntries.personId, day: sareLedgerEntries.day, cents: sql<number>`sum(${unpaid})::bigint` })
    .from(sareLedgerEntries)
    .where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.kind, 'charge'), sql`${sareLedgerEntries.day} <= ${day}`, sql`${unpaid} <> 0`))
    .groupBy(sareLedgerEntries.leaseId, sareLedgerEntries.unitId, sareLedgerEntries.personId, sareLedgerEntries.day);
  const byKey = new Map<string, Balance>();
  for (const row of rows) {
    const key = `${row.leaseId ?? ''}|${row.unitId ?? ''}|${row.personId ?? ''}`;
    const balance = byKey.get(key) ?? { leaseId: row.leaseId, unitId: row.unitId, personId: row.personId, owedCents: 0, aging: { current: 0, days31to60: 0, over60: 0 } };
    const cents = Number(row.cents);
    balance.owedCents += cents;
    balance.aging[agingBucket(row.day, day)] += cents;
    byKey.set(key, balance);
  }
  return [...byKey.values()].filter((b) => b.owedCents !== 0);
}

/** Adds balances together by a key (for example per lease). */
export function mergeBalances(balances: Balance[], keyOf: (b: Balance) => string): Balance[] {
  const byKey = new Map<string, Balance>();
  for (const b of balances) {
    const key = keyOf(b);
    const sum = byKey.get(key) ?? { ...b, personId: null, owedCents: 0, aging: { current: 0, days31to60: 0, over60: 0 } };
    sum.owedCents += b.owedCents;
    sum.aging.current += b.aging.current;
    sum.aging.days31to60 += b.aging.days31to60;
    sum.aging.over60 += b.aging.over60;
    byKey.set(key, sum);
  }
  return [...byKey.values()];
}
