/**
 * Monthly billing: rent and recurring charges for a month, late fees after the grace days, and the
 * scheduled run. Every line it posts carries a billingKey (unique, voided lines included), so a
 * month can be run any number of times and never charges twice; rent a month already has (posted
 * by AppFolio and imported, or by an earlier run) is skipped, and so is a recurring charge AppFolio
 * already posted on the same account. Only leases the console runs are billed (../switchover.ts), by
 * their dates and signing (isBillable), one
 * tenancy per unit per day. One-off charges, credits, voiding,
 * recurring charges and utility bills are in billing-adjustments.ts.
 */
import { and, eq, gt, inArray, isNotNull, isNull, like, lte, or, sql } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { createRecord } from '@/core/records/records';
import { authorize } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { ACCOUNTS, RENT_ACCOUNTS, POSTABLE_MONTHS_BACK, coveredDays, isBillable, isMonth, isPostableMonth, lateCutoff, lateFeeCents, lateFeeDue, monthLabel, monthOf, monthRange, nextMonth, prorate, rentLines, spanIn, withoutOverlaps } from '../billing-rules';
import { ledgerEntryEntity } from '../entities';
import { P } from '../permissions';
import { addDays } from '../rules';
import { pendingByLease } from '../portal/balance';
import { applyCredit, lockLeaseMoney } from '../portal/ledger';
import { sareLeaseParties, sareLeases, sareLedgerEntries, sareProperties, sareRecurringCharges, sareUnits, type PropertyKind } from '../schema';
import { loadSettings, type SareSettings } from '../settings';
import { billedHere } from '../switchover';
import { leaseNames, personNames, today } from './portfolio';
import { latePayments } from './switchover';

export { ACCOUNTS };

export type BillKind = 'rent' | 'recurring' | 'late_fee' | 'utility' | 'manual';
export type BillLine = {
  kind: BillKind;
  key: string;
  leaseId: string;
  unitId: string;
  unitName: string;
  personId: string | null;
  name: string | null;
  account: string;
  description: string;
  amountCents: number;
  day: string;
};
export type SkipReason = 'already billed' | 'no rent' | 'no start date' | 'not signed' | 'overlaps another lease' | 'in AppFolio' | 'AppFolio bills it';
export type Skipped = { leaseId: string; unitName: string; name: string | null; reason: SkipReason; detail?: string };
export type Posted = { posted: number; totalCents: number };

export type BillableLease = typeof sareLeases.$inferSelect & { unitName: string; kind: PropertyKind };
type Party = typeof sareLeaseParties.$inferSelect;

export function requireMonth(month: string): string {
  if (!isMonth(month)) throw new ValidationError('Choose a month, like 2027-01.');
  return month;
}

/** A month charges can be posted for: up to a year back (to catch up) and next month at most. */
export function requirePostableMonth(month: string, current: string = monthOf(today())): string {
  requireMonth(month);
  if (!isPostableMonth(month, current)) throw new ValidationError(`Charges can be posted for ${monthLabel(nextMonth(current))} at the latest, and up to ${POSTABLE_MONTHS_BACK} months back.`);
  return month;
}

/** Every lease with its unit's name and kind (apartment or commercial). Which can be billed is decided by isBillable(). */
export async function leasesWithUnits(s: Scope): Promise<BillableLease[]> {
  const rows = await s.db
    .select({ lease: sareLeases, unitName: sareUnits.name, kind: sareProperties.kind })
    .from(sareLeases)
    .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
    .innerJoin(sareProperties, eq(sareProperties.id, sareUnits.propertyId))
    .where(s.where(sareLeases));
  return rows.map((r) => ({ ...r.lease, unitName: r.unitName, kind: r.kind }));
}

/** Leases that can be billed for some of the month, by their dates (so a lease that ended mid-month still counts). */
export async function leasesCovering(s: Scope, month: string): Promise<BillableLease[]> {
  const day = today();
  return (await leasesWithUnits(s)).filter((l) => isBillable(l, day) && coveredDays(l, month) > 0);
}

export async function partiesOf(s: Scope, leaseIds: string[]): Promise<Party[]> {
  if (!leaseIds.length) return [];
  return s.db.select().from(sareLeaseParties).where(and(s.where(sareLeaseParties), inArray(sareLeaseParties.leaseId, leaseIds)));
}

