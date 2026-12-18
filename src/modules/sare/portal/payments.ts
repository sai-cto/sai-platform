/**
 * Paying rent online. Three steps, so the processor is never called inside a database transaction
 * and nothing is ever charged without a record of it:
 *
 *   1. begin:  check everything and write the payment down ("created")
 *   2. submit: ask the processor to charge it, with a key that makes a second try harmless
 *   3. settle: record the answer; only confirmed money reaches the ledger
 *
 * A crash between the steps leaves a "created" payment. The scheduled run looks it up at the
 * processor and sends it again only if it never arrived (catchUpPayments). News from the processor
 * arrives as events (webhook.ts) and goes through the same settle().
 */
import { and, desc, eq, gt, inArray, lt } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { logServerError } from '@/core/health/errors';
import { isUuid } from '@/core/ids';
import { createRecord, updateRecord } from '@/core/records/records';
import { nextRecordNumber } from '@/core/records/numbering';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatMoney } from '@/ui/format';
import { monthOf } from '../billing-rules';
import { P } from '../permissions';
import { dayInZone } from '../rules';
import { sareLeases, sareLedgerEntries } from '../schema';
import { personNames, today } from '../services/portfolio';
import { loadSettings } from '../settings';
import { runHere } from '../switchover';
import { ownLease, payableLeases, type Resident, type ResidentLease } from './access';
import { autopayKey, nextRun } from './autopay-days';
import { loadBalance, payerOf, payerScope, visibleEntries } from './balance';
import { feeRules, paymentsOpen, portalUrl, rentProviderName } from './config';
import { autopayEntity, rentPaymentEntity } from './entities';
import { lockLeaseMoney, postPayment, takeBack } from './ledger';
import { processingFee } from './money-rules';
import { notify } from './notices';
import { rentProvider } from './providers';
import type { ChargeOutcome } from './providers/types';
import { sareAutopays, sarePaymentMethods, sarePortalAccounts, sareRentPayments, type MethodKind } from './schema';

export type RentPayment = typeof sareRentPayments.$inferSelect;
export type PaymentMethod = typeof sarePaymentMethods.$inferSelect;

export const MIN_PAYMENT_CENTS = 100;
const MINUTE = 60_000;
/** The same amount twice within this time is almost always a double click or a second tab. */
const DOUBLE_PAYMENT_MINUTES = 10;

const PAYMENT_TYPE: Record<MethodKind, string> = { bank: 'eCheck', credit: 'Credit card', debit: 'Debit card' };
export const methodName = (m: { label: string; last4: string }) => `${m.label} ••${m.last4}`;

export async function requirePayments(ctx: BusinessContext) {
  const settings = await loadSettings(ctx);
  if (!settings.residentPortal || !paymentsOpen(ctx.environment, settings)) throw new ValidationError('Online payments aren’t open yet. Contact the office to pay your rent.');
  return settings;
}

/** A lease AppFolio still runs is paid there: money taken here would not reach that ledger. */
export function requirePayableHere(lease: ResidentLease): void {
  if (!runHere(lease)) throw new ValidationError('Online payments aren’t open for this lease yet. Keep paying the way you do now.');
}

