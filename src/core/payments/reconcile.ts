/**
 * The daily payment reconciliation: our card payments against the transactions Authorize.net
 * settled, for one business and mode. Run once a day by the scheduler (a module's
 * "payment reconciliation" task) for the previous day; the result, with every mismatch, is kept
 * in payment_reconciliations and shown to managers.
 *
 * Mismatches:
 * - missing_here:  Authorize.net settled a charge or refund carrying OUR fields (this business,
 *                  this mode) that we have no record of.
 * - missing_there: we recorded a card payment that has not appeared in any settled batch a day
 *                  after it was taken (and was not voided).
 * - amount:        the settled amount differs from ours.
 * - status:        settled at Authorize.net, but failed or pending here.
 * Transactions that are not ours (Movegistics charges through the same live account) are skipped.
 */
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { payments, paymentReconciliations, refunds, type ReconciliationMismatch } from '../db/schema';
import { txOf, type Scope } from '../db/scope';
import { authorize } from '../rbac/permissions';
import { anetAccountFor } from './payments';
import { loadPayment, settledTransactions, transactionDetails, type SettledTransaction } from './authorizenet-gateway';

const DAY_MS = 86_400_000;

export type ReconcileResult = { status: 'ok' | 'mismatch' | 'failed' | 'incomplete' | 'skipped'; mismatches: ReconciliationMismatch[]; settled: number; matched: number };

/** A run that finished: every settled transaction was read and compared ("failed" and "incomplete" are run again). */
export const COMPLETE_STATUSES = ['ok', 'mismatch'] as const;

/** "yyyy-mm-dd" of the UTC day before `now`. */
export function previousDay(now: Date): string {
  return new Date(now.getTime() - DAY_MS).toISOString().slice(0, 10);
}