/** The person who holds a lease's rent: its primary resident (a primary cosigner only if no resident is primary). */
export function rentHolder(parties: Party[], leaseId: string): string | null {
  const mine = parties.filter((p) => p.leaseId === leaseId && p.isPrimary);
  return (mine.find((p) => p.role === 'resident') ?? mine[0])?.personId ?? null;
}

/** Billing keys already used, voided lines included. */
async function usedKeys(s: Scope, keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const rows = await s.db.select({ key: sareLedgerEntries.billingKey }).from(sareLedgerEntries).where(and(s.where(sareLedgerEntries, 'include'), inArray(sareLedgerEntries.billingKey, keys)));
  return new Set(rows.map((r) => r.key!));
}

const inMonth = (month: string) => {
  const { from, to } = monthRange(month);
  return sql`${sareLedgerEntries.day} between ${from} and ${to}`;
};

/**
 * Leases whose rent for the month is on the ledger: a positive rent line imported from AppFolio or
 * posted by the billing. A credit or a one-off on a rent account does not count.
 */
async function leasesWithRent(s: Scope, month: string): Promise<Set<string>> {
  const rows = await s.db
    .selectDistinct({ leaseId: sareLedgerEntries.leaseId })
    .from(sareLedgerEntries)
    .where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.kind, 'charge'), inArray(sareLedgerEntries.account, RENT_ACCOUNTS), gt(sareLedgerEntries.amountCents, 0), isNotNull(sareLedgerEntries.leaseId), inMonth(month), or(isNull(sareLedgerEntries.billingKey), like(sareLedgerEntries.billingKey, 'rent:%'))));
  return new Set(rows.map((r) => r.leaseId!));
}

/** "lease|account" for every line AppFolio posted in the month (imported, so not posted again here). */
export async function appFolioLines(s: Scope, month: string, accounts?: string[]): Promise<Set<string>> {
  const rows = await s.db
    .selectDistinct({ leaseId: sareLedgerEntries.leaseId, account: sareLedgerEntries.account })
    .from(sareLedgerEntries)
    .where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.kind, 'charge'), isNotNull(sareLedgerEntries.afKey), isNotNull(sareLedgerEntries.leaseId), inMonth(month), accounts ? inArray(sareLedgerEntries.account, accounts) : undefined));
  return new Set(rows.map((r) => `${r.leaseId}|${r.account}`));
}

/** Posts the lines whose key is not used yet. Returns how many were posted and their total. */
export async function postLines(s: Scope, lines: BillLine[]): Promise<Posted> {
  const used = await usedKeys(s, lines.map((l) => l.key));
  const fresh = lines.filter((l) => !used.has(l.key));
  // One at a time per lease with the payments, so money paid ahead is used exactly once.
  const leaseIds = [...new Set(fresh.map((l) => l.leaseId))].sort();
  for (const id of leaseIds) await lockLeaseMoney(s, id);
  for (const l of fresh) {
    await createRecord(s, ledgerEntryEntity, {
      leaseId: l.leaseId, unitId: l.unitId, personId: l.personId, day: l.day, kind: 'charge', account: l.account,
      description: l.description, amountCents: l.amountCents, paidCents: 0, party: l.name, billingKey: l.key,
    });
  }
  for (const id of leaseIds) await applyCredit(s, id);
  return { posted: fresh.length, totalCents: fresh.reduce((a, l) => a + l.amountCents, 0) };
}

/**
 * Rent for every lease billed this month that has none yet, split as rentLines() says. The key holds
 * the amount, so a voided line can be posted again once the lease's rent is corrected; the same
 * amount again stays voided.
 */
