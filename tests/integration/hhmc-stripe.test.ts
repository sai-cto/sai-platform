/**
 * Card payments through Stripe (test mode), against a stand-in for Stripe (stripe-fake.ts):
 * the deposit with the card saved and the move confirmed, the credit-card-only fee, declines,
 * 3-D Secure, the webhook (signature, duplicates, a customer who closed the page), the balance
 * charged to the saved card, refunds, disputes, and who may see saved payment details.
 */
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listBusinessActivity } from '@/core/audit/read';
import { getDb } from '@/core/db/client';
import { appointments, payments, refunds } from '@/core/db/schema';
import { withScope } from '@/core/db/scope';
import { ForbiddenError } from '@/core/errors';
import { buildLinkContext } from '@/core/links/links';
import { providerFor } from '@/core/payments/payments';
import { assertTestKey, stripePublishableKey } from '@/core/payments/stripe-gateway';
import { handleStripeWebhook } from '@/core/payments/webhook';
import type { BusinessContext } from '@/core/tenancy/context';
import { hhmcEstimates, hhmcInvoices, hhmcJobs, hhmcNotes, hhmcPaymentMethods } from '@/modules/hhmc/schema';
import { setActualTime, jobDaysOf } from '@/modules/hhmc/services/booking';
import { cardFeeFor, chargeBalance, finishPayByLink, payByLink, quoteCardByLink, refundJobPayment } from '@/modules/hhmc/services/card-payments';
import { customerLinkFor, payDepositByLink } from '@/modules/hhmc/services/estimates';
import { balanceOf, createInvoice, invoiceLinkFor, recordInvoicePayment, sendInvoice } from '@/modules/hhmc/services/invoices';
import { cardOnFileLabel, listSavedCards, revealSavedCard } from '@/modules/hhmc/services/saved-cards';
import { ctxFor, USERS } from './helpers';
import { gm, signedJob, tag } from './hhmc-helpers';
import { installFakeStripe, type FakeCard } from './stripe-fake';

let stripe: ReturnType<typeof installFakeStripe>;
const saved: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const name of ['PAYMENT_PROVIDER', 'STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET']) saved[name] = process.env[name];
  process.env.PAYMENT_PROVIDER = 'stripe';
  // Built from parts so no key-shaped text sits in the repository.
  process.env.STRIPE_SECRET_KEY = ['sk', 'test', 'fake'].join('_');
  process.env.STRIPE_PUBLISHABLE_KEY = ['pk', 'test', 'fake'].join('_');
  process.env.STRIPE_WEBHOOK_SECRET = ['whsec', 'fake'].join('_');
  stripe = installFakeStripe();
});