/** "1,850.00" → cents, or null. */
export function parseDollars(raw: string): number | null {
  const value = raw.replace(/[$,\s]/g, '');
  return /^\d{1,6}(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : null;
}

export type PayInput = { leaseId: string; amountCents: number; methodId: string; key: string; confirmed?: boolean };
export type PayResult = { paymentId: string; redirectUrl: string | null };

/** Pays now. Pressing twice, retrying or a lost answer can never charge twice: the key is the form's. */
export async function payNow(r: Resident, input: PayInput): Promise<PayResult> {
  const settings = await requirePayments(r.ctx);
  const lease = ownLease(r, input.leaseId);
  if (!lease.seesMoney) throw new NotFoundError();
  requirePayableHere(lease);
  if (!isUuid(input.key)) throw new ValidationError('Something is off with this page. Reload it and try again.');
  const key = `portal:${r.account.id}:${input.key}`;
  const payment = await withScope(r.ctx, P.billingWrite, async (s) => {
    await lockLeaseMoney(s, lease.id);
    const [again] = await s.db.select().from(sareRentPayments).where(and(s.where(sareRentPayments, 'include'), eq(sareRentPayments.idempotencyKey, key)));
    if (again) return again;
    const method = await ownMethod(s, r.account.id, input.methodId);
    if (method.kind !== 'bank' && !settings.acceptCards) throw new ValidationError('Cards aren’t accepted right now. Use a bank account.');
    if (!Number.isInteger(input.amountCents) || input.amountCents < MIN_PAYMENT_CENTS) throw new ValidationError(`Enter an amount of at least ${formatMoney(MIN_PAYMENT_CENTS)}.`);
    const balance = await loadBalance(s, lease, settings);
    if (input.amountCents > balance.maxCents) throw new ValidationError(`The most you can pay is ${formatMoney(balance.maxCents)}, which covers the rest of your lease.`);
    if (!input.confirmed) await refuseDouble(s, lease, r.person.id, input.amountCents);
    return begin(s, { lease, personId: lease.personId, accountId: r.account.id, method, amountCents: input.amountCents, feeCents: processingFee(method.kind, input.amountCents, feeRules(settings)), key, source: 'one_time' });
  });
  return submit(r.ctx, payment.id, { present: true });
}

async function refuseDouble(s: Scope, lease: ResidentLease, personId: string, amountCents: number): Promise<void> {
  const since = new Date(Date.now() - DOUBLE_PAYMENT_MINUTES * MINUTE);
  const [recent] = await s.db.select({ id: sareRentPayments.id, personId: sareRentPayments.personId }).from(sareRentPayments).where(and(s.where(sareRentPayments), eq(sareRentPayments.leaseId, lease.id), eq(sareRentPayments.amountCents, amountCents), inArray(sareRentPayments.status, ['created', 'processing', 'succeeded']), gt(sareRentPayments.submittedAt, since))).limit(1);
  if (!recent) return;
  const who = recent.personId === personId ? 'You' : 'Someone on your lease';
  throw new DoublePaymentError(`${who} paid ${formatMoney(amountCents)} a few minutes ago. Pay it again only if you mean to.`);
}

/** The same amount was just paid: the form asks them to confirm. */
export class DoublePaymentError extends ValidationError {}

export async function ownMethod(s: Scope, accountId: string, methodId: string): Promise<PaymentMethod> {
  const [method] = isUuid(methodId) ? await s.db.select().from(sarePaymentMethods).where(and(s.where(sarePaymentMethods), eq(sarePaymentMethods.id, methodId), eq(sarePaymentMethods.accountId, accountId))) : [];
  if (!method) throw new ValidationError('Choose how to pay.');
  if (method.provider !== rentProviderName(s.ctx.environment)) throw new ValidationError('That account was saved with an earlier payment service. Please add it again.');
  return method;
}

type NewPayment = { lease: { id: string }; personId: string; accountId: string; method: PaymentMethod; amountCents: number; feeCents: number; key: string; source: 'one_time' | 'autopay' };

/** Step 1, inside lockLeaseMoney(). */
export async function begin(s: Scope, p: NewPayment): Promise<RentPayment> {
  const [number] = await nextRecordNumber(s, rentPaymentEntity, sareRentPayments.number, 'R');
  return createRecord(s, rentPaymentEntity, {
    number, leaseId: p.lease.id, personId: p.personId, accountId: p.accountId, methodId: p.method.id, methodKind: p.method.kind, methodLabel: methodName(p.method), source: p.source,
    amountCents: p.amountCents, feeCents: p.feeCents, provider: p.method.provider, idempotencyKey: p.key, submittedAt: new Date(),
  });
}

/** Steps 2 and 3. Safe to call again for a payment that was already sent. */
export async function submit(ctx: BusinessContext, paymentId: string, options: { present: boolean; again?: boolean }): Promise<PayResult> {
  const found = await withScope(ctx, P.billingWrite, async (s) => {
    const payment = await paymentById(s, paymentId);
    const [method] = await s.db.select().from(sarePaymentMethods).where(and(s.where(sarePaymentMethods, 'include'), eq(sarePaymentMethods.id, payment.methodId)));
    return { payment, method, customerRef: await customerRefOf(s, payment.accountId) };
  });
  const { payment, method } = found;
  if (payment.status !== 'created') return { paymentId, redirectUrl: null };
  const provider = rentProvider(payment.provider, ctx.environment);
  let outcome: ChargeOutcome;
  try {
    // The processor forgets a key after a day or so. Before sending again, look whether the first
    // try arrived: then it is that charge we record, not a second one.
    const ref = options.again ? await provider.find({ paymentId, customerRef: found.customerRef, since: payment.submittedAt }) : null;
    outcome = ref ? await provider.check(ref) : await provider.charge({
      paymentId, key: `rent:${payment.id}${options.again ? ':again' : ''}`, totalCents: payment.amountCents + payment.feeCents, method: { ref: method.methodRef, kind: method.kind }, customerRef: found.customerRef,
      description: `Rent payment ${payment.number}`, present: options.present, returnUrl: portalUrl(`payments/${payment.id}`),
    });
  } catch (error) {
    // No answer: we do not know whether it was charged. It stays "created" (counted as on its way,
    // so nobody pays again) until the scheduled run has found out.
    await logServerError(error, { source: 'rent-payment' });
    return { paymentId, redirectUrl: null };
  }
  await withScope(ctx, P.billingWrite, (s) => settle(s, paymentId, outcome));
  return { paymentId, redirectUrl: outcome.status === 'needs_action' ? outcome.url : null };
}

async function customerRefOf(s: Scope, accountId: string): Promise<string | null> {
  const [row] = await s.db.select({ ref: sarePortalAccounts.providerCustomerRef }).from(sarePortalAccounts).where(and(s.where(sarePortalAccounts, 'include'), eq(sarePortalAccounts.id, accountId)));
  return row?.ref ?? null;
}

export async function paymentById(s: Scope, id: string): Promise<RentPayment> {
  const [row] = isUuid(id) ? await s.db.select().from(sareRentPayments).where(and(s.where(sareRentPayments, 'include'), eq(sareRentPayments.id, id))) : [];
  if (!row) throw new NotFoundError('That payment was not found.');
  return row;
}

/**
 * Step 3: what the processor answered, now or later. Only these moves exist; anything else (an old
 * event after a newer one, the same event twice) changes nothing and says so.
 *   created → processing, succeeded, failed · processing → succeeded, failed
 *   failed → succeeded, only for the same charge: confirmed money is always recorded
 */
export async function settle(s: Scope, paymentId: string, outcome: ChargeOutcome): Promise<string> {
  const { leaseId } = await paymentById(s, paymentId);
  await lockLeaseMoney(s, leaseId);
  const payment = await paymentById(s, paymentId); // read again: it may have changed while we waited
  const open =
    payment.status === 'created' ||
    (payment.status === 'processing' && (outcome.status === 'succeeded' || outcome.status === 'failed')) ||
    (payment.status === 'failed' && outcome.status === 'succeeded' && payment.providerRef === outcome.ref);
  if (!open) return `nothing to do: already ${payment.status}`;
  if (payment.providerRef && outcome.ref && payment.providerRef !== outcome.ref) return 'ignored: another charge';
  const total = formatMoney(payment.amountCents + payment.feeCents);
  const path = `payments/${payment.id}`;

  if (outcome.status === 'needs_action') {
    await updateRecord(s, rentPaymentEntity, payment.id, { providerRef: outcome.ref });
    return 'waiting for the resident';
  }
  if (outcome.status === 'processing') {
    await updateRecord(s, rentPaymentEntity, payment.id, { status: 'processing', providerRef: outcome.ref });
    await notify(s, { personIds: [payment.personId], kind: 'payment', title: `We’re processing your ${total} payment`, body: `It comes from ${payment.methodLabel} and usually clears in about 4 business days. It counts as paid from today.`, path, dedupeKey: `payment:${payment.id}:processing` });
    return 'processing';
  }
  if (outcome.status === 'failed') {
    await updateRecord(s, rentPaymentEntity, payment.id, { status: 'failed', providerRef: outcome.ref ?? payment.providerRef, failureReason: outcome.reason });
    await notify(s, { personIds: [payment.personId], kind: 'payment', title: `Your ${total} payment didn’t go through`, body: `${outcome.reason} Nothing was charged, and your balance is still open.`, path, dedupeKey: `payment:${payment.id}:failed` });
    await pauseAutopay(s, payment, outcome.reason);
    return 'failed';
  }
  await updateRecord(s, rentPaymentEntity, payment.id, { status: 'succeeded', providerRef: outcome.ref, settledAt: new Date(), failureReason: null });
  const [[lease], names] = await Promise.all([
    s.db.select({ unitId: sareLeases.unitId }).from(sareLeases).where(and(s.where(sareLeases, 'include'), eq(sareLeases.id, payment.leaseId))),
    personNames(s, [payment.personId]),
  ]);
  await postPayment(s, {
    key: `payment:${payment.id}`, leaseId: payment.leaseId, unitId: lease?.unitId ?? null, personId: payment.personId, party: names.get(payment.personId) ?? null,
    day: dayInZone(payment.submittedAt), amountCents: payment.amountCents, paymentType: PAYMENT_TYPE[payment.methodKind], reference: payment.number, description: payment.source === 'autopay' ? 'Online payment (autopay)' : 'Online payment',
  });
  await notify(s, { personIds: [payment.personId], kind: 'payment', title: `Payment received: ${total}`, body: `Thank you. Your receipt ${payment.number} is ready.`, path, dedupeKey: `payment:${payment.id}:succeeded` });
  return 'succeeded';
}

async function ledgerLineOf(s: Scope, paymentId: string) {
  const [line] = await s.db.select().from(sareLedgerEntries).where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.billingKey, `payment:${paymentId}`)));
  if (!line) throw new NotFoundError('That payment is not on the ledger.');
  return line;
}