async function rentFor(s: Scope, month: string, settings: SareSettings, leases: BillableLease[], names: Map<string, string>) {
  const range = monthRange(month);
  const [billed, parties] = await Promise.all([leasesWithRent(s, month), partiesOf(s, leases.map((l) => l.id))]);
  const lines: BillLine[] = [];
  const skipped: Skipped[] = [];
  for (const lease of leases) {
    const base = { leaseId: lease.id, unitName: lease.unitName, name: names.get(lease.id) ?? null };
    if (billed.has(lease.id)) { skipped.push({ ...base, reason: 'already billed' }); continue; }
    if (lease.rentCents <= 0) { skipped.push({ ...base, reason: 'no rent' }); continue; }
    const days = coveredDays(lease, month);
    const partial = settings.prorateRent && days < range.days;
    const amount = partial ? prorate(lease.rentCents, days, range.days) : lease.rentCents;
    const description = partial ? `${monthLabel(month)} (prorated: ${days} of ${range.days} days)` : monthLabel(month);
    for (const line of rentLines(lease, parties.filter((p) => p.leaseId === lease.id), amount)) {
      lines.push({
        ...base, kind: 'rent', key: `rent:${lease.id}:${month}:${line.personId ?? 'lease'}:${line.amountCents}`, unitId: lease.unitId, personId: line.personId,
        account: lease.kind === 'commercial' ? ACCOUNTS.commercialRent : ACCOUNTS.residentialRent, description, amountCents: line.amountCents,
        day: spanIn(lease, month)!.first,
      });
    }
  }
  return { lines, skipped };
}

/**
 * Recurring charges in force that month, on the leases billed, in full for any month the lease
 * covers. One AppFolio already posted on the same account that month is skipped (cutover).
 */
async function recurringFor(s: Scope, month: string, leases: BillableLease[], names: Map<string, string>) {
  if (!leases.length) return { lines: [] as BillLine[], skipped: [] as Skipped[] };
  const byId = new Map(leases.map((l) => [l.id, l]));
  const rows = await s.db
    .select()
    .from(sareRecurringCharges)
    .where(and(s.where(sareRecurringCharges), inArray(sareRecurringCharges.leaseId, [...byId.keys()]), sql`${sareRecurringCharges.fromMonth} <= ${month}`, sql`(${sareRecurringCharges.toMonth} is null or ${sareRecurringCharges.toMonth} >= ${month})`));
  const [parties, imported] = await Promise.all([partiesOf(s, [...new Set(rows.map((r) => r.leaseId))]), appFolioLines(s, month)]);
  const lines: BillLine[] = [];
  const skipped: Skipped[] = [];
  for (const r of rows) {
    const lease = byId.get(r.leaseId)!;
    const base = { leaseId: lease.id, unitName: lease.unitName, name: names.get(lease.id) ?? null };
    if (imported.has(`${lease.id}|${r.account}`)) { skipped.push({ ...base, reason: 'in AppFolio', detail: r.description }); continue; }
    lines.push({
      ...base, kind: 'recurring', key: `recurring:${r.id}:${month}`, unitId: lease.unitId, personId: rentHolder(parties, lease.id),
      account: r.account, description: `${r.description}: ${monthLabel(month)}`, amountCents: r.amountCents, day: monthRange(month).from,
    });
  }
  return { lines, skipped };
}

/** Leases that cannot be billed for the month, and why: no start date, not signed yet, or overlapping another lease on the unit. */
function unbillable(all: BillableLease[], month: string, day: string, overlapping: BillableLease[], names: Map<string, string>): Skipped[] {
  const out = (l: BillableLease, reason: SkipReason): Skipped => ({ leaseId: l.id, unitName: l.unitName, name: names.get(l.id) ?? null, reason });
  const undated = all.filter((l) => !l.startDate && (l.status === 'current' || l.status === 'notice'));
  const unsigned = all.filter((l) => l.status === 'future' && l.startDate && !isBillable(l, day) && coveredDays(l, month) > 0);
  return [...undated.map((l) => out(l, 'no start date')), ...unsigned.map((l) => out(l, 'not signed')), ...overlapping.map((l) => out(l, 'overlaps another lease'))];
}