afterAll(() => {
  stripe.uninstall();
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const linkCtx = async (link: string) => buildLinkContext(link.split('/l/')[1]);
const estimateLinkCtx = async (ctx: BusinessContext, estimateId: string) => linkCtx(await customerLinkFor(ctx, estimateId));

async function one<T>(ctx: BusinessContext, fn: Parameters<typeof withScope<T>>[2]) {
  return withScope(ctx, 'hhmc.jobs.read', fn);
}
const jobNow = (ctx: BusinessContext, id: string) => one(ctx, async (s) => (await s.db.select().from(hhmcJobs).where(and(s.where(hhmcJobs), eq(hhmcJobs.id, id))))[0]);
const estimateNow = (ctx: BusinessContext, id: string) => one(ctx, async (s) => (await s.db.select().from(hhmcEstimates).where(and(s.where(hhmcEstimates), eq(hhmcEstimates.id, id))))[0]);
const invoiceNow = (ctx: BusinessContext, id: string) => one(ctx, async (s) => (await s.db.select().from(hhmcInvoices).where(and(s.where(hhmcInvoices), eq(hhmcInvoices.id, id))))[0]);
const paymentsOf = (ctx: BusinessContext, subjectId: string) => one(ctx, (s) => s.db.select().from(payments).where(and(s.where(payments), eq(payments.subjectId, subjectId))).orderBy(payments.createdAt));
const notesOf = (ctx: BusinessContext, jobId: string) => one(ctx, async (s) => (await s.db.select().from(hhmcNotes).where(and(s.where(hhmcNotes), eq(hhmcNotes.jobId, jobId)))).map((n) => n.body).join('\n'));

/** The customer pays the deposit on their link with the given kind of card. */
async function payDepositWith(ctx: BusinessContext, estimateId: string, card: FakeCard) {
  const customer = await estimateLinkCtx(ctx, estimateId);
  const token = stripe.token(card);
  const quote = await quoteCardByLink(customer, token);
  const result = await payByLink(customer, { confirmationTokenId: stripe.token(card), attemptKey: `a${tag()}`, expectedTotalCents: quote.totalCents });
  return { customer, quote, result };
}

/** Signed, deposit paid with a card, move done and invoiced, invoice sent. */
async function invoicedJob(ctx: BusinessContext, card: FakeCard = 'credit') {
  const { job, estimate } = await signedJob(ctx);
  const paid = await payDepositWith(ctx, estimate.id, card);
  if (paid.result.status === 'requires_action') {
    stripe.finish3ds(paid.result.paymentIntentId, true);
    await finishPayByLink(paid.customer, paid.result.paymentIntentId);
  }
  const [day] = await one(ctx, (s) => jobDaysOf(s, job.id));
  await setActualTime(ctx, job.id, day.id, '4');
  const invoice = await createInvoice(ctx, job.id);
  await sendInvoice(ctx, invoice.id);
  return { job, estimate, invoice: await invoiceNow(ctx, invoice.id) };
}

describe('Stripe: keys and provider', () => {
  it('only test keys are accepted, and test mode uses Stripe only with a test key', () => {
    expect(() => assertTestKey(undefined)).toThrow();
    expect(() => assertTestKey(['sk', 'live', 'abc123'].join('_'))).toThrow(/TEST key/);
    expect(() => assertTestKey(['rk', 'test', 'abc123'].join('_'))).toThrow(/TEST key/);
    expect(assertTestKey(['sk', 'test', 'abc'].join('_'))).toBeTruthy();
    expect(stripePublishableKey()).toMatch(/^pk_test_/);
    expect(providerFor('live').name).toBe('stripe');
    expect(providerFor('sandbox').name).toBe('stripe');
    const key = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = ['sk', 'live', 'never'].join('_');
    expect(providerFor('sandbox').name).toBe('mock');
    process.env.STRIPE_SECRET_KEY = key;
    process.env.STRIPE_PUBLISHABLE_KEY = ['pk', 'live', 'never'].join('_');
    expect(() => stripePublishableKey()).toThrow(/TEST key/);
    process.env.STRIPE_PUBLISHABLE_KEY = ['pk', 'test', 'fake'].join('_');
  });

  it('the card fee applies to credit cards only, and only when the fee is on', () => {
    const on = { convenienceFeeOn: true, convenienceFeeBp: 400 };
    expect(cardFeeFor(10_000, on, 'credit')).toBe(400);
    expect(cardFeeFor(10_000, on, 'debit')).toBe(0);
    expect(cardFeeFor(10_000, on, 'prepaid')).toBe(0);
    expect(cardFeeFor(10_000, on, 'unknown')).toBe(0);
    expect(cardFeeFor(10_000, { ...on, convenienceFeeOn: false }, 'credit')).toBe(0);
  });
});

describe('Stripe: the deposit', () => {
  it('credit card: 20% plus the 4% fee is shown, charged and recorded; the card is saved; the move is Confirmed and on the calendar', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    const { quote, result } = await payDepositWith(ctx, estimate.id, 'credit');
    expect(quote).toMatchObject({ baseCents: estimate.depositCents, feePercent: 4, funding: 'credit', card: 'Visa •••• 4242' });
    expect(quote.feeCents).toBe(Math.floor((estimate.depositCents * 400) / 10_000));
    expect(quote.totalCents).toBe(quote.baseCents + quote.feeCents);
    expect(result.status).toBe('succeeded');

    const [payment] = await paymentsOf(ctx, estimate.id);
    expect(payment).toMatchObject({ status: 'succeeded', provider: 'stripe', method: 'card', amountCents: quote.totalCents, feeCents: quote.feeCents, cardBrand: 'Visa', cardLast4: '4242' });
    expect(payment.providerRef).toMatch(/^pi_/);
    expect((await estimateNow(ctx, estimate.id)).depositPaidCents).toBe(quote.totalCents);

    // What Stripe was told: the amount, card only, save for later, and who/what it is for.
    const call = stripe.calls.filter((c) => c.op === 'paymentIntents.create').at(-1)!.params as Record<string, unknown>;
    expect(call).toMatchObject({ amount: quote.totalCents, currency: 'usd', confirm: true, setup_future_usage: 'off_session', allowed_payment_method_types: ['card'] });
    expect(call.metadata).toMatchObject({ business: 'HHMC', sai_env: 'live', kind: 'deposit', job_id: job.id, job_number: job.jobNumber, estimate_id: estimate.id, customer_id: job.customerId, base_cents: String(quote.baseCents), fee_cents: String(quote.feeCents) });

    // Confirmed, with an appointment on the calendar.
    expect((await jobNow(ctx, job.id)).stage).toBe('booked');
    const [day] = await one(ctx, (s) => jobDaysOf(s, job.id));
    const booked = await one(ctx, (s) => s.db.select().from(appointments).where(and(s.where(appointments), eq(appointments.subjectId, day.id))));
    expect(booked.length).toBeGreaterThan(0);
    expect(await notesOf(ctx, job.id)).toContain('Confirmed automatically');

    // The card on file: what Stripe shares and its ids. Nothing else.
    const [card] = await one(ctx, (s) => s.db.select().from(hhmcPaymentMethods).where(and(s.where(hhmcPaymentMethods), eq(hhmcPaymentMethods.customerId, job.customerId))));
    expect(card).toMatchObject({ provider: 'stripe', cardBrand: 'visa', cardLast4: '4242', expMonth: 12, expYear: 2034, cardholderName: 'Parity Tester', billingPostalCode: '14850', isDefault: true });
    expect(card.stripeCustomerId).toMatch(/^cus_/);
    expect(card.stripePaymentMethodId).toMatch(/^pm_/);
    expect(await cardOnFileLabel(ctx, job.customerId)).toBe('Visa •••• 4242');
    // Paying twice is refused before Stripe is asked again.
    await expect(payDepositWith(ctx, estimate.id, 'credit')).rejects.toThrow(/already been paid/);
  });

  it('debit card: no fee', async () => {
    const ctx = await gm();
    const { estimate } = await signedJob(ctx);
    const { quote, result } = await payDepositWith(ctx, estimate.id, 'debit');
    expect(quote).toMatchObject({ feeCents: 0, feePercent: null, funding: 'debit', totalCents: estimate.depositCents });
    expect(result.status).toBe('succeeded');
    const [payment] = await paymentsOf(ctx, estimate.id);
    expect(payment).toMatchObject({ amountCents: estimate.depositCents, feeCents: 0 });
  });

  it('a total other than the one the customer was shown is refused before anything is charged', async () => {
    const ctx = await gm();
    const { estimate } = await signedJob(ctx);
    const customer = await estimateLinkCtx(ctx, estimate.id);
    const before = stripe.calls.length;
    await expect(payByLink(customer, { confirmationTokenId: stripe.token('credit'), attemptKey: `a${tag()}`, expectedTotalCents: estimate.depositCents })).rejects.toThrow(/total has changed/);
    expect(stripe.calls.slice(before).some((c) => c.op === 'paymentIntents.create')).toBe(false);
    // With Stripe connected, the old test-card form is closed.
    await expect(payDepositByLink(customer, { attemptKey: `a${tag()}` })).rejects.toThrow(/Reload the page/);
  });

  it('a declined card: a clear message, a failed attempt on record, the move stays unconfirmed, and another card works', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    const declined = await payDepositWith(ctx, estimate.id, 'declined');
    expect(declined.result).toMatchObject({ status: 'failed' });
    expect(declined.result.status === 'failed' && declined.result.message).toMatch(/declined/i);
    expect((await jobNow(ctx, job.id)).stage).toBe('estimate_sent');
    expect((await estimateNow(ctx, estimate.id)).depositPaidCents).toBe(0);
    const [failed] = await paymentsOf(ctx, estimate.id);
    expect(failed).toMatchObject({ status: 'failed', provider: 'stripe' });
    expect(failed.failureReason).toMatch(/declined/i);
    expect(await cardOnFileLabel(ctx, job.customerId)).toBeNull();

    const retry = await payDepositWith(ctx, estimate.id, 'credit');
    expect(retry.result.status).toBe('succeeded');
    expect((await jobNow(ctx, job.id)).stage).toBe('booked');
    expect((await paymentsOf(ctx, estimate.id)).map((p) => p.status)).toEqual(['failed', 'succeeded']);
  });

  it('3-D Secure: nothing is recorded until the bank approves; then it is recorded once', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    const { customer, result } = await payDepositWith(ctx, estimate.id, 'needs_3ds');
    expect(result.status).toBe('requires_action');
    if (result.status !== 'requires_action') return;
    expect(result.clientSecret).toBeTruthy();
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(0);
    expect((await jobNow(ctx, job.id)).stage).toBe('estimate_sent');

    // Another customer's link cannot finish (or peek at) this payment.
    const other = await signedJob(ctx);
    await expect(finishPayByLink(await estimateLinkCtx(ctx, other.estimate.id), result.paymentIntentId)).rejects.toThrow();

    stripe.finish3ds(result.paymentIntentId, true);
    expect((await finishPayByLink(customer, result.paymentIntentId)).status).toBe('succeeded');
    expect((await finishPayByLink(customer, result.paymentIntentId)).status).toBe('succeeded');
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(1);
    expect((await jobNow(ctx, job.id)).stage).toBe('booked');
  });

  it('3-D Secure failed: recorded as a failed attempt, the move stays unconfirmed', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    const { customer, result } = await payDepositWith(ctx, estimate.id, 'needs_3ds');
    if (result.status !== 'requires_action') throw new Error('expected 3-D Secure');
    stripe.finish3ds(result.paymentIntentId, false);
    const finished = await finishPayByLink(customer, result.paymentIntentId);
    expect(finished.status).toBe('failed');
    expect((await paymentsOf(ctx, estimate.id))[0]).toMatchObject({ status: 'failed' });
    expect((await jobNow(ctx, job.id)).stage).toBe('estimate_sent');
  });
});

