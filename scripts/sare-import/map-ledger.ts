/** The ledger: charges (Charge Detail) and receipts (Receivables Activity), each tied to a unit, a lease and a person where it can be. */
import { cents, day, hashKey, nameKey, str } from './lib';
import type { LeaseIndex, LeaseRef } from './map-leases';
import { uniqueKeys, withGroups, type MapContext, type Row, type Source } from './map-shared';
import type { UnitIndex } from './map-units';

type LeaseMatch = { leaseId: string | null; personId: string | null };
const NO_LEASE: LeaseMatch = { leaseId: null, personId: null };

/** How far a date is from a lease's term (0 when inside it). */
function distance(lease: LeaseRef, date: string): number {
  if (lease.start && date < lease.start) return Date.parse(lease.start) - Date.parse(date);
  if (lease.end && date > lease.end) return Date.parse(date) - Date.parse(lease.end);
  return 0;
}

/** The lease a charge or receipt belongs to: on that unit, naming that person, nearest in time. */
function leaseFor(leasesByUnit: Map<string, LeaseRef[]>, unitName: string, who: string, date: string): LeaseMatch {
  const all = leasesByUnit.get(unitName) ?? [];
  if (all.length === 0) return NO_LEASE;
  // The name exactly as AppFolio writes it first (one person can be entered twice, spelled two ways), then the same words.
  const key = nameKey(who);
  const exact = all.filter((l) => l.exact.has(who.trim()));
  const named = exact.length ? exact : all.filter((l) => l.names.has(key));
  const pool = named.length ? named : all;
  const lease = [...pool].sort((a, b) => distance(a, date) - distance(b, date))[0];
  return { leaseId: lease.id, personId: lease.exact.get(who.trim()) ?? lease.names.get(key) ?? null };
}

/** The one unit a person has ever leased (null when none or several): commercial receipts name only the property. */
function payerUnits(leasesByUnit: Map<string, LeaseRef[]>, units: Map<string, Row>): (who: string) => Row | null {
  const unitsOfName = new Map<string, Set<string>>();
  for (const [unitName, list] of leasesByUnit) for (const l of list) for (const n of l.names.keys()) unitsOfName.set(n, (unitsOfName.get(n) ?? new Set()).add(unitName));
  return (who) => {
    const found = unitsOfName.get(nameKey(who));
    return found && found.size === 1 ? units.get([...found][0])! : null;
  };
}

export function mapLedger(ctx: MapContext, src: Source, unitIndex: UnitIndex, leaseIndex: LeaseIndex): Row[] {
  const { findUnit, units } = unitIndex;
  const { leasesByUnit } = leaseIndex;
  const unitOfPayer = payerUnits(leasesByUnit, units);
  const ledger: Row[] = [];
  const chargeKey = uniqueKeys();
  for (const row of src.charges) {
    const date = day(row['Charge Date']);
    const amount = cents(row['Charge Amount']);
    if (!date || amount == null) continue;
    const unit = findUnit(row['Unit']);
    if (!unit) ctx.skip('charge with no unit (kept, not tied to a lease)');
    ledger.push({
      ...ctx.base(chargeKey(`charge:${hashKey(date, row['Account Name'], row['Charged to'], row['Charge Amount'], row['Unit'], row['Charge Description'], row['Created At'])}`)),
      ...(unit ? leaseFor(leasesByUnit, String(unit.name), row['Charged to'] ?? '', date) : NO_LEASE), unitId: unit?.id ?? null, day: date, kind: 'charge', account: str(row['Account Name'], 200),
      description: str(row['Charge Description'], 500), amountCents: amount, paidCents: cents(row['Paid Amount']) ?? 0, paymentType: str(row['Receipt Type'], 100), reference: str(row['Receipt Reference'], 200), party: str(row['Charged to'], 200),
    });
  }
  const receiptKey = uniqueKeys();
  for (const { row, group } of withGroups(src.receipts, 'Property')) {
    const date = day(row['Receipt Date']);
    const amount = cents(row['Receipt Amount']);
    if (!date || amount == null) continue;
    const unit = findUnit((row['Property'] ?? '').split('|')[0]) ?? unitOfPayer(row['Payee'] ?? '');
    if (!unit) ctx.skip('receipt with no unit (kept, not tied to a lease)');
    ledger.push({
      ...ctx.base(receiptKey(`receipt:${hashKey(date, row['Payee'], row['Receipt Amount'], row['Reference'], row['Property'], row['Remarks'])}`)),
      ...(unit ? leaseFor(leasesByUnit, String(unit.name), row['Payee'] ?? '', date) : NO_LEASE), unitId: unit?.id ?? null, day: date, kind: 'payment', account: null,
      description: str(row['Remarks'], 500), amountCents: amount, paidCents: null, paymentType: str(row['Payment Type'] || group, 100), reference: str(row['Reference'], 200), party: str(row['Payee'], 200),
    });
  }
  return ledger;
}