/** The bank took the money back after it had cleared. The charges it paid are open again. */
export async function recordReturn(s: Scope, paymentId: string, reason: string): Promise<string> {
  const { leaseId } = await paymentById(s, paymentId);
  await lockLeaseMoney(s, leaseId);
  const payment = await paymentById(s, paymentId);
  if (payment.status === 'processing' || payment.status === 'created') return settle(s, paymentId, { status: 'failed', ref: payment.providerRef, reason });
  if (payment.status !== 'succeeded') return `nothing to do: already ${payment.status}`;
  const kept = payment.amountCents - Math.min(payment.refundedCents, payment.amountCents);
  if (kept > 0) await takeBack(s, await ledgerLineOf(s, payment.id), { key: `returned:${payment.id}`, day: dayInZone(new Date()), amountCents: kept, description: `Returned by the bank: ${reason}`.slice(0, 200) });
  await updateRecord(s, rentPaymentEntity, payment.id, { status: 'returned', failureReason: reason });
  await notify(s, { personIds: [payment.personId], kind: 'payment', title: `Your bank returned your ${formatMoney(payment.amountCents + payment.feeCents)} payment`, body: `Reason: ${reason}. The amount is due again. Please pay with another account, or contact the office.`, path: 'payments/pay', dedupeKey: `payment:${payment.id}:returned` });
  await pauseAutopay(s, payment, reason);
  return 'returned';
}