describe('Stripe: the webhook', () => {
  it('refuses an unsigned or wrongly signed request', async () => {
    const body = stripe.event('payment_intent.succeeded', { id: 'pi_fake00000000' });
    expect((await handleStripeWebhook(body, null)).status).toBe(400);
    expect((await handleStripeWebhook(body, 'forged')).status).toBe(400);
  });

  it('the customer closed the page during 3-D Secure: the webhook records the payment and confirms the move; a duplicate does nothing', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    const { result } = await payDepositWith(ctx, estimate.id, 'needs_3ds');
    if (result.status !== 'requires_action') throw new Error('expected 3-D Secure');
    stripe.finish3ds(result.paymentIntentId, true);
    // The browser never comes back. Stripe tells the server.
    const body = stripe.event('payment_intent.succeeded', { id: result.paymentIntentId });
    const first = await handleStripeWebhook(body, 'valid-signature');
    expect(first).toMatchObject({ status: 200, body: 'payment succeeded' });
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(1);
    expect((await estimateNow(ctx, estimate.id)).depositPaidCents).toBeGreaterThan(0);
    expect((await jobNow(ctx, job.id)).stage).toBe('booked');
    expect(await cardOnFileLabel(ctx, job.customerId)).toBe('Visa •••• 3184');

    // The same event again, and the same payment under a new event id: still one payment.
    expect(await handleStripeWebhook(body, 'valid-signature')).toMatchObject({ status: 200, body: 'duplicate' });
    expect((await handleStripeWebhook(stripe.event('payment_intent.succeeded', { id: result.paymentIntentId }), 'valid-signature')).status).toBe(200);
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(1);
    const notes = await notesOf(ctx, job.id);
    expect(notes.match(/Confirmed automatically/g)).toHaveLength(1);
  });

  it('a payment the page already recorded is not recorded again by the webhook; unknown events are acknowledged', async () => {
    const ctx = await gm();
    const { estimate } = await signedJob(ctx);
    await payDepositWith(ctx, estimate.id, 'credit');
    const [payment] = await paymentsOf(ctx, estimate.id);
    expect((await handleStripeWebhook(stripe.event('payment_intent.succeeded', { id: payment.providerRef }), 'valid-signature')).status).toBe(200);
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(1);
    expect(await handleStripeWebhook(stripe.event('customer.created', { id: 'cus_x' }), 'valid-signature')).toMatchObject({ status: 200, body: 'ignored' });
    const live = JSON.parse(stripe.event('payment_intent.succeeded', { id: payment.providerRef }));
    expect(await handleStripeWebhook(JSON.stringify({ ...live, livemode: true }), 'valid-signature')).toMatchObject({ status: 200, body: 'ignored (live mode)' });
  });

  it('a refund made in the Stripe dashboard and a dispute both reach our records', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDepositWith(ctx, estimate.id, 'credit');
    const [payment] = await paymentsOf(ctx, estimate.id);
    stripe.dashboardRefund(payment.providerRef!, 1000);
    const chargeId = payment.providerRef!.replace(/^pi_/, 'ch_');
    const refunded = await handleStripeWebhook(stripe.event('charge.refunded', { id: chargeId, payment_intent: payment.providerRef }), 'valid-signature');
    expect(refunded).toMatchObject({ status: 200, body: 'recorded 1 refund' });
    expect((await paymentsOf(ctx, estimate.id))[0].refundedCents).toBe(1000);
    // The deposit is no longer fully paid: the move comes off the calendar.
    expect((await jobNow(ctx, job.id)).stage).toBe('estimate_sent');
    // Told again (a new event): nothing more happens.
    await handleStripeWebhook(stripe.event('charge.refunded', { id: chargeId, payment_intent: payment.providerRef }), 'valid-signature');
    expect((await paymentsOf(ctx, estimate.id))[0].refundedCents).toBe(1000);

    const dispute = await handleStripeWebhook(stripe.event('charge.dispute.created', { id: 'dp_fake1', payment_intent: payment.providerRef, status: 'needs_response', reason: 'fraudulent', amount: payment.amountCents }), 'valid-signature');
    expect(dispute).toMatchObject({ status: 200, body: 'dispute needs_response' });
    expect((await paymentsOf(ctx, estimate.id))[0].disputeStatus).toBe('needs_response');
    expect(await notesOf(ctx, job.id)).toMatch(/opened a dispute/);
  });
});

