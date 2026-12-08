/**
 * Card payments through Authorize.net (sandbox account), against a stand-in for its API
 * (anet-fake.ts): the deposit with the card saved (CIM) and the move confirmed, the credit-card-only
 * fee, declines, a lost answer, the balance charged to the saved card, void before settlement and
 * refund after, the webhook (signature, duplicates, payments that are not ours), the daily
 * reconciliation, who may see saved payment details, old Stripe history, and the e-sign record.
 */
import crypto from 'node:crypto';
import { linkTokenOf } from './link-token';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listBusinessActivity } from '@/core/audit/read';
import { getDb } from '@/core/db/client';
import { appointments, payments, refunds } from '@/core/db/schema';
import { txOf, withScope } from '@/core/db/scope';
import { ForbiddenError } from '@/core/errors';
import { buildLinkContext } from '@/core/links/links';
import { accountFor } from '@/core/payments/authorizenet-api';
import { providerFor } from '@/core/payments/payments';
import { reconcileDay } from '@/core/payments/reconcile';
import { handleAuthorizeNetWebhook } from '@/core/payments/webhook';
import { archiveRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { signatureRecordEntity } from '@/modules/hhmc/entities';
import { hhmcEstimates, hhmcInvoices, hhmcJobs, hhmcNotes, hhmcPaymentMethods, hhmcSignatureRecords } from '@/modules/hhmc/schema';
import { bookJob, setActualTime, jobDaysOf } from '@/modules/hhmc/services/booking';
import { anetInvoiceNumber, cardFeeFor, chargeBalance, payByLink, paySavedCardByLink, quoteByLink, refundJobPayment, savedCardForLink } from '@/modules/hhmc/services/card-payments';
import { verifyRecord } from '@/modules/hhmc/services/esign';
import { customerLinkFor, sendEstimate, signEstimateByLink, signedCopyByLink } from '@/modules/hhmc/services/estimates';
import { balanceOf, createInvoice, invoiceLinkFor, sendInvoice } from '@/modules/hhmc/services/invoices';
import { cardOnFileLabel, listSavedCards, revealSavedCard } from '@/modules/hhmc/services/saved-cards';
import { updateModuleSettings } from '@/core/modules/config';
import { DEFAULT_TERMS_URL } from '@/modules/hhmc/settings';
import { arrange, ctxFor, USERS } from './helpers';
import { gm, newJob, signedJob, tag } from './hhmc-helpers';
import { FAKE_KEYS, installFakeAnet, type FakeCard } from './anet-fake';

let anet: ReturnType<typeof installFakeAnet>;
const saved: Record<string, string | undefined> = {};
const ENV_NAMES = ['PAYMENT_PROVIDER', 'AUTHORIZENET_LIVE_ENABLED', ...Object.keys(FAKE_KEYS)];

beforeAll(() => {
  for (const name of ENV_NAMES) saved[name] = process.env[name];
  process.env.PAYMENT_PROVIDER = 'authorizenet';
  delete process.env.AUTHORIZENET_LIVE_ENABLED;
  Object.assign(process.env, FAKE_KEYS);
  anet = installFakeAnet();
});

afterAll(() => {
  anet.uninstall();
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const BILLING = { firstName: 'Parity', lastName: 'Tester', address: '1 Main St', city: 'Ithaca', state: 'NY', zip: '14850' };
const linkCtx = async (link: string) => buildLinkContext(await linkTokenOf(link));
const estimateLinkCtx = async (ctx: BusinessContext, estimateId: string) => linkCtx(await customerLinkFor(ctx, estimateId));

async function one<T>(ctx: BusinessContext, fn: Parameters<typeof withScope<T>>[2]) {
  return withScope(ctx, 'hhmc.jobs.read', fn);
}
const jobNow = (ctx: BusinessContext, id: string) => one(ctx, async (s) => (await s.db.select().from(hhmcJobs).where(and(s.where(hhmcJobs), eq(hhmcJobs.id, id))))[0]);
const estimateNow = (ctx: BusinessContext, id: string) => one(ctx, async (s) => (await s.db.select().from(hhmcEstimates).where(and(s.where(hhmcEstimates), eq(hhmcEstimates.id, id))))[0]);
const invoiceNow = (ctx: BusinessContext, id: string) => one(ctx, async (s) => (await s.db.select().from(hhmcInvoices).where(and(s.where(hhmcInvoices), eq(hhmcInvoices.id, id))))[0]);
const paymentsOf = (ctx: BusinessContext, subjectId: string) => one(ctx, (s) => s.db.select().from(payments).where(and(s.where(payments), eq(payments.subjectId, subjectId))).orderBy(payments.createdAt));
const notesOf = (ctx: BusinessContext, jobId: string) => one(ctx, async (s) => (await s.db.select().from(hhmcNotes).where(and(s.where(hhmcNotes), eq(hhmcNotes.jobId, jobId)))).map((n) => n.body).join('\n'));
const refusedAsAppendOnly = (e: unknown) => /append-only|permission denied/.test(String((e as { cause?: Error }).cause?.message ?? (e as Error).message));

/** The customer pays on their link with a card typed into the hosted form. */
async function payOnLink(customer: BusinessContext, card: FakeCard, funding: 'credit' | 'debit' = 'credit') {
  const quote = await quoteByLink(customer, funding);
  const result = await payByLink(customer, { opaque: anet.token(card), funding, billing: BILLING, attemptKey: `a${tag()}`, expectedTotalCents: quote.totalCents, ip: '203.0.113.9' });
  return { quote, result };
}
async function payDepositWith(ctx: BusinessContext, estimateId: string, card: FakeCard, funding: 'credit' | 'debit' = 'credit') {
  const customer = await estimateLinkCtx(ctx, estimateId);
  return { customer, ...(await payOnLink(customer, card, funding)) };
}

/** Signed, deposit paid with a card, move done and invoiced, invoice sent. */
async function invoicedJob(ctx: BusinessContext) {
  const { job, estimate } = await signedJob(ctx);
  const paid = await payDepositWith(ctx, estimate.id, 'visa');
  expect(paid.result.status).toBe('succeeded');
  await bookJob(ctx, job.id);
  const [day] = await one(ctx, (s) => jobDaysOf(s, job.id));
  await setActualTime(ctx, job.id, day.id, '4');
  const invoice = await createInvoice(ctx, job.id);
  await sendInvoice(ctx, invoice.id);
  return { job, estimate, invoice: await invoiceNow(ctx, invoice.id) };
}

describe('Authorize.net: accounts', () => {
  it('test mode always uses the sandbox; live mode uses the real account only once it is switched on', () => {
    expect(accountFor('sandbox')).toBe('sandbox');
    expect(accountFor('live')).toBe('sandbox');
    expect(providerFor('live').name).toBe('authorizenet');
    process.env.AUTHORIZENET_LIVE_ENABLED = 'true';
    // Switched on but no live keys: still the sandbox.
    expect(accountFor('live')).toBe('sandbox');
    expect(accountFor('sandbox')).toBe('sandbox');
    delete process.env.AUTHORIZENET_LIVE_ENABLED;
    process.env.PAYMENT_PROVIDER = 'mock';
    expect(accountFor('live')).toBeNull();
    process.env.PAYMENT_PROVIDER = 'authorizenet';
  });

  it('no card fee on any card, even where the old fee switch is still on (FEE-0)', () => {
    const on = { convenienceFeeOn: true, convenienceFeeBp: 400 };
    expect(cardFeeFor(10_000, on, 'credit')).toBe(0);
    expect(cardFeeFor(10_000, on, 'debit')).toBe(0);
    expect(cardFeeFor(10_000, on, 'prepaid')).toBe(0);
    expect(cardFeeFor(10_000, on, 'unknown')).toBe(0);
    expect(cardFeeFor(10_000, { ...on, convenienceFeeOn: false }, 'credit')).toBe(0);
  });

  it('our invoice number: job and estimate or invoice, at most 20 characters', () => {
    expect(anetInvoiceNumber({ job: { jobNumber: 'J-000001' }, estimate: { estimateNumber: 'E-000003' }, invoice: null })).toBe('J-000001/E-000003');
    expect(anetInvoiceNumber({ job: { jobNumber: 'J-000001' }, estimate: null, invoice: { invoiceNumber: 'INV-000123456789' } })).toHaveLength(20);
  });
});

describe('Authorize.net: the deposit', () => {
  it('credit card: exactly the 20% deposit is charged (no card fee) with our numbers, the card is saved (CIM); the move waits for a manager, who confirms it (BOOK-2)', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    const { quote, result } = await payDepositWith(ctx, estimate.id, 'visa');
    expect(quote).toMatchObject({ baseCents: estimate.depositCents, feeCents: 0, feePercent: null, funding: 'credit', totalCents: estimate.depositCents });
    expect(result.status).toBe('succeeded');

    const [payment] = await paymentsOf(ctx, estimate.id);
    expect(payment).toMatchObject({ status: 'succeeded', provider: 'authorizenet', method: 'card', amountCents: quote.totalCents, feeCents: quote.feeCents, cardBrand: 'Visa', cardLast4: '1111' });
    expect(payment.providerRef).toMatch(/^\d+$/);
    expect((await estimateNow(ctx, estimate.id)).depositPaidCents).toBe(quote.totalCents);

    // What Authorize.net was told: the amount, our invoice number and description, and our fields.
    const t = anet.txn(payment.providerRef!)!;
    expect(t.amount).toBe(quote.totalCents / 100);
    expect(t.invoiceNumber).toBe(`${job.jobNumber}/${estimate.estimateNumber}`);
    expect(t.description).toContain(job.jobNumber);
    const fields = Object.fromEntries(t.userFields.map((f) => [f.name, f.value]));
    expect(fields).toMatchObject({ sai_env: 'live', sai_module: 'hhmc', kind: 'deposit', job_id: job.id, estimate_id: estimate.id, customer_id: job.customerId, funding: 'credit', fee_cents: String(quote.feeCents) });

    expect(await jobNow(ctx, job.id)).toMatchObject({ stage: 'estimate_sent', bookingStatus: 'needs_scheduling' });
    await bookJob(ctx, job.id);
    expect((await jobNow(ctx, job.id)).stage).toBe('booked');
    const [day] = await one(ctx, (s) => jobDaysOf(s, job.id));
    const booked = await one(ctx, (s) => s.db.select().from(appointments).where(and(s.where(appointments), eq(appointments.subjectId, day.id))));
    expect(booked.length).toBeGreaterThan(0);

    // The card on file: only what may be kept, plus the profile ids.
    const [card] = await one(ctx, (s) => s.db.select().from(hhmcPaymentMethods).where(and(s.where(hhmcPaymentMethods), eq(hhmcPaymentMethods.customerId, job.customerId))));
    expect(card).toMatchObject({ provider: 'authorizenet', cardBrand: 'visa', cardLast4: '1111', expMonth: 12, expYear: 2030, funding: 'credit', cardholderName: 'Parity Tester', billingPostalCode: '14850', isDefault: true });
    expect(card.customerRef).toMatch(/^\d+$/);
    expect(card.paymentRef).toMatch(/^\d+$/);
    expect(await cardOnFileLabel(ctx, job.customerId)).toBe('Visa •••• 1111');
    // Paying twice is refused.
    await expect(payDepositWith(ctx, estimate.id, 'visa')).rejects.toThrow(/already been paid/);
  });

  it('debit card: no fee', async () => {
    const ctx = await gm();
    const { estimate } = await signedJob(ctx);
    const { quote, result } = await payDepositWith(ctx, estimate.id, 'mastercard', 'debit');
    expect(quote).toMatchObject({ feeCents: 0, feePercent: null, funding: 'debit', totalCents: estimate.depositCents });
    expect(result.status).toBe('succeeded');
    expect((await paymentsOf(ctx, estimate.id))[0]).toMatchObject({ amountCents: estimate.depositCents, feeCents: 0, cardBrand: 'Mastercard' });
  });

  it('a total other than the one shown is refused before anything is charged', async () => {
    const ctx = await gm();
    const { estimate } = await signedJob(ctx);
    const customer = await estimateLinkCtx(ctx, estimate.id);
    const before = anet.calls.length;
    await expect(payByLink(customer, { opaque: anet.token('visa'), funding: 'credit', billing: BILLING, attemptKey: `a${tag()}`, expectedTotalCents: estimate.depositCents + 156, ip: null })).rejects.toThrow(/total has changed/);
    expect(anet.calls.slice(before)).not.toContain('createTransactionRequest');
  });

  it('a declined card: a clear message, a failed attempt on record, the move stays unconfirmed, another card works', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    const declined = await payDepositWith(ctx, estimate.id, 'declined');
    expect(declined.result.status).toBe('failed');
    expect(declined.result.message).toMatch(/declined/i);
    expect((await jobNow(ctx, job.id)).stage).toBe('estimate_sent');
    expect((await paymentsOf(ctx, estimate.id))[0]).toMatchObject({ status: 'failed', provider: 'authorizenet' });
    expect(await cardOnFileLabel(ctx, job.customerId)).toBeNull();

    expect((await payDepositWith(ctx, estimate.id, 'visa')).result.status).toBe('succeeded');
    expect(await jobNow(ctx, job.id)).toMatchObject({ stage: 'estimate_sent', bookingStatus: 'needs_scheduling' });
    expect((await paymentsOf(ctx, estimate.id)).map((p) => p.status)).toEqual(['failed', 'succeeded']);
  });

  it('the answer is lost on the way back: the charge is found and recorded once, not made twice', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    const charges = anet.all().filter((t) => t.type === 'charge').length;
    anet.loseNextAnswer();
    const { result } = await payDepositWith(ctx, estimate.id, 'visa');
    expect(result.status).toBe('succeeded');
    expect(anet.all().filter((t) => t.type === 'charge').length).toBe(charges + 1);
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(1);
    expect(await jobNow(ctx, job.id)).toMatchObject({ stage: 'estimate_sent', bookingStatus: 'needs_scheduling' });
  });
});

