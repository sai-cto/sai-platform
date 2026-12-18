/**
 * Keeps a fresh AppFolio import away from the leases the console runs (src/modules/sare/switchover.ts).
 * Pure: takes the mapped rows and what is in the database, returns the rows to write and the rows
 * the clean-up must not remove.
 *
 *  - The lease, the people on it and their details are the console's: not overwritten, not removed.
 *  - AppFolio's charges from the month the console bills it are left out: that is the double rent.
 *  - Its charges from before are still updated, unless money was put on them here.
 *  - Its payments are always kept. One that comes in after the switch is shown on Billing.
 *  - The same stay entered in AppFolio again (a renewal typed in both, or dates corrected there) is
 *    not loaded as a second lease; its lines go to the console's lease.
 */
import { nameKey } from './lib';
import type { Mapped, Row, TableKey } from './map-shared';

export type ConsoleLease = {
  id: string; unitId: string; startDate: string | null; endDate: string | null;
  /** False for a lease made in the console, which AppFolio never bills. */
  fromAppFolio: boolean;
  billedHereFrom: string | null;
  people: { id: string; name: string }[];
};
export type LedgerHere = { id: string; paidCents: number; paidHere: boolean };
export type Kept = Partial<Record<TableKey, Set<string>>>;

type Lease = Row & { unitId: string; status: string; startDate: string | null; endDate: string | null };
type Party = Row & { leaseId: string; personId: string };
type Line = Row & { leaseId: string | null; personId: string | null; day: string; kind: string; party: string | null; paidCents: number | null };

const overlaps = (a: { startDate: string | null; endDate: string | null }, b: { startDate: string | null; endDate: string | null }) =>
  (a.startDate ?? '0000') <= (b.endDate ?? '9999') && (b.startDate ?? '0000') <= (a.endDate ?? '9999');

/** The console lease this AppFolio lease is the same stay as: same unit, someone in common, same start or overlapping dates. */
function sameStay(lease: Lease, names: Set<string>, mine: ConsoleLease[]): ConsoleLease | undefined {
  return mine.find((c) => c.unitId === lease.unitId && c.people.some((p) => names.has(nameKey(p.name))) && ((c.startDate !== null && c.startDate === lease.startDate) || (lease.status !== 'past' && overlaps(c, lease))));
}

/** Does AppFolio's charge fall in a month the console bills? */
const billedByConsole = (lease: ConsoleLease, line: Line) => line.kind === 'charge' && (!lease.fromAppFolio || (lease.billedHereFrom !== null && line.day.slice(0, 7) >= lease.billedHereFrom));

export function keepConsoleLeases(mapped: Mapped, mine: ConsoleLease[], ledgerHere: Map<string, LedgerHere>): { mapped: Mapped; kept: Kept } {
  if (!mine.length) return { mapped, kept: {} };
  const skipped = { ...mapped.skipped };
  const note = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const own = new Map(mine.map((c) => [c.id, c]));
  const ownPeople = new Set(mine.flatMap((c) => c.people.map((p) => p.id)));
  const nameOf = new Map(mapped.rows.people.map((p) => [p.id, nameKey(`${p.firstName} ${p.lastName}`)]));
  const parties = mapped.rows.parties as Party[];
  const namesOn = new Map<string, Set<string>>();
  for (const p of parties) namesOn.set(p.leaseId, (namesOn.get(p.leaseId) ?? new Set()).add(nameOf.get(p.personId) ?? ''));

  const twins = new Map<string, ConsoleLease>();
  for (const lease of mapped.rows.leases as Lease[]) {
    if (own.has(lease.id)) continue;
    const twin = sameStay(lease, namesOn.get(lease.id) ?? new Set(), mine);
    if (twin) { twins.set(lease.id, twin); note('lease the console already has (not loaded a second time)'); }
  }

  const keptLines = new Set<string>();
  const ledger = (mapped.rows.ledger as Line[]).flatMap((row): Line[] => {
    const twin = row.leaseId ? twins.get(row.leaseId) : undefined;
    const lease = twin ?? (row.leaseId ? own.get(row.leaseId) : undefined);
    if (!lease) return [row];
    const here = ledgerHere.get(row.id);
    if (billedByConsole(lease, row)) {
      note('AppFolio charge for a lease the console bills (left out)');
      if (here) keptLines.add(row.id);
      return [];
    }
    if (here && (here.paidHere || here.paidCents > (row.paidCents ?? 0))) { keptLines.add(row.id); return []; }
    if (!twin) return [row];
    const person = lease.people.find((p) => nameKey(p.name) === nameKey(row.party ?? ''));
    return [{ ...row, leaseId: lease.id, personId: person?.id ?? null }];
  });

  const left = parties.filter((p) => !own.has(p.leaseId) && !twins.has(p.leaseId));
  const needed = new Set<string | null>([...left.map((p) => p.personId), ...left.map((p) => (p.cosignsForId as string | null) ?? null), ...ledger.map((l) => l.personId)]);
  const onTwinOnly = new Set(parties.filter((p) => twins.has(p.leaseId) && !needed.has(p.personId)).map((p) => p.personId));
  return {
    mapped: {
      ...mapped,
      rows: {
        ...mapped.rows,
        leases: mapped.rows.leases.filter((l) => !own.has(l.id) && !twins.has(l.id)),
        parties: left,
        people: mapped.rows.people.filter((p) => !ownPeople.has(p.id) && !onTwinOnly.has(p.id)),
        ledger,
      },
      skipped,
    },
    kept: { units: new Set(mine.map((c) => c.unitId)), people: ownPeople, leases: new Set(own.keys()), ledger: keptLines },
  };
}