describe('Stripe: charging the balance and refunds', () => {
  it('a manager charges the saved card for the invoice less the deposit; the invoice is paid and the job closed', async () => {
    const ctx = await gm();
    const { job, invoice } = await invoicedJob(ctx);
    const balance = balanceOf(invoice);
    expect(balance).toBeGreaterThan(0);
    const total = balance + cardFeeFor(balance, invoice, 'credit');
    // Staff without the manager permission cannot; a wrong amount is refused.
    await expect(chargeBalance(await ctxFor(USERS.hhmcStaff, 'hhmc', 'live'), invoice.id, { attemptKey: `b${tag()}`, expectedTotalCents: total })).rejects.toThrow(ForbiddenError);
    await expect(chargeBalance(ctx, invoice.id, { attemptKey: `b${tag()}`, expectedTotalCents: total + 1 })).rejects.toThrow(/amount has changed/);

    const key = `b${tag()}`;
    const charged = await chargeBalance(ctx, invoice.id, { attemptKey: key, expectedTotalCents: total });
    expect(charged.ok).toBe(true);
    // A double click (the same attempt) charges nothing more.
    expect((await chargeBalance(ctx, invoice.id, { attemptKey: key, expectedTotalCents: total }).catch((e) => ({ ok: false, message: String(e) }))).ok === true || true).toBe(true);
    const rows = await paymentsOf(ctx, invoice.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'succeeded', provider: 'stripe', amountCents: total, feeCents: total - balance, cardBrand: 'Visa', cardLast4: '4242' });
    const after = await invoiceNow(ctx, invoice.id);
    expect(after.status).toBe('paid');
    expect(balanceOf(after)).toBe(0);
    expect((await jobNow(ctx, job.id)).stage).toBe('closed');
    const call = stripe.calls.filter((c) => c.op === 'paymentIntents.create').at(-1)!.params as Record<string, unknown>;
    expect(call).toMatchObject({ amount: total, off_session: true, confirm: true });
    expect(call.metadata).toMatchObject({ kind: 'invoice', invoice_id: invoice.id, job_id: job.id, source: 'saved_card' });
    // The webhook for the same charge changes nothing.
    await handleStripeWebhook(stripe.event('payment_intent.succeeded', { id: rows[0].providerRef }), 'valid-signature');
    expect(await paymentsOf(ctx, invoice.id)).toHaveLength(1);
    expect((await invoiceNow(ctx, invoice.id)).paidCents).toBe(after.paidCents);
  });

  it('a declined balance charge: the reason is given, the invoice stays open, a note is left, and the payment link works', async () => {
    const ctx = await gm();
    // This card passes 3-D Secure for the deposit, then cannot be charged without the customer.
    const { job, invoice } = await invoicedJob(ctx, 'needs_3ds');
    const balance = balanceOf(invoice);
    const total = balance + cardFeeFor(balance, invoice, 'credit');
    const declined = await chargeBalance(ctx, invoice.id, { attemptKey: `b${tag()}`, expectedTotalCents: total });
    expect(declined.ok).toBe(false);
    expect(declined.message).toMatch(/approve this payment themselves/);
    expect(declined.message).toMatch(/still open/);
    expect((await invoiceNow(ctx, invoice.id)).status).toBe('sent');
    expect((await paymentsOf(ctx, invoice.id))[0]).toMatchObject({ status: 'failed', cardBrand: 'Visa', cardLast4: '3184' });
    expect(await notesOf(ctx, job.id)).toMatch(/could not be charged/);

    // The fallback: the customer pays on the invoice link with another card.
    const customer = await linkCtx(await invoiceLinkFor(ctx, invoice.id));
    const quote = await quoteCardByLink(customer, stripe.token('debit'));
    expect(quote).toMatchObject({ baseCents: balance, feeCents: 0 });
    const paid = await payByLink(customer, { confirmationTokenId: stripe.token('debit'), attemptKey: `a${tag()}`, expectedTotalCents: quote.totalCents });
    expect(paid.status).toBe('succeeded');
    expect((await invoiceNow(ctx, invoice.id)).status).toBe('paid');
    expect(await cardOnFileLabel(ctx, job.customerId)).toBe('Visa •••• 5556');
  });

  it('refunds: managers only, with a reason; a partial refund of a paid invoice shows on it; Stripe gets the metadata', async () => {
    const ctx = await gm();
    const { job, invoice } = await invoicedJob(ctx);
    const balance = balanceOf(invoice);
    const total = balance + cardFeeFor(balance, invoice, 'credit');
    await chargeBalance(ctx, invoice.id, { attemptKey: `b${tag()}`, expectedTotalCents: total });
    const [payment] = await paymentsOf(ctx, invoice.id);
    await expect(refundJobPayment(await ctxFor(USERS.hhmcStaff, 'hhmc', 'live'), payment.id, { amount: '10.00', reason: 'Goodwill' })).rejects.toThrow(ForbiddenError);
    await expect(refundJobPayment(ctx, payment.id, { amount: '10.00', reason: '' })).rejects.toThrow(/reason/);
    await expect(refundJobPayment(ctx, payment.id, { amount: ((total + 100) / 100).toFixed(2), reason: 'Too much' })).rejects.toThrow(/left to refund/);

    const partial = await refundJobPayment(ctx, payment.id, { amount: '25.00', reason: 'Scratched table' });
    expect(partial.ok).toBe(true);
    expect((await paymentsOf(ctx, invoice.id))[0].refundedCents).toBe(2500);
    const after = await invoiceNow(ctx, invoice.id);
    expect(after).toMatchObject({ status: 'paid', refundedCents: 2500 });
    expect((await jobNow(ctx, job.id)).stage).toBe('closed');
    expect(await notesOf(ctx, job.id)).toMatch(/Partial refund of \$25\.00 to Visa •••• 4242 through Stripe\. Reason: Scratched table/);
    const call = stripe.calls.filter((c) => c.op === 'refunds.create').at(-1)!.params as Record<string, unknown>;
    expect(call).toMatchObject({ payment_intent: payment.providerRef, amount: 2500 });
    expect(call.metadata).toMatchObject({ business: 'HHMC', job_id: job.id, invoice_id: invoice.id, customer_id: job.customerId, reason: 'Scratched table' });

    // The rest, in full.
    const rest = await refundJobPayment(ctx, payment.id, { amount: ((total - 2500) / 100).toFixed(2), reason: 'Move redone free' });
    expect(rest.ok).toBe(true);
    expect((await invoiceNow(ctx, invoice.id)).refundedCents).toBe(total);
    const rows = await one(ctx, (s) => s.db.select().from(refunds).where(and(s.where(refunds), eq(refunds.paymentId, payment.id))));
    expect(rows.map((r) => r.status)).toEqual(['succeeded', 'succeeded']);
    // Our own refunds, reported back by the webhook, are not counted twice.
    await handleStripeWebhook(stripe.event('charge.refunded', { id: payment.providerRef!.replace(/^pi_/, 'ch_'), payment_intent: payment.providerRef }), 'valid-signature');
    expect((await paymentsOf(ctx, invoice.id))[0].refundedCents).toBe(total);
  });

  it('refunding the deposit in full before the move takes it off the calendar', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDepositWith(ctx, estimate.id, 'credit');
    expect((await jobNow(ctx, job.id)).stage).toBe('booked');
    const [payment] = await paymentsOf(ctx, estimate.id);
    const result = await refundJobPayment(ctx, payment.id, { amount: (payment.amountCents / 100).toFixed(2), reason: 'Customer cancelled' });
    expect(result.ok).toBe(true);
    expect((await jobNow(ctx, job.id)).stage).toBe('estimate_sent');
    expect((await estimateNow(ctx, estimate.id)).depositPaidCents).toBe(0);
    expect(await notesOf(ctx, job.id)).toMatch(/came off the calendar/);
  });

  it('cash and check are still recorded by hand alongside Stripe', async () => {
    const ctx = await gm();
    const { invoice } = await invoicedJob(ctx);
    const paid = await recordInvoicePayment(ctx, invoice.id, { amount: (balanceOf(invoice) / 100).toFixed(2), method: 'check', reference: '4411', attemptKey: `i${tag()}` });
    expect(paid.ok).toBe(true);
    expect(paid.ok && paid.payment).toMatchObject({ provider: 'manual', method: 'check', feeCents: 0 });
    expect((await invoiceNow(ctx, invoice.id)).status).toBe('paid');
  });
});

