/**
 * The daily payment reconciliation: our card payments against the transactions Authorize.net
 * settled, for one business and mode. Run once a day by the scheduler (the HHMC module's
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

export type ReconcileResult = { status: 'ok' | 'mismatch' | 'failed' | 'skipped'; mismatches: ReconciliationMismatch[]; settled: number; matched: number };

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
    .select({ id: paymentReconciliations.id })
    .from(paymentReconciliations)
    .where(and(s.where(paymentReconciliations, 'include'), eq(paymentReconciliations.provider, 'authorizenet'), eq(paymentReconciliations.account, account), eq(paymentReconciliations.day, day)))
    .limit(1);
  if (done && !options.force) return { status: 'skipped', mismatches: [], settled: 0, matched: 0 };

  const windowStart = new Date(`${day}T00:00:00Z`);
  const windowEnd = new Date(windowStart.getTime() + DAY_MS);
  const record = async (result: Omit<ReconcileResult, 'status'> & { status: 'ok' | 'mismatch' | 'failed'; error?: string }) => {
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
        const found = await loadPayment(account, t.transId).catch(() => null);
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
      const details = await transactionDetails(account, t.transId).catch(() => null);
      const original = details?.refTransId ? await loadPayment(account, details.refTransId).catch(() => null) : null;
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

  return record({ status: mismatches.length ? 'mismatch' : 'ok', mismatches, settled: settled.length, matched });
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