/** Autopay stops after a payment that did not work, rather than trying a bad account every month. */
async function pauseAutopay(s: Scope, payment: RentPayment, reason: string): Promise<void> {
  if (payment.source !== 'autopay') return;
  const rows = await s.db.select().from(sareAutopays).where(and(s.where(sareAutopays), eq(sareAutopays.methodId, payment.methodId), eq(sareAutopays.leaseId, payment.leaseId), eq(sareAutopays.status, 'active')));
  for (const row of rows) await updateRecord(s, autopayEntity, row.id, { status: 'paused', pausedReason: reason });
}

// ---- what the resident sees -------------------------------------------------------------------

/**
 * Online payments this person may see: their own. On a lease paid together the balance also moves
 * when a roommate pays; that shows in the ledger as "Payment from a roommate", without details.
 */
export function listPayments(r: Resident, limit = 100): Promise<RentPayment[]> {
  return withScope(r.ctx, P.moneyRead, (s) =>
    s.db.select().from(sareRentPayments).where(and(s.where(sareRentPayments), eq(sareRentPayments.accountId, r.account.id))).orderBy(desc(sareRentPayments.submittedAt)).limit(limit),
  );
}

export async function getPayment(r: Resident, id: string): Promise<RentPayment> {
  const payment = await withScope(r.ctx, P.moneyRead, (s) => paymentById(s, id));
  if (payment.accountId !== r.account.id) throw new NotFoundError();
  return payment;
}