/** What posting a month would charge: rent and recurring charges not posted yet, and the leases skipped. */
export async function monthlyCharges(s: Scope, month: string, settings: SareSettings): Promise<{ charges: BillLine[]; skipped: Skipped[] }> {
  requireMonth(month);
  const all = await leasesWithUnits(s);
  const day = today();
  // AppFolio's leases count when looking for overlaps, so one unit is never billed by both.
  const { billed: covering, overlapping } = withoutOverlaps(all.filter((l) => isBillable(l, day) && coveredDays(l, month) > 0), month);
  const here = (l: BillableLease) => billedHere(l, month);
  const billed = covering.filter(here);
  const names = await leaseNames(s, all.map((l) => l.id));
  const [rent, recurring] = await Promise.all([rentFor(s, month, settings, billed, names), recurringFor(s, month, billed, names)]);
  const lines = [...rent.lines, ...recurring.lines];
  const used = await usedKeys(s, lines.map((l) => l.key));
  const elsewhere = covering.filter((l) => !here(l)).map((l): Skipped => ({ leaseId: l.id, unitName: l.unitName, name: names.get(l.id) ?? null, reason: 'AppFolio bills it' }));
  return { charges: lines.filter((l) => !used.has(l.key)), skipped: [...rent.skipped, ...recurring.skipped, ...unbillable(all.filter(here), month, day, overlapping.filter(here), names), ...elsewhere] };
}

/** Leases that already have this month's late fee, voided (waived) ones and the earlier one-per-person kind included. */
async function leasesWithLateFee(s: Scope, month: string): Promise<Set<string>> {
  const rows = await s.db.select({ leaseId: sareLedgerEntries.leaseId }).from(sareLedgerEntries).where(and(s.where(sareLedgerEntries, 'include'), like(sareLedgerEntries.billingKey, `late:%:${month}%`)));
  return new Set(rows.map((r) => r.leaseId!));
}

/**
 * Late fees due on `day` for the month's rent: one per lease with rent still open, however many
 * roommates owe it, counting only rent lines past their grace days (each line is due on its own
 * date). The one person who owes is charged, or the rent holder when several do. A fee voided here
 * was waived and is not charged again; a lease AppFolio already charged one is skipped, and so is one
 * AppFolio bills, or that paid in AppFolio after the switch until a manager has looked at it.
 * `dueAfter` leaves out the lines due on or before that day.
 */
export async function lateFeesFor(s: Scope, month: string, day: string, settings: SareSettings, dueAfter?: string): Promise<BillLine[]> {
  requireMonth(month);
  if (settings.lateFeeDollars <= 0 || !lateFeeDue(day, month, settings.lateFeeGraceDays)) return [];
  const owing = await s.db
    .select({ leaseId: sareLedgerEntries.leaseId, personId: sareLedgerEntries.personId, cents: sql<number>`sum(${sareLedgerEntries.amountCents} - coalesce(${sareLedgerEntries.paidCents}, 0))::bigint`, chargedCents: sql<number>`sum(${sareLedgerEntries.amountCents})::bigint` })
    .from(sareLedgerEntries)
    .where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.kind, 'charge'), inArray(sareLedgerEntries.account, RENT_ACCOUNTS), isNotNull(sareLedgerEntries.leaseId), inMonth(month), lte(sareLedgerEntries.day, lateCutoff(day, settings.lateFeeGraceDays)), dueAfter ? gt(sareLedgerEntries.day, dueAfter) : undefined))
    .groupBy(sareLedgerEntries.leaseId, sareLedgerEntries.personId);
  const late = withoutPending(owing.filter((r) => Number(r.cents) > 0), await pendingByLease(s));
  const [imported, charged, all, paidThere] = await Promise.all([appFolioLines(s, month, [ACCOUNTS.lateFee]), leasesWithLateFee(s, month), leasesWithUnits(s), latePayments(s)]);
  const leases = all.filter((l) => billedHere(l, month) && !paidThere.some((p) => p.leaseId === l.id) && (settings.lateFeesOnCommercial || l.kind !== 'commercial') && late.some((r) => r.leaseId === l.id) && !charged.has(l.id) && !imported.has(`${l.id}|${ACCOUNTS.lateFee}`));
  const ids = leases.map((l) => l.id);
  const [names, parties, people] = await Promise.all([leaseNames(s, ids), partiesOf(s, ids), personNames(s, late.map((r) => r.personId).filter((x): x is string => !!x))]);
  return leases
    .map((lease): BillLine => {
      const owe = late.filter((r) => r.leaseId === lease.id);
      const personId = owe.length === 1 && owe[0].personId ? owe[0].personId : rentHolder(parties, lease.id);
      // A lease with no rent entered (an import gap) is measured by what it was charged.
      const monthlyRent = lease.rentCents || owe.reduce((a, r) => a + Number(r.chargedCents), 0);
      return {
        kind: 'late_fee', key: `late:${lease.id}:${month}`, leaseId: lease.id, unitId: lease.unitId, unitName: lease.unitName,
        personId, name: (personId && people.get(personId)) || names.get(lease.id) || null,
        account: ACCOUNTS.lateFee, description: `Late fee: ${monthLabel(month)} rent`, amountCents: lateFeeCents(Math.round(settings.lateFeeDollars * 100), monthlyRent, lease.kind), day,
      };
    })
    .filter((l) => l.amountCents > 0)
    .sort((a, b) => a.unitName.localeCompare(b.unitName));
}