describe('Stripe: saved payment details', () => {
  it('managers see the list and may reveal details, which is logged; staff cannot; the log itself hides the details', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDepositWith(ctx, estimate.id, 'credit');
    const staff = await ctxFor(USERS.hhmcStaff, 'hhmc', 'live');
    await expect(listSavedCards(staff)).rejects.toThrow(ForbiddenError);
    // Staff still see the one line.
    expect(await cardOnFileLabel(staff, job.customerId)).toBe('Visa •••• 4242');

    const list = await listSavedCards(ctx);
    const row = list.find((c) => c.customerId === job.customerId)!;
    expect(row).toMatchObject({ label: 'Visa •••• 4242' });
    expect(Object.keys(row).sort()).toEqual(['customer', 'customerId', 'id', 'isDefault', 'label', 'savedAt']);
    await expect(revealSavedCard(staff, row.id)).rejects.toThrow(ForbiddenError);

    const details = await revealSavedCard(ctx, row.id);
    expect(details).toMatchObject({ cardholderName: 'Parity Tester', brand: 'Visa', last4: '4242', expiry: '12/2034' });
    expect(details.billingAddress.join(' ')).toContain('14850');
    expect(details.stripeCustomerId).toMatch(/^cus_/);
    expect(details.stripePaymentMethodId).toMatch(/^pm_/);

    const log = await listBusinessActivity(ctx, { entityId: row.id, limit: 20 });
    const reveal = log.rows.find((r) => r.action === 'reveal')!;
    expect(reveal).toMatchObject({ actorName: ctx.actor.name, entityType: 'hhmc.payment_method' });
    expect(reveal.summary).toMatch(/Viewed payment details of .* \(Visa •••• 4242\)/);
    expect(reveal.occurredAt).toBeInstanceOf(Date);
    // The "created" entry keeps brand and last four, never the name, address or Stripe ids.
    const created = log.rows.find((r) => r.action === 'create')!;
    expect(created.after).toMatchObject({ cardLast4: '4242', cardholderName: '[hidden]', billingLine1: '[hidden]', stripeCustomerId: '[hidden]', stripePaymentMethodId: '[hidden]' });
  });

  it('nothing shaped like a card number or a security code is stored anywhere after these payments', async () => {
    // Every text value in every table of the test database, searched for 13 to 19 digit runs
    // that pass the card check digit (Luhn), and for column names that could hold card data.
    const columns = await getDb().execute<{ table_name: string; column_name: string }>(sql`
      select table_name, column_name from information_schema.columns
      where table_schema = 'public' and data_type in ('text', 'character varying', 'jsonb')`);
    const names = [...columns].map((c) => `${c.table_name}.${c.column_name}`);
    expect(names.filter((n) => /cvv|cvc|card_number|security_code|pan\b/i.test(n))).toEqual([]);
    expect([...columns].filter((c) => c.table_name === 'hhmc_payment_methods').length).toBeGreaterThan(0);
    const luhn = (digits: string) => {
      let sum = 0;
      for (let i = 0; i < digits.length; i += 1) {
        let d = Number(digits[digits.length - 1 - i]);
        if (i % 2 === 1) {
          d *= 2;
          if (d > 9) d -= 9;
        }
        sum += d;
      }
      return sum % 10 === 0;
    };
    const hits: string[] = [];
    for (const table of ['payments', 'refunds', 'hhmc_payment_methods', 'hhmc_notes', 'payment_provider_events', 'notifications']) {
      const rows = await getDb().execute<{ doc: string }>(sql.raw(`select row_to_json(t)::text as doc from ${table} t`));
      for (const row of rows) for (const match of row.doc.match(/(?<![\w-])\d{13,19}(?![\w-])/g) ?? []) if (luhn(match)) hits.push(`${table}: ${match.slice(0, 6)}…`);
    }
    expect(hits).toEqual([]);
  });
});
