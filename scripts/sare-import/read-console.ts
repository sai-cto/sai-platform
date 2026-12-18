/** What the console runs and the resident portal uses, read from the database before an import. */
import { and, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import type { Scope } from '../../src/core/db/scope';
import { sareAutopays, sareConversations, sareEmergencyContacts, sarePaymentAllocations, sareRentPayments, sareResidentNotices } from '../../src/modules/sare/portal/schema';
import { sareLeaseParties, sareLeases, sareLedgerEntries, sarePeople } from '../../src/modules/sare/schema';
import type { ConsoleLease, LedgerHere } from './console-leases';

/** Leases made in the console or switched to it, and the AppFolio lines already on them. */
export async function loadConsoleLeases(s: Scope): Promise<{ leases: ConsoleLease[]; ledger: Map<string, LedgerHere> }> {
  const leases = await s.db.select().from(sareLeases).where(and(s.where(sareLeases), or(isNull(sareLeases.afKey), isNotNull(sareLeases.billedHereFrom))));
  if (!leases.length) return { leases: [], ledger: new Map() };
  const ids = leases.map((l) => l.id);
  const [people, lines, paid] = await Promise.all([
    s.db.select({ leaseId: sareLeaseParties.leaseId, id: sarePeople.id, firstName: sarePeople.firstName, lastName: sarePeople.lastName }).from(sareLeaseParties).innerJoin(sarePeople, eq(sarePeople.id, sareLeaseParties.personId)).where(and(s.where(sareLeaseParties, 'include'), inArray(sareLeaseParties.leaseId, ids))),
    s.db.select({ id: sareLedgerEntries.id, paidCents: sareLedgerEntries.paidCents }).from(sareLedgerEntries).where(and(s.where(sareLedgerEntries, 'include'), inArray(sareLedgerEntries.leaseId, ids), isNotNull(sareLedgerEntries.afKey))),
    s.db.selectDistinct({ id: sarePaymentAllocations.chargeEntryId }).from(sarePaymentAllocations).where(s.where(sarePaymentAllocations, 'include')),
  ]);
  const paidHere = new Set(paid.map((p) => p.id));
  return {
    leases: leases.map((l) => ({ id: l.id, unitId: l.unitId, startDate: l.startDate, endDate: l.endDate, fromAppFolio: l.afKey !== null, billedHereFrom: l.billedHereFrom, people: people.filter((p) => p.leaseId === l.id).map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}` })) })),
    ledger: new Map(lines.map((l) => [l.id, { id: l.id, paidCents: l.paidCents ?? 0, paidHere: paidHere.has(l.id) }])),
  };
}

/** AppFolio's ledger lines that money was matched to here (a charge paid here, a payment used here): the clean-up leaves them. */
export async function linesInUse(s: Scope): Promise<Set<string>> {
  const rows = await s.db.select({ charge: sarePaymentAllocations.chargeEntryId, payment: sarePaymentAllocations.paymentEntryId }).from(sarePaymentAllocations).where(s.where(sarePaymentAllocations, 'include'));
  return new Set(rows.flatMap((r) => [r.charge, r.payment]));
}

/** People the clean-up must leave: known to the resident portal, or on one of these leases. */
export async function peopleInUse(s: Scope, leaseIds: string[]): Promise<Set<string>> {
  const used = new Set<string>();
  for (const t of [sareConversations, sareEmergencyContacts, sareResidentNotices, sareRentPayments, sareAutopays]) {
    for (const r of await s.db.selectDistinct({ id: t.personId }).from(t).where(s.where(t, 'include'))) used.add(r.id);
  }
  if (leaseIds.length) for (const r of await s.db.selectDistinct({ id: sareLeaseParties.personId }).from(sareLeaseParties).where(and(s.where(sareLeaseParties, 'include'), inArray(sareLeaseParties.leaseId, leaseIds)))) used.add(r.id);
  return used;
}