export async function reconcileDay(s: Scope, day: string, options: { force?: boolean } = {}): Promise<ReconcileResult> {
  authorize(s.ctx, 'payments.read');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('day must be yyyy-mm-dd');
  const account = anetAccountFor(s.ctx.environment);
  if (!account) return { status: 'skipped', mismatches: [], settled: 0, matched: 0 };
  const [done] = await s.db
    .select({ id: paymentReconciliations.id, status: paymentReconciliations.status })
    .from(paymentReconciliations)
    .where(and(s.where(paymentReconciliations, 'include'), eq(paymentReconciliations.provider, 'authorizenet'), eq(paymentReconciliations.account, account), eq(paymentReconciliations.day, day)))
    .limit(1);
  // A day that was checked completely is not checked again; a failed or incomplete one is retried.
  if (done && !options.force && (COMPLETE_STATUSES as readonly string[]).includes(done.status)) return { status: 'skipped', mismatches: [], settled: 0, matched: 0 };

  const windowStart = new Date(`${day}T00:00:00Z`);
  const windowEnd = new Date(windowStart.getTime() + DAY_MS);
  const record = async (result: Omit<ReconcileResult, 'status'> & { status: 'ok' | 'mismatch' | 'failed' | 'incomplete'; error?: string }) => {
    const values = {
      provider: 'authorizenet',
      account,
      day,
      windowStart,
      windowEnd,
      settledCount: result.settled,
      matchedCount: result.matched,
      mismatches: result.mismatches,
      status: result.status,
      error: result.error ?? null,
    };
    if (done) await txOf(s).update(paymentReconciliations).set({ ...values, updatedAt: sql`now()` }).where(eq(paymentReconciliations.id, done.id));
    else await txOf(s).insert(paymentReconciliations).values({ ...values, businessId: s.ctx.business.id, environment: s.ctx.environment, createdBy: s.ctx.actor.id });
    return result;
  };

  let settled: SettledTransaction[];
  let previous: SettledTransaction[];
  try {
    settled = await settledTransactions(account, windowStart, new Date(windowEnd.getTime() - 1000));
    // The day before too: a payment taken late on day-1 may have settled in either batch.
    previous = await settledTransactions(account, new Date(windowStart.getTime() - DAY_MS), new Date(windowStart.getTime() - 1000));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    return record({ status: 'failed', mismatches: [], settled: 0, matched: 0, error: message.slice(0, 300) });
  }

  const mismatches: ReconciliationMismatch[] = [];
  const ids = settled.map((t) => t.transId);
  const ours = ids.length
    ? await s.db.select().from(payments).where(and(s.where(payments, 'include'), eq(payments.provider, 'authorizenet'), inArray(payments.providerRef, ids)))
    : [];
  const byRef = new Map(ours.map((p) => [p.providerRef, p]));
  const ourRefunds = ids.length
    ? await s.db.select().from(refunds).where(and(s.where(refunds, 'include'), inArray(refunds.providerRef, ids)))
    : [];
  const refundRefs = new Set(ourRefunds.map((r) => r.providerRef));
  let matched = 0;
  const mine = (m: Record<string, string>) => m.sai_business === s.ctx.business.id && m.sai_env === s.ctx.environment;

  for (const t of settled) {
    if (t.type === 'charge') {
      const p = byRef.get(t.transId);
      if (!p) {
        // A transaction we cannot read is NOT assumed to be someone else's: the run stays incomplete.
        let found: Awaited<ReturnType<typeof loadPayment>>;
        try {
          found = await loadPayment(account, t.transId);
        } catch {
          mismatches.push({ kind: 'unreadable', transId: t.transId, paymentId: null, invoiceNumber: t.invoiceNumber || null, oursCents: null, theirsCents: t.amountCents, note: 'Authorize.net did not answer when asked for this transaction, so it is not known whose it is. The check runs again.' });
          continue;
        }
        if (found && mine(found.metadata))
          mismatches.push({ kind: 'missing_here', transId: t.transId, paymentId: null, invoiceNumber: t.invoiceNumber || null, oursCents: null, theirsCents: t.amountCents, note: 'Settled at Authorize.net, but there is no payment for it here.' });
        continue;
      }
      if (p.status !== 'succeeded') {
        mismatches.push({ kind: 'status', transId: t.transId, paymentId: p.id, invoiceNumber: t.invoiceNumber || null, oursCents: p.amountCents, theirsCents: t.amountCents, note: `Settled at Authorize.net, but "${p.status}" here.` });
        continue;
      }
      if (p.amountCents !== t.amountCents) {
        mismatches.push({ kind: 'amount', transId: t.transId, paymentId: p.id, invoiceNumber: t.invoiceNumber || null, oursCents: p.amountCents, theirsCents: t.amountCents, note: 'The settled amount differs from ours.' });
        continue;
      }
      matched++;
    } else if (t.type === 'refund') {
      if (refundRefs.has(t.transId)) {
        matched++;
        continue;
      }
      let details: Awaited<ReturnType<typeof transactionDetails>>;
      let original: Awaited<ReturnType<typeof loadPayment>> = null;
      try {
        details = await transactionDetails(account, t.transId);
        original = details?.refTransId ? await loadPayment(account, details.refTransId) : null;
      } catch {
        mismatches.push({ kind: 'unreadable', transId: t.transId, paymentId: null, invoiceNumber: t.invoiceNumber || null, oursCents: null, theirsCents: t.amountCents, note: 'A refund Authorize.net settled could not be read. The check runs again.' });
        continue;
      }
      if (original && mine(original.metadata))
        mismatches.push({ kind: 'refund', transId: t.transId, paymentId: null, invoiceNumber: t.invoiceNumber || null, oursCents: null, theirsCents: t.amountCents, note: `A refund of payment ${details?.refTransId} settled at Authorize.net, but it is not recorded here.` });
    }
  }

  // Ours that never settled: card payments taken the day before the window (they settle within a day).
  const seen = new Set([...ids, ...previous.map((t) => t.transId)]);
  const expected = await s.db
    .select()
    .from(payments)
    .where(and(s.where(payments, 'include'), eq(payments.provider, 'authorizenet'), eq(payments.status, 'succeeded'), gte(payments.paidAt, new Date(windowStart.getTime() - DAY_MS)), lt(payments.paidAt, windowStart)));
  for (const p of expected) {
    if (!p.providerRef || seen.has(p.providerRef)) continue;
    const voided = p.refundedCents >= p.amountCents;
    if (voided) continue;
    mismatches.push({ kind: 'missing_there', transId: p.providerRef, paymentId: p.id, invoiceNumber: null, oursCents: p.amountCents, theirsCents: null, note: 'Recorded here as paid, but not in any settled Authorize.net batch a day later.' });
  }

  const unreadable = mismatches.some((m) => m.kind === 'unreadable');
  return record({ status: unreadable ? 'incomplete' : mismatches.length ? 'mismatch' : 'ok', mismatches, settled: settled.length, matched });
}