export type HistoryLine = { id: string; day: string; kind: 'charge' | 'payment'; description: string; amountCents: number; paidCents: number; mine: boolean; online: RentPayment | null };

/** Charges and payments on one lease, newest first, as the resident may see them. */
export async function leaseHistory(r: Resident, lease: ResidentLease): Promise<HistoryLine[]> {
  if (!lease.seesMoney) throw new NotFoundError();
  return withScope(r.ctx, P.moneyRead, async (s) => {
    const [entries, online] = await Promise.all([
      visibleEntries(s, lease),
      s.db.select().from(sareRentPayments).where(and(s.where(sareRentPayments), eq(sareRentPayments.accountId, r.account.id), eq(sareRentPayments.leaseId, lease.id))),
    ]);
    const byId = new Map(online.map((p) => [p.id, p]));
    return entries
      .map((e): HistoryLine => {
        const payment = e.billingKey ? (byId.get(e.billingKey.split(':')[1]) ?? null) : null;
        const mine = e.kind === 'charge' || !e.personId || e.personId === lease.personId;
        const description = e.kind === 'charge' ? (e.description || e.account || 'Charge') : mine ? (e.description || e.paymentType || 'Payment') : e.amountCents < 0 ? 'Payment from your lease, reversed' : 'Payment from your lease';
        return { id: e.id, day: e.day, kind: e.kind, description, amountCents: e.amountCents, paidCents: e.paidCents ?? 0, mine, online: payment };
      })
      .reverse();
  });
}

