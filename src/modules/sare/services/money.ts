/**
 * Money, view only: who owes what (delinquency), and the ledger of one lease. Nothing here charges,
 * collects or refunds: the entries were imported from AppFolio.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { authorize } from '@/core/rbac/permissions';
import { P } from '../permissions';
import { isActive, type AgingBuckets } from '../rules';
import { sareLeaseParties, sareLeases, sareLedgerEntries, sareProperties, sareUnits } from '../schema';
import { leaseNames, loadBalances, mergeBalances, today, type Balance, type Lease } from './portfolio';

/** Whose debt it is. Commercial tenants are kept apart: their balances dwarf the apartments'. */
export type DebtGroup = 'residents' | 'former' | 'future' | 'commercial' | 'unassigned';
export const DEBT_GROUPS: DebtGroup[] = ['residents', 'former', 'future', 'commercial', 'unassigned'];

export type DebtRow = Balance & { group: DebtGroup; lease: Lease | null; unitName: string | null; name: string | null };
export type DebtTotal = { owedCents: number; count: number; aging: AgingBuckets };
export type Delinquency = {
  rows: DebtRow[];
  totals: Record<DebtGroup, DebtTotal>;
  /** Owed by people AppFolio still lists as current on a lease that is over (never closed out there). */
  stillCurrentInAppFolio: DebtTotal;
};

const emptyTotal = (): DebtTotal => ({ owedCents: 0, count: 0, aging: { current: 0, days31to60: 0, over60: 0 } });

function add(total: DebtTotal, row: Balance): void {
  total.owedCents += row.owedCents;
  total.count += 1;
  total.aging.current += row.aging.current;
  total.aging.days31to60 += row.aging.days31to60;
  total.aging.over60 += row.aging.over60;
}

function groupOf(lease: Lease | null, kind: string | undefined): DebtGroup {
  if (kind === 'commercial') return 'commercial';
  if (!lease) return 'unassigned';
  if (isActive(lease.status)) return 'residents';
  return lease.status === 'future' ? 'future' : 'former';
}

/** Everyone with an unpaid balance today, largest first, with totals per group. */
export async function loadDelinquency(s: Scope, day: string = today()): Promise<Delinquency> {
  authorize(s.ctx, P.moneyRead);
  const perPerson = await loadBalances(s, day);
  const balances = mergeBalances(perPerson, (b) => `${b.leaseId ?? ''}|${b.unitId ?? ''}`).filter((b) => b.owedCents > 0);
  const leaseIds = [...new Set(balances.map((b) => b.leaseId).filter((id): id is string => !!id))];
  const [leases, units, names, parties] = await Promise.all([
    leaseIds.length ? s.db.select().from(sareLeases).where(and(s.where(sareLeases), inArray(sareLeases.id, leaseIds))) : Promise.resolve([]),
    s.db.select({ id: sareUnits.id, name: sareUnits.name, kind: sareProperties.kind }).from(sareUnits).innerJoin(sareProperties, eq(sareProperties.id, sareUnits.propertyId)).where(s.where(sareUnits)),
    leaseNames(s, leaseIds),
    // Everyone AppFolio lists as current or on notice, with the unit they are listed on.
    s.db.select({ unitId: sareLeases.unitId, personId: sareLeaseParties.personId }).from(sareLeaseParties).innerJoin(sareLeases, eq(sareLeases.id, sareLeaseParties.leaseId)).where(and(s.where(sareLeaseParties), inArray(sareLeaseParties.afStatus, ['current', 'notice']))),
  ]);
  const leaseById = new Map(leases.map((l) => [l.id, l]));
  const unitById = new Map(units.map((u) => [u.id, u]));
  const listedCurrent = new Set(parties.map((p) => `${p.unitId}|${p.personId}`));

  const totals = Object.fromEntries(DEBT_GROUPS.map((g) => [g, emptyTotal()])) as Record<DebtGroup, DebtTotal>;
  const rows = balances.map((balance): DebtRow => {
    const lease = balance.leaseId ? (leaseById.get(balance.leaseId) ?? null) : null;
    const unit = balance.unitId ? unitById.get(balance.unitId) : undefined;
    const group = groupOf(lease, unit?.kind);
    add(totals[group], balance);
    return { ...balance, group, lease, unitName: unit?.name ?? null, name: lease ? (names.get(lease.id) ?? null) : null };
  });
  rows.sort((a, b) => b.owedCents - a.owedCents);

  // People charged on a lease that is over, whom AppFolio still lists as current: its Delinquency report counts them.
  const stillCurrentInAppFolio = emptyTotal();
  for (const b of perPerson) {
    const lease = b.leaseId ? leaseById.get(b.leaseId) : undefined;
    if (!lease || b.owedCents <= 0 || isActive(lease.status) || lease.status === 'future') continue;
    if (unitById.get(b.unitId ?? '')?.kind === 'commercial') continue;
    if (b.personId && listedCurrent.has(`${lease.unitId}|${b.personId}`)) add(stillCurrentInAppFolio, b);
  }
  return { rows, totals, stillCurrentInAppFolio };
}

export type LedgerLine = typeof sareLedgerEntries.$inferSelect & { balanceCents: number };

/** One lease's charges and payments, oldest first, with a running balance (charges less payments). */
export async function leaseLedger(s: Scope, leaseId: string): Promise<{ lines: LedgerLine[]; chargedCents: number; paidCents: number; owedTodayCents: number }> {
  authorize(s.ctx, P.moneyRead);
  const entries = await s.db
    .select()
    .from(sareLedgerEntries)
    .where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.leaseId, leaseId)))
    .orderBy(asc(sareLedgerEntries.day), asc(sareLedgerEntries.kind), asc(sareLedgerEntries.createdAt));
  const day = today();
  let balance = 0;
  let charged = 0;
  let paid = 0;
  let owedToday = 0;
  const lines = entries.map((entry): LedgerLine => {
    if (entry.kind === 'charge') {
      charged += entry.amountCents;
      balance += entry.amountCents;
      if (entry.day <= day) owedToday += entry.amountCents - (entry.paidCents ?? 0);
    } else {
      paid += entry.amountCents;
      balance -= entry.amountCents;
    }
    return { ...entry, balanceCents: balance };
  });
  return { lines, chargedCents: charged, paidCents: paid, owedTodayCents: owedToday };
}