describe('Authorize.net: the balance', () => {
  it('a manager charges the saved card; the invoice is paid and the job closed; managers only, exact amount', async () => {
    const ctx = await gm();
    const { job, invoice } = await invoicedJob(ctx);
    const balance = balanceOf(invoice);
    const total = balance + cardFeeFor(balance, invoice, 'credit');
    await expect(chargeBalance(await ctxFor(USERS.hhmcStaff, 'hhmc', 'live'), invoice.id, { attemptKey: `b${tag()}`, expectedTotalCents: total })).rejects.toThrow(ForbiddenError);
    await expect(chargeBalance(ctx, invoice.id, { attemptKey: `b${tag()}`, expectedTotalCents: total + 1 })).rejects.toThrow(/amount has changed/);

    const charged = await chargeBalance(ctx, invoice.id, { attemptKey: `b${tag()}`, expectedTotalCents: total });
    expect(charged.ok).toBe(true);
    const [row] = await paymentsOf(ctx, invoice.id);
    expect(row).toMatchObject({ status: 'succeeded', provider: 'authorizenet', amountCents: total, feeCents: total - balance, cardLast4: '1111' });
    const t = anet.txn(row.providerRef!)!;
    expect(t.profile).toBeTruthy();
    expect(t.invoiceNumber).toBe(`${job.jobNumber}/${invoice.invoiceNumber}`.slice(0, 20));
    expect((await invoiceNow(ctx, invoice.id)).status).toBe('paid');
    expect((await jobNow(ctx, job.id)).stage).toBe('closed');
  });

  it('the customer pays the invoice on the link with the saved card, or with a new one', async () => {
    const ctx = await gm();
    const { invoice } = await invoicedJob(ctx);
    const customer = await linkCtx(await invoiceLinkFor(ctx, invoice.id));
    const savedQuote = await savedCardForLink(customer);
    expect(savedQuote).toMatchObject({ card: 'Visa •••• 1111' });
    const paid = await paySavedCardByLink(customer, { attemptKey: `s${tag()}`, expectedTotalCents: savedQuote!.totalCents });
    expect(paid.status).toBe('succeeded');
    expect((await invoiceNow(ctx, invoice.id)).status).toBe('paid');

    const other = await invoicedJob(ctx);
    const link = await linkCtx(await invoiceLinkFor(ctx, other.invoice.id));
    const { quote, result } = await payOnLink(link, 'mastercard', 'debit');
    expect(quote).toMatchObject({ baseCents: balanceOf(other.invoice), feeCents: 0 });
    expect(result.status).toBe('succeeded');
    expect((await invoiceNow(ctx, other.invoice.id)).status).toBe('paid');
  });
});