/** Everything the payment pages show about one lease. */
export async function moneyFor(r: Resident, lease: ResidentLease) {
  if (!lease.seesMoney) throw new NotFoundError();
  const settings = await loadSettings(r.ctx);
  const data = await withScope(r.ctx, P.moneyRead, async (s) => {
    const [balance, methods, autopays, pending, ran] = await Promise.all([
      loadBalance(s, lease, settings),
      s.db.select().from(sarePaymentMethods).where(and(s.where(sarePaymentMethods), eq(sarePaymentMethods.accountId, r.account.id), eq(sarePaymentMethods.provider, rentProviderName(s.ctx.environment)))).orderBy(desc(sarePaymentMethods.isDefault), desc(sarePaymentMethods.createdAt)),
      s.db.select().from(sareAutopays).where(and(s.where(sareAutopays), eq(sareAutopays.leaseId, lease.id))),
      s.db.select().from(sareRentPayments).where(and(s.where(sareRentPayments), eq(sareRentPayments.leaseId, lease.id), eq(sareRentPayments.accountId, r.account.id), inArray(sareRentPayments.status, ['created', 'processing']))).orderBy(desc(sareRentPayments.submittedAt)),
      s.db.select({ key: sareRentPayments.idempotencyKey }).from(sareRentPayments).where(and(s.where(sareRentPayments), eq(sareRentPayments.leaseId, lease.id), eq(sareRentPayments.accountId, r.account.id), eq(sareRentPayments.source, 'autopay'))),
    ]);
    return { balance, methods, autopays, pending, ran: ran.map((p) => p.key) };
  });
  const payer = payerScope(lease);
  const theirs = data.autopays.filter((a) => a.accountId !== r.account.id && a.status === 'active' && (!payer || payerOf(lease, a.personId) === payer.personId));
  const autopay = data.autopays.find((a) => a.accountId === r.account.id) ?? null;
  return {
    settings, open: settings.residentPortal && paymentsOpen(r.ctx.environment, settings) && runHere(lease), fees: feeRules(settings), balance: data.balance, methods: data.methods, pending: data.pending,
    autopay,
    autopayNext: autopay ? nextRun(autopay, today(), data.ran.includes(autopayKey(autopay.id, monthOf(today())))) : null,
    /** Someone else on the lease already pays this balance automatically. */
    paidByAnother: theirs.length > 0,
  };
}

export function leaseForPaying(r: Resident, leaseId?: string): ResidentLease | null {
  return (leaseId ? payableLeases(r).find((l) => l.id === leaseId) : undefined) ?? payableLeases(r)[0] ?? null;
}

// ---- the scheduled run ------------------------------------------------------------------------

/**
 * Catches what got lost on the way: payments that were never answered are looked up, and sent
 * again if they never arrived, and older ones still open are asked about, in case the processor's event never arrived.
 */
export async function catchUpPayments(ctx: BusinessContext, now = new Date()): Promise<number> {
  const rows = await withScope(ctx, P.moneyRead, (s) =>
    s.db.select({ id: sareRentPayments.id, ref: sareRentPayments.providerRef }).from(sareRentPayments).where(and(s.where(sareRentPayments), inArray(sareRentPayments.status, ['created', 'processing']), lt(sareRentPayments.submittedAt, new Date(now.getTime() - DOUBLE_PAYMENT_MINUTES * MINUTE)))),
  );
  for (const row of rows) {
    if (row.ref) await refreshPayment(ctx, row.id, { giveUp: true, now });
    else await submit(ctx, row.id, { present: false, again: true });
  }
  return rows.length;
}

/** How long someone may take to answer their bank's question before the payment is cancelled. */
const CONFIRM_MINUTES = 60;

/** Asks the processor how an open payment stands and records the answer. */
export async function refreshPayment(ctx: BusinessContext, paymentId: string, options: { giveUp?: boolean; now?: Date } = {}): Promise<void> {
  const payment = await withScope(ctx, P.moneyRead, (s) => paymentById(s, paymentId));
  if (!payment.providerRef || (payment.status !== 'created' && payment.status !== 'processing')) return;
  const provider = rentProvider(payment.provider, ctx.environment);
  try {
    let outcome = await provider.check(payment.providerRef);
    const waited = (options.now ?? new Date()).getTime() - payment.submittedAt.getTime();
    if (outcome.status === 'needs_action' && options.giveUp && waited > CONFIRM_MINUTES * MINUTE && (await provider.cancel(payment.providerRef))) {
      outcome = { status: 'failed', ref: payment.providerRef, reason: 'It was not confirmed with your bank in time.' };
    }
    if (outcome.status !== payment.status && outcome.status !== 'needs_action') await withScope(ctx, P.billingWrite, (s) => settle(s, paymentId, outcome));
  } catch (error) {
    await logServerError(error, { source: 'rent-payment' });
  }
}
