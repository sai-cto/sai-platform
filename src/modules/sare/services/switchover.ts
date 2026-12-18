/**
 * Moving leases from AppFolio to the console (the rules are in ../switchover.ts): which are still
 * billed there, switching one or all from a month on, taking a switch back, and the payments that
 * still reach AppFolio afterwards.
 */
import { and, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import { authorize } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { isMonth, monthLabel, monthOf, monthsBetween } from '../billing-rules';
import { leaseEntity, ledgerEntryEntity } from '../entities';
import { P } from '../permissions';
import { applyCredit, lockLeaseMoney } from '../portal/ledger';
import { sareLeases, sareLedgerEntries, sareUnits } from '../schema';
import { runHere } from '../switchover';
import { requireId } from './leases';
import { leaseNames, today } from './portfolio';

/** How far ahead a switch can be planned. */
const MAX_MONTHS_AHEAD = 12;

type Lease = typeof sareLeases.$inferSelect;
export type LatePayment = { id: string; leaseId: string; unitName: string; name: string | null; day: string; amountCents: number };

/** Refuses a change to a lease AppFolio still runs: the next import would undo it. */
export function requireRunHere(lease: Pick<Lease, 'afKey' | 'billedHereFrom'>, what = 'change it'): void {
  if (!runHere(lease)) throw new ValidationError(`AppFolio still runs this lease. Switch it to the console first (on this page), or ${what} in AppFolio.`);
}

/**
 * Payments AppFolio took after the console started billing the lease, that nobody has looked at yet.
 * They may pay rent charged here or an older AppFolio charge, so a manager says which.
 */
export async function latePayments(s: Scope): Promise<LatePayment[]> {
  const rows = await s.db
    .select({ id: sareLedgerEntries.id, leaseId: sareLeases.id, unitName: sareUnits.name, day: sareLedgerEntries.day, amountCents: sareLedgerEntries.amountCents })
    .from(sareLedgerEntries)
    .innerJoin(sareLeases, eq(sareLeases.id, sareLedgerEntries.leaseId))
    .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
    .where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.kind, 'payment'), isNotNull(sareLedgerEntries.afKey), isNull(sareLedgerEntries.countsHere), gt(sareLedgerEntries.amountCents, 0), sql`(${sareLeases.afKey} is null or to_char(${sareLedgerEntries.day}, 'YYYY-MM') >= ${sareLeases.billedHereFrom})`))
    .orderBy(sareLedgerEntries.day, sareUnits.name);
  const names = await leaseNames(s, rows.map((r) => r.leaseId));
  return rows.map((r) => ({ ...r, name: names.get(r.leaseId) ?? null }));
}

/** For the Billing page: how many leases each system bills, and payments waiting for an answer. */
export async function switchoverStatus(s: Scope) {
  authorize(s.ctx, P.moneyRead);
  const leases = await s.db.select({ id: sareLeases.id, afKey: sareLeases.afKey, billedHereFrom: sareLeases.billedHereFrom }).from(sareLeases).where(and(s.where(sareLeases), inArray(sareLeases.status, ['future', 'current', 'notice'])));
  return { here: leases.filter(runHere).length, inAppFolio: leases.filter((l) => !runHere(l)).length, payments: await latePayments(s) };
}

function authorizeSwitch(ctx: BusinessContext): void {
  authorize(ctx, P.billingWrite);
  authorize(ctx, P.moneyRead);
}

function requireSwitchMonth(month: string): string {
  const now = monthOf(today());
  if (!isMonth(month)) throw new ValidationError('Choose the first month the console bills, like 2027-01.');
  if (month < now) throw new ValidationError('That month is over. Choose this month or a later one.');
  if (monthsBetween(now, month) > MAX_MONTHS_AHEAD) throw new ValidationError('Choose a month within the next year.');
  return month;
}

/** Leases AppFolio has already charged for this month or a later one. */
async function chargedInAppFolio(s: Scope, leaseIds: string[], month: string): Promise<Set<string>> {
  if (!leaseIds.length) return new Set();
  const rows = await s.db
    .selectDistinct({ leaseId: sareLedgerEntries.leaseId })
    .from(sareLedgerEntries)
    .where(and(s.where(sareLedgerEntries), inArray(sareLedgerEntries.leaseId, leaseIds), eq(sareLedgerEntries.kind, 'charge'), isNotNull(sareLedgerEntries.afKey), gt(sareLedgerEntries.amountCents, 0), sql`${sareLedgerEntries.day} >= ${`${month}-01`}`));
  return new Set(rows.map((r) => r.leaseId!));
}