describe('Authorize.net: voids and refunds', () => {
  it('before settlement: only the whole payment can be cancelled, and it is voided; the move comes off the calendar', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDepositWith(ctx, estimate.id, 'visa');
    const [payment] = await paymentsOf(ctx, estimate.id);
    await expect(refundJobPayment(await ctxFor(USERS.hhmcStaff, 'hhmc', 'live'), payment.id, { amount: '10.00', reason: 'Goodwill' })).rejects.toThrow(ForbiddenError);
    const partial = await refundJobPayment(ctx, payment.id, { amount: '10.00', reason: 'Goodwill' });
    expect(partial.ok).toBe(false);
    expect(partial.message).toMatch(/not settled yet/);

    const full = await refundJobPayment(ctx, payment.id, { amount: (payment.amountCents / 100).toFixed(2), reason: 'Customer cancelled' });
    expect(full).toMatchObject({ ok: true });
    expect(full.message).toMatch(/voided/);
    expect(anet.txn(payment.providerRef!)!.status).toBe('voided');
    expect((await paymentsOf(ctx, estimate.id))[0].refundedCents).toBe(payment.amountCents);
    expect((await jobNow(ctx, job.id)).stage).toBe('estimate_sent');
    const rows = await one(ctx, (s) => s.db.select().from(refunds).where(and(s.where(refunds), eq(refunds.paymentId, payment.id))));
    expect(rows.map((r) => r.status).sort()).toEqual(['failed', 'succeeded']);
    const refund = rows.find((r) => r.status === 'succeeded')!;
    expect(refund.providerRef).toBe(`void:${payment.providerRef}`);
  });

  it('after settlement: refunded in part to the same card, with our fields; then the rest', async () => {
    const ctx = await gm();
    const { job, invoice } = await invoicedJob(ctx);
    const balance = balanceOf(invoice);
    const total = balance + cardFeeFor(balance, invoice, 'credit');
    await chargeBalance(ctx, invoice.id, { attemptKey: `b${tag()}`, expectedTotalCents: total });
    anet.settle(new Date());
    const [payment] = await paymentsOf(ctx, invoice.id);
    const partial = await refundJobPayment(ctx, payment.id, { amount: '25.00', reason: 'Scratched table' });
    expect(partial).toMatchObject({ ok: true });
    expect(partial.message).toMatch(/Refunded \$25\.00 to the card/);
    const refundTxn = anet.all().filter((t) => t.type === 'refund').at(-1)!;
    expect(refundTxn).toMatchObject({ refTransId: payment.providerRef, amount: 25 });
    expect(Object.fromEntries(refundTxn.userFields.map((f) => [f.name, f.value]))).toMatchObject({ job_id: job.id, invoice_id: invoice.id, reason: 'Scratched table' });
    expect(await notesOf(ctx, job.id)).toMatch(/Partial refund of \$25\.00 to Visa •••• 1111 through Authorize\.net\. Reason: Scratched table/);
    const rest = await refundJobPayment(ctx, payment.id, { amount: ((total - 2500) / 100).toFixed(2), reason: 'Move redone free' });
    expect(rest.ok).toBe(true);
    expect((await invoiceNow(ctx, invoice.id)).refundedCents).toBe(total);
  });
});