/**
 * Leaves out rent that a payment on its way covers: a bank takes days to confirm, and the day that
 * counts is the day the resident paid. Where roommates are charged separately, only their own
 * payment counts for them.
 */
function withoutPending<R extends { leaseId: string | null; personId: string | null; cents: number }>(late: R[], pending: { leaseId: string; personId: string; cents: number }[]): R[] {
  const charged = (leaseId: string | null) => late.filter((r) => r.leaseId === leaseId).length;
  return late.filter((r) => {
    const mine = pending.filter((p) => p.leaseId === r.leaseId && (charged(r.leaseId) === 1 || p.personId === r.personId));
    return Number(r.cents) > mine.reduce((a, p) => a + p.cents, 0);
  });
}

/** The Billing page: what posting the month would charge, and the late fees due today. */
export async function billingPreview(s: Scope, month: string, day: string, settings: SareSettings) {
  authorize(s.ctx, P.moneyRead);
  const [{ charges, skipped }, lateFees] = await Promise.all([monthlyCharges(s, month, settings), lateFeesFor(s, month, day, settings)]);
  return { month, charges, skipped, lateFees };
}

/** Posting needs both: billing to write the lines, money to see what they add up to. */
function authorizePosting(ctx: BusinessContext): void {
  authorize(ctx, P.billingWrite);
  authorize(ctx, P.moneyRead);
}

export async function postMonthlyCharges(ctx: BusinessContext, month: string): Promise<Posted> {
  authorizePosting(ctx);
  requirePostableMonth(month);
  const settings = await loadSettings(ctx);
  return withScope(ctx, P.billingWrite, async (s) => postLines(s, (await monthlyCharges(s, month, settings)).charges));
}

export async function postLateFees(ctx: BusinessContext, month: string, day: string = today()): Promise<Posted> {
  authorizePosting(ctx);
  requirePostableMonth(month, monthOf(day));
  if (month > monthOf(day)) throw new ValidationError('That month has not started, so no rent in it is late.');
  const settings = await loadSettings(ctx);
  return withScope(ctx, P.billingWrite, async (s) => postLines(s, await lateFeesFor(s, month, day, settings)));
}

/**
 * The daily scheduled run (manifest scheduledTasks): this month's rent and recurring charges when
 * automatic billing is on, and late fees when automatic late fees are on. Both are off by default.
 */
export async function runMonthlyBillingInScope(s: Scope, now: Date, settings?: SareSettings): Promise<string> {
  const rules = settings ?? (await loadSettings(s.ctx));
  const day = today(now);
  const month = monthOf(day);
  const notes: string[] = [];
  if (rules.autoMonthlyBilling) {
    const r = await postLines(s, (await monthlyCharges(s, month, rules)).charges);
    notes.push(`charges posted ${r.posted}`);
  } else notes.push('monthly charges off');
  if (rules.autoLateFees) {
    // Rent of a lease that started in last month's final days turns late in this month. Only that rent:
    // switching this on must not charge for everything that was still open before.
    const lastMonth = monthOf(addDays(`${month}-01`, -1));
    const turnedLateBefore = lateCutoff(addDays(`${month}-01`, -1), rules.lateFeeGraceDays);
    const lines = [...(await lateFeesFor(s, lastMonth, day, rules, turnedLateBefore)), ...(await lateFeesFor(s, month, day, rules))];
    const r = await postLines(s, lines);
    notes.push(`late fees posted ${r.posted}`);
  } else notes.push('late fees off');
  return notes.join(', ');
}