/** "yyyy-mm-dd" + n days. */
function shiftDay(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The days to check now, oldest first: every day since the last one checked completely, up to
 * yesterday (a day missed while the scheduler was down is backfilled), at most `maxDays` back.
 * Days that failed or were incomplete are among them, so they are retried until they finish.
 */
export async function daysToReconcile(s: Scope, now: Date, maxDays = 14): Promise<string[]> {
  authorize(s.ctx, 'payments.read');
  const account = anetAccountFor(s.ctx.environment);
  if (!account) return [];
  const yesterday = previousDay(now);
  const earliest = shiftDay(yesterday, -(maxDays - 1));
  const rows = await s.db
    .select({ day: paymentReconciliations.day, status: paymentReconciliations.status })
    .from(paymentReconciliations)
    .where(and(s.where(paymentReconciliations, 'include'), eq(paymentReconciliations.provider, 'authorizenet'), eq(paymentReconciliations.account, account), gte(paymentReconciliations.day, earliest)));
  const complete = new Set(rows.filter((r) => (COMPLETE_STATUSES as readonly string[]).includes(r.status)).map((r) => r.day));
  // Backfill only from the first day ever checked (before any run: just yesterday).
  const [first] = await s.db
    .select({ day: paymentReconciliations.day })
    .from(paymentReconciliations)
    .where(and(s.where(paymentReconciliations, 'include'), eq(paymentReconciliations.provider, 'authorizenet'), eq(paymentReconciliations.account, account)))
    .orderBy(paymentReconciliations.day)
    .limit(1);
  if (!first) return [yesterday];
  const out: string[] = [];
  for (let d = first.day > earliest ? first.day : earliest; d <= yesterday; d = shiftDay(d, 1)) if (!complete.has(d)) out.push(d);
  return out;
}

export type ReconcileHealth = {
  /** The latest day checked completely (ok or mismatch), or null. */
  lastCompleteDay: string | null;
  /** True when no complete check covers the day before yesterday or later: payments are not being verified. */
  stale: boolean;
  /** Days that failed or are incomplete, newest first. */
  failedDays: { day: string; status: string; error: string | null; updatedAt: Date }[];
  /** Complete days that found mismatches still to look at, newest first. */
  mismatchDays: { day: string; count: number }[];
};

/** How the payment checks stand, for the managers' Today view and the alert. */
export async function reconcileHealth(s: Scope, now: Date, windowDays = 14): Promise<ReconcileHealth | null> {
  authorize(s.ctx, 'payments.read');
  const account = anetAccountFor(s.ctx.environment);
  if (!account) return null;
  const since = shiftDay(previousDay(now), -(windowDays - 1));
  const rows = await s.db
    .select()
    .from(paymentReconciliations)
    .where(and(s.where(paymentReconciliations, 'include'), eq(paymentReconciliations.provider, 'authorizenet'), eq(paymentReconciliations.account, account), gte(paymentReconciliations.day, since)))
    .orderBy(sql`${paymentReconciliations.day} desc`);
  const complete = rows.filter((r) => (COMPLETE_STATUSES as readonly string[]).includes(r.status));
  const lastCompleteDay = complete[0]?.day ?? null;
  return {
    lastCompleteDay,
    stale: !lastCompleteDay || lastCompleteDay < shiftDay(previousDay(now), -1),
    failedDays: rows.filter((r) => !(COMPLETE_STATUSES as readonly string[]).includes(r.status)).map((r) => ({ day: r.day, status: r.status, error: r.error, updatedAt: r.updatedAt })),
    mismatchDays: rows.filter((r) => r.status === 'mismatch').map((r) => ({ day: r.day, count: r.mismatches.length })),
  };
}

/** The latest runs, newest first, for the managers' page. */
export async function recentReconciliations(s: Scope, limit = 14) {
  authorize(s.ctx, 'payments.read');
  return s.db
    .select()
    .from(paymentReconciliations)
    .where(s.where(paymentReconciliations))
    .orderBy(sql`${paymentReconciliations.day} desc`)
    .limit(limit);
}