describe('Authorize.net: the webhook', () => {
  it('refuses a missing or wrong signature', async () => {
    const { body } = anet.notification('net.authorize.payment.authcapture.created', '1');
    expect((await handleAuthorizeNetWebhook(body, null)).status).toBe(400);
    expect((await handleAuthorizeNetWebhook(body, `sha512=${'0'.repeat(128)}`)).status).toBe(400);
  });

  it('a payment the page already recorded is not recorded again; the same notification twice is a duplicate', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDepositWith(ctx, estimate.id, 'visa');
    const [payment] = await paymentsOf(ctx, estimate.id);
    const n = anet.notification('net.authorize.payment.authcapture.created', payment.providerRef!);
    expect(await handleAuthorizeNetWebhook(n.body, n.signature)).toMatchObject({ status: 200, body: 'payment succeeded' });
    expect(await handleAuthorizeNetWebhook(n.body, n.signature)).toMatchObject({ status: 200, body: 'duplicate' });
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(1);
    expect((await notesOf(ctx, job.id)).match(/Deposit paid by card/g) ?? []).toHaveLength(1);
  });

  it("Authorize.net's test ping (no payload) is acknowledged and ignored", async () => {
    const body = JSON.stringify({ notificationId: crypto.randomUUID(), eventType: 'net.authorize.webhook.ping', eventDate: new Date().toISOString(), webhookId: 'wh-1' });
    const signature = `sha512=${crypto.createHmac('sha512', FAKE_KEYS.AUTHORIZENET_SANDBOX_SIGNATURE_KEY).update(body).digest('hex').toUpperCase()}`;
    expect(await handleAuthorizeNetWebhook(body, signature)).toMatchObject({ status: 200, body: 'ignored' });
  });

  it('a charge that is not ours (Movegistics on the same account) is acknowledged and ignored', async () => {
    const id = anet.foreignCharge(123.45);
    const n = anet.notification('net.authorize.payment.authcapture.created', id);
    expect(await handleAuthorizeNetWebhook(n.body, n.signature)).toMatchObject({ status: 200, body: 'not ours' });
  });

  it('a void and a refund made in the Authorize.net website reach our records once', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDepositWith(ctx, estimate.id, 'visa');
    const [payment] = await paymentsOf(ctx, estimate.id);
    anet.txn(payment.providerRef!)!.status = 'voided';
    const n = anet.notification('net.authorize.payment.void.created', payment.providerRef!);
    expect(await handleAuthorizeNetWebhook(n.body, n.signature)).toMatchObject({ status: 200, body: 'recorded 1 refund' });
    expect((await paymentsOf(ctx, estimate.id))[0].refundedCents).toBe(payment.amountCents);
    expect((await jobNow(ctx, job.id)).stage).toBe('estimate_sent');
    const again = anet.notification('net.authorize.payment.void.created', payment.providerRef!);
    expect(await handleAuthorizeNetWebhook(again.body, again.signature)).toMatchObject({ status: 200, body: 'refunds already recorded' });
  });
});