async function leaseOf(s: Scope, leaseId: string): Promise<Lease> {
  const [lease] = await s.db.select().from(sareLeases).where(and(s.where(sareLeases), eq(sareLeases.id, requireId(leaseId, 'lease'))));
  if (!lease) throw new NotFoundError('That lease was not found.');
  return lease;
}

/** The console bills this lease from `month` on, and AppFolio no longer changes it. */
export async function switchLease(ctx: BusinessContext, leaseId: string, month: string): Promise<void> {
  authorizeSwitch(ctx);
  requireSwitchMonth(month);
  return withScope(ctx, P.recordsWrite, async (s) => {
    await lockLeaseMoney(s, requireId(leaseId, 'lease'));
    const lease = await leaseOf(s, leaseId);
    if (runHere(lease)) throw new ValidationError('The console already runs this lease.');
    if ((await chargedInAppFolio(s, [lease.id], month)).size) throw new ValidationError(`AppFolio has already charged this lease for ${monthLabel(month)} or later. Choose a later month, or take that charge off in AppFolio and import again.`);
    await updateRecord(s, leaseEntity, lease.id, { billedHereFrom: month });
  });
}

/** Switches every lease that has not ended. Those AppFolio has already charged for the month stay there, and are named. */
export async function switchAllLeases(ctx: BusinessContext, month: string): Promise<{ switched: number; left: string[] }> {
  authorizeSwitch(ctx);
  requireSwitchMonth(month);
  return withScope(ctx, P.recordsWrite, async (s) => {
    const rows = await s.db
      .select({ id: sareLeases.id, unitName: sareUnits.name })
      .from(sareLeases)
      .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
      .where(and(s.where(sareLeases), inArray(sareLeases.status, ['future', 'current', 'notice']), isNotNull(sareLeases.afKey), isNull(sareLeases.billedHereFrom)))
      .orderBy(sareUnits.name);
    const charged = await chargedInAppFolio(s, rows.map((r) => r.id), month);
    const ready = rows.filter((r) => !charged.has(r.id));
    for (const { id } of ready) await updateRecord(s, leaseEntity, id, { billedHereFrom: month });
    return { switched: ready.length, left: rows.filter((r) => charged.has(r.id)).map((r) => r.unitName) };
  });
}

/** Gives a lease back to AppFolio, as long as nothing was charged or received on it here. */
export async function switchBack(ctx: BusinessContext, leaseId: string): Promise<void> {
  authorizeSwitch(ctx);
  return withScope(ctx, P.recordsWrite, async (s) => {
    await lockLeaseMoney(s, requireId(leaseId, 'lease'));
    const lease = await leaseOf(s, leaseId);
    if (lease.afKey === null) throw new ValidationError('This lease was made in the console; AppFolio does not have it.');
    if (lease.billedHereFrom === null) throw new ValidationError('AppFolio still runs this lease.');
    const posted = await s.db.$count(sareLedgerEntries, and(s.where(sareLedgerEntries), eq(sareLedgerEntries.leaseId, lease.id), isNotNull(sareLedgerEntries.billingKey), sql`${sareLedgerEntries.day} >= ${`${lease.billedHereFrom}-01`}`));
    if (posted > 0) throw new ValidationError('Charges or payments are already on this lease here, so it cannot go back to AppFolio. Void them first.');
    await updateRecord(s, leaseEntity, lease.id, { billedHereFrom: null });
  });
}

/**
 * Answers one of latePayments(): the payment is for what the console charged (it then pays the
 * oldest open charges, like any payment), or it paid an AppFolio charge (nothing more to do).
 */
export async function settleLatePayment(ctx: BusinessContext, entryId: string, paysHere: boolean): Promise<void> {
  authorize(ctx, P.moneyRead);
  return withScope(ctx, P.billingWrite, async (s) => {
    const waiting = (await latePayments(s)).find((p) => p.id === requireId(entryId, 'payment'));
    if (!waiting) throw new NotFoundError('That payment is no longer waiting.');
    await lockLeaseMoney(s, waiting.leaseId);
    if (!(await latePayments(s)).some((p) => p.id === entryId)) return; // answered while we waited
    await updateRecord(s, ledgerEntryEntity, entryId, { countsHere: paysHere });
    if (paysHere) await applyCredit(s, waiting.leaseId);
  });
}