describe('Authorize.net: the daily reconciliation', () => {
  it('matches settled payments, skips charges that are not ours, and lists a mismatch', async () => {
    const ctx = await gm();
    const { estimate } = await signedJob(ctx);
    await payDepositWith(ctx, estimate.id, 'visa');
    const [payment] = await paymentsOf(ctx, estimate.id);
    anet.foreignCharge(50);
    const other = await signedJob(ctx);
    await payDepositWith(ctx, other.estimate.id, 'visa');
    const [wrong] = await paymentsOf(ctx, other.estimate.id);
    anet.txn(wrong.providerRef!)!.amount += 1; // settled for a dollar more than we recorded
    const now = new Date();
    anet.settle(now);
    const day = now.toISOString().slice(0, 10);
    const result = await withScope(ctx, 'payments.read', (s) => reconcileDay(s, day, { force: true }));
    expect(result.status).toBe('mismatch');
    expect(result.matched).toBeGreaterThan(0);
    expect(result.mismatches.find((m) => m.transId === wrong.providerRef)).toMatchObject({ kind: 'amount', oursCents: wrong.amountCents, theirsCents: wrong.amountCents + 100 });
    expect(result.mismatches.find((m) => m.transId === payment.providerRef)).toBeUndefined();
    // Run again without "force": already done for that day.
    expect((await withScope(ctx, 'payments.read', (s) => reconcileDay(s, day))).status).toBe('skipped');
  });
});

describe('Authorize.net: saved payment details', () => {
  it('managers reveal details, which is logged; staff cannot; the log hides name, address and ids', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDepositWith(ctx, estimate.id, 'visa');
    const staff = await ctxFor(USERS.hhmcStaff, 'hhmc', 'live');
    await expect(listSavedCards(staff)).rejects.toThrow(ForbiddenError);
    const row = (await listSavedCards(ctx)).find((c) => c.customerId === job.customerId)!;
    expect(Object.keys(row).sort()).toEqual(['customer', 'customerId', 'id', 'isDefault', 'label', 'savedAt']);
    await expect(revealSavedCard(staff, row.id)).rejects.toThrow(ForbiddenError);
    const details = await revealSavedCard(ctx, row.id);
    expect(details).toMatchObject({ cardholderName: 'Parity Tester', brand: 'Visa', last4: '1111', expiry: '12/2030', funding: 'Credit', processor: 'Authorize.net' });
    expect(details.customerRef).toMatch(/^\d+$/);
    expect(details.paymentRef).toMatch(/^\d+$/);
    const log = await listBusinessActivity(ctx, { entityId: row.id, limit: 20 });
    expect(log.rows.find((r) => r.action === 'reveal')?.summary).toMatch(/Viewed payment details of .* \(Visa •••• 1111\)/);
    expect(log.rows.find((r) => r.action === 'create')?.after).toMatchObject({ cardLast4: '1111', cardholderName: '[hidden]', billingLine1: '[hidden]', customerRef: '[hidden]', paymentRef: '[hidden]' });
  });

  it('old Stripe payments stay readable but cannot be refunded here', async () => {
    const ctx = await gm();
    const { estimate } = await signedJob(ctx);
    await payDepositWith(ctx, estimate.id, 'visa');
    const [payment] = await paymentsOf(ctx, estimate.id);
    // An old payment taken through Stripe (history is kept, read-only).
    await withScope(ctx, 'payments.write', (s) => txOf(s).update(payments).set({ provider: 'stripe', providerRef: `pi_old${tag()}` }).where(eq(payments.id, payment.id)));
    const result = await refundJobPayment(ctx, payment.id, { amount: '1.00', reason: 'Old payment' }).catch((e: Error) => ({ ok: false, message: e.message }));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Stripe/);
    expect((await paymentsOf(ctx, estimate.id))[0]).toMatchObject({ provider: 'stripe', refundedCents: 0 });
  });

  it('nothing shaped like a card number is stored anywhere', async () => {
    const luhn = (digits: string) => {
      let sum = 0;
      for (let i = 0; i < digits.length; i += 1) {
        let d = Number(digits[digits.length - 1 - i]);
        if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
        sum += d;
      }
      return sum % 10 === 0;
    };
    const columns = await getDb().execute<{ table_name: string; column_name: string }>(sql`
      select table_name, column_name from information_schema.columns where table_schema = 'public' and data_type in ('text', 'character varying', 'jsonb')`);
    expect([...columns].map((c) => `${c.table_name}.${c.column_name}`).filter((n) => /cvv|cvc|card_number|security_code|pan\b/i.test(n))).toEqual([]);
    const hits: string[] = [];
    for (const table of ['payments', 'refunds', 'hhmc_payment_methods', 'hhmc_notes', 'payment_provider_events', 'payment_reconciliations', 'notifications']) {
      const rows = await getDb().execute<{ doc: string }>(sql.raw(`select row_to_json(t)::text as doc from ${table} t`));
      for (const row of rows) for (const m of row.doc.match(/(?<![\w-])\d{13,19}(?![\w-])/g) ?? []) if (luhn(m)) hits.push(`${table}: ${m.slice(0, 6)}…`);
    }
    expect(hits).toEqual([]);
  });
});

describe('E-sign record', () => {
  it('is written at signing, verifies, cannot be changed, and the customer gets the signed copy', async () => {
    const ctx = await gm();
    const { estimate } = await signedJob(ctx);
    const [record] = await one(ctx, (s) => s.db.select().from(hhmcSignatureRecords).where(and(s.where(hhmcSignatureRecords), eq(hhmcSignatureRecords.estimateId, estimate.id))));
    expect(record).toMatchObject({ signerName: 'Parity Tester', estimateNumber: estimate.estimateNumber, estimateVersion: estimate.version });
    // A NY (local) move signs once (SIGN-1): only the booklets were shown, nothing initialed; the valuation is recorded from the estimate.
    expect(record.clauses.map((c) => c.key)).toEqual(['booklets']);
    expect(record.clauses.every((c) => c.initials === undefined && /^[0-9a-f]{64}$/.test(c.textSha256))).toBe(true);
    expect(record.signingFlow).toBe('single');
    expect(record.consentCheckbox).toEqual({ label: 'I have read and agree to the Terms & Conditions and agree to sign electronically.', checked: true });
    expect(record.valuation).toMatchObject({ title: 'Valuation (liability for loss or damage)', text: estimate.snapshot.valuation });
    expect(record.valuation?.textSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(record.termsUrl).toBe(DEFAULT_TERMS_URL);
    expect(record.consent.version).toMatch(/^esign-consent-v2/);
    expect(record.documentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyRecord(record)).toBe(true);
    expect(verifyRecord({ ...record, signerName: 'Someone Else' })).toBe(false);

    await expect(withScope(ctx, 'hhmc.jobs.read', (s) => txOf(s).execute(sql`update hhmc_signature_records set signer_name = 'X' where id = ${record.id}`))).rejects.toSatisfy(refusedAsAppendOnly);
    if (record.environment === 'live') {
      await expect(withScope(ctx, 'hhmc.jobs.read', (s) => txOf(s).execute(sql`delete from hhmc_signature_records where id = ${record.id}`))).rejects.toSatisfy(refusedAsAppendOnly);
      const [still] = await one(ctx, (s) => s.db.select().from(hhmcSignatureRecords).where(eq(hhmcSignatureRecords.id, record.id)));
      expect(still?.id).toBe(record.id);
    }

    // And through the app: never changed, archived or restored.
    await expect(arrange('hhmc', ctx.environment, (s) => archiveRecord(s, signatureRecordEntity, record.id))).rejects.toThrow(/cannot be changed or deleted/);
    await expect(arrange('hhmc', ctx.environment, (s) => updateRecord(s, signatureRecordEntity, record.id, { signerName: 'X' } as never))).rejects.toThrow(/cannot be changed or deleted/);

    const copy = await signedCopyByLink(await estimateLinkCtx(ctx, estimate.id), 'signed-copy.html');
    const html = new TextDecoder().decode(copy!.bytes);
    expect(html).toContain('Parity Tester');
    expect(html).toContain(record.recordSha256);
    expect(html).toContain('Valuation agreed to');
    expect(html).toContain(DEFAULT_TERMS_URL);
    expect(await signedCopyByLink(await estimateLinkCtx(ctx, estimate.id), 'other.html')).toBeNull();
  });

  it('a NY move signs with one tick box and a name: an unticked box or no name is refused', async () => {
    const ctx = await gm();
    const job = await newJob(ctx, undefined, 'intrastate');
    const estimate = await sendEstimate(ctx, job.id);
    const customer = await estimateLinkCtx(ctx, estimate.id);
    const good = { consent: true, initials: {}, signatureName: 'Parity Tester', ip: '203.0.113.9', userAgent: 'Test browser' };
    await expect(signEstimateByLink(customer, { ...good, consent: false })).rejects.toThrow(/Tick the box to agree to the Terms & Conditions/);
    await expect(signEstimateByLink(customer, { ...good, signatureName: ' ' })).rejects.toThrow(/full name/);
    await expect(signEstimateByLink(customer, good)).resolves.toMatchObject({ status: 'signed', valuationInitials: null });
    const [record] = await one(ctx, (s) => s.db.select().from(hhmcSignatureRecords).where(and(s.where(hhmcSignatureRecords), eq(hhmcSignatureRecords.estimateId, estimate.id))));
    // What was recorded before (time, IP, browser, document fingerprint) is still recorded.
    expect(record).toMatchObject({ signingFlow: 'single', ip: '203.0.113.9', userAgent: 'Test browser' });
    expect(record.signedAt).toBeInstanceOf(Date);
    expect(record.documentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyRecord(record)).toBe(true);
    expect(verifyRecord({ ...record, termsUrl: 'https://example.com/other' })).toBe(false);
    expect(verifyRecord({ ...record, valuation: { ...record.valuation!, text: 'Other' } })).toBe(false);
  });

  it('the Terms & Conditions link in Settings is the one recorded at signing', async () => {
    const ctx = await gm();
    const url = 'https://hiredhandsmoving.com/moving-contract-v2';
    await updateModuleSettings(await ctxFor(USERS.tech, 'hhmc'), { termsUrl: url });
    try {
      const { estimate } = await signedJob(ctx);
      const [record] = await one(ctx, (s) => s.db.select().from(hhmcSignatureRecords).where(and(s.where(hhmcSignatureRecords), eq(hhmcSignatureRecords.estimateId, estimate.id))));
      expect(record.termsUrl).toBe(url);
      await expect(updateModuleSettings(await ctxFor(USERS.tech, 'hhmc'), { termsUrl: 'http://insecure.example.com' })).rejects.toThrow(/https/);
    } finally {
      await updateModuleSettings(await ctxFor(USERS.tech, 'hhmc'), { termsUrl: DEFAULT_TERMS_URL });
    }
  });

  it('an interstate move still needs the consent, every initial and the full name', async () => {
    const ctx = await gm();
    const job = await newJob(ctx, undefined, 'interstate');
    const estimate = await sendEstimate(ctx, job.id);
    const customer = await estimateLinkCtx(ctx, estimate.id);
    const good = { consent: true, initials: { valuation: 'PT', terms: 'PT', booklets: 'PT' }, signatureName: 'Parity Tester', ip: null, userAgent: null };
    await expect(signEstimateByLink(customer, { ...good, consent: false })).rejects.toThrow();
    await expect(signEstimateByLink(customer, { ...good, initials: { valuation: 'PT', terms: 'PT' } })).rejects.toThrow(/Consumer information/);
    await expect(signEstimateByLink(customer, { ...good, initials: { terms: 'PT', booklets: 'PT' } })).rejects.toThrow(/Initial the "Valuation/);
    await expect(signEstimateByLink(customer, { ...good, signatureName: 'P' })).rejects.toThrow();
    await expect(signEstimateByLink(customer, good)).resolves.toMatchObject({ valuationInitials: 'PT' });
    const [record] = await one(ctx, (s) => s.db.select().from(hhmcSignatureRecords).where(and(s.where(hhmcSignatureRecords), eq(hhmcSignatureRecords.estimateId, estimate.id))));
    expect(record.signingFlow).toBe('initials');
    expect(record.clauses.map((c) => [c.key, c.initials])).toEqual([['valuation', 'PT'], ['terms', 'PT'], ['booklets', 'PT']]);
    expect(record.consentCheckbox?.label).toMatch(/^I agree to sign electronically/);
    expect(verifyRecord(record)).toBe(true);
  });
});
