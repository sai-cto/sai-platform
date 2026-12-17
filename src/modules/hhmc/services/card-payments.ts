/**
 * CARD PAYMENTS THROUGH AUTHORIZE.NET: the deposit, the balance, refunds and voids, and what the
 * Authorize.net webhook tells us.
 *
 * The rules (managers and CTO, Dec 2026):
 * - The customer types their card ONLY into Authorize.net's hosted form (Accept.js). We never see
 *   the number or the security code; we get a one-time token, charge it, and save the card as an
 *   Authorize.net customer profile. Authorize.net does not say whether a card is credit or debit,
 *   so the customer says so on the page (kept on the payment and the saved card for the records).
 * - Signing the estimate and paying the deposit (20% of the estimate) is one step on the
 *   customer's page. Paying it saves the card; a manager then confirms the move (BOOK-2).
 * - No card fee (Dec 2026, DECISIONS FEE-0): a card is charged exactly the amount due. NYSDOT no
 *   longer allows movers' card surcharges. Payments taken earlier with a fee keep it on record.
 * - After the move a manager charges the saved card for the invoice balance. A decline keeps
 *   the invoice open; the manager is told and can send the payment link instead.
 * - A manager can refund a payment in full or in part, with a reason. Before the day's batch
 *   settles the payment is voided instead (all of it), so the customer is never charged.
 * - Whatever happens in the customer's browser, Authorize.net also tells our webhook. Both paths
 *   end in settlePayment(), which records a payment once however many times it is called.
 *
 * Money: the customer pays through Authorize.net to Hired Hands' merchant account. This code
 * only tells Authorize.net what to charge.
 */
import { and, eq, inArray, ne } from 'drizzle-orm';
import { isPilotMode, siteUrl } from '@/core/demo/pilot';
import { payments, refunds } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { takeLock } from '@/core/db/lock';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { linkFor } from '@/core/links/links';
import { sendHhmcNotification } from './email/notify';
import {
  anetAccountFor,
  paymentByProviderRef,
  providerFor,
  recordProviderPayment,
  recordProviderRefunds,
  refundPayment,
  takePayment,
  verifyPendingRefunds,
} from '@/core/payments/payments';
import { HELD_REASON, NO_ANSWER_REASON } from '@/core/payments/authorizenet-provider';
import type { CardFunding } from '@/core/payments/provider';
import { ACCEPT_UI_SCRIPT } from '@/core/payments/authorizenet-api';
import {
  acceptFormConfig,
  AnetUnreachableError,
  chargeToken,
  findRecentCharge,
  loadPayment,
  isOpaque,
  paymentProfileCard,
  refundsOf,
  saveCardFromTransaction,
  type Opaque,
  type PaymentOutcome,
  type ProviderEvent,
} from '@/core/payments/authorizenet-gateway';
import { paymentEntity } from '@/core/records/core-entities';
import { authorize, can } from '@/core/rbac/permissions';
import { daysToReconcile, reconcileDay, reconcileHealth, recentReconciliations, type ReconcileHealth } from '@/core/payments/reconcile';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { estimateEntity, invoiceEntity, jobEntity, noteEntity } from '../entities';
import { CORE, P } from '../permissions';
import { invoiceStatusAfterPayment } from '../rules';
import { hhmcEstimates, hhmcInvoices } from '../schema';
import { loadSettings } from '../settings';
import { cancelQueued, receiptWillBeEmailed } from './automations';
import { afterDepositPaid, depositCovered, markNeedsScheduling, releaseAppointments } from './booking';
import { loadCustomer, loadEstimate, loadInvoice, loadJob, money, personName, PURPOSE } from './common';
import { applyDeposit, depositJob, estimateForDeposit } from './estimates';
import { assertInvoiceOpen, balanceOf, creditInvoice } from './invoices';
import { depositsReceived, moveStage } from './jobs';
import { balanceDueCents, baseTotalCents, mulDivRound, parseMoney } from './pricing';
import { anetProfileFor, brandLabel, cardLabel, cardOnFile, merchantCustomerId, saveCard } from './saved-cards';

/** How card payments work here: Authorize.net's hosted form, the test-card choice (no processor), or not at all. */
export type CardMode = 'authorizenet' | 'mock' | 'off';

export function cardMode(ctx: Pick<BusinessContext, 'environment'>): CardMode {
  if (providerFor(ctx.environment).name === 'authorizenet') return 'authorizenet';
  // The pilot's live mode without a card processor takes no card payments (P5-31).
  return isPilotMode() && ctx.environment === 'live' ? 'off' : 'mock';
}

export type CardFormConfig = { apiLoginId: string; clientKey: string; scriptUrl: string; sandbox: boolean };

/**
 * What the browser needs to show Authorize.net's hosted card form. Neither value is a secret
 * (they identify the merchant account to the form). Null when the form cannot be shown now.
 */
export async function cardFormConfig(ctx: Pick<BusinessContext, 'environment'>): Promise<CardFormConfig | null> {
  const account = anetAccountFor(ctx.environment);
  if (!account || cardMode(ctx) !== 'authorizenet') return null;
  try {
    const config = await acceptFormConfig(account);
    return { ...config, scriptUrl: ACCEPT_UI_SCRIPT[account], sandbox: account === 'sandbox' };
  } catch (error) {
    console.error('Authorize.net card form unavailable:', error instanceof Error ? error.message : error);
    return null;
  }
}

const FUNDINGS: readonly CardFunding[] = ['credit', 'debit', 'prepaid'];

/** The card type the customer chose on the page; anything else is refused. */
export function parseFunding(value: unknown): CardFunding {
  const found = FUNDINGS.find((f) => f === value);
  if (!found) throw new ValidationError('Choose whether this is a credit or a debit card.');
  return found;
}

type FeeRule = { convenienceFeeOn: boolean; convenienceFeeBp: number };

/**
 * The card fee on a payment: always 0 (FEE-0). An older estimate or invoice may still say its fee
 * was on; it is not charged any more.
 */
export function cardFeeFor(baseCents: number, rule: FeeRule, funding: CardFunding): number {
  void baseCents;
  void rule;
  void funding;
  return 0;
}

const ATTEMPT_KEY = /^[A-Za-z0-9_-]{8,80}$/;

// ---------------------------------------------------------------- what is being paid

type Payable = {
  kind: 'deposit' | 'invoice';
  job: Awaited<ReturnType<typeof loadJob>>;
  estimate: typeof hhmcEstimates.$inferSelect | null;
  invoice: typeof hhmcInvoices.$inferSelect | null;
  /** What is owed, before any card fee. */
  baseCents: number;
  fee: FeeRule;
  description: string;
  /** The first part of the payment's idempotency key (the attempt key completes it). */
  keyPrefix: string;
};

async function depositPayable(s: Scope, estimateId: string): Promise<Payable> {
  const estimate = await estimateForDeposit(s, estimateId);
  const job = await depositJob(s, estimate);
  return {
    kind: 'deposit',
    job,
    estimate,
    invoice: null,
    baseCents: estimate.depositCents,
    fee: { convenienceFeeOn: estimate.snapshot.convenienceFeeOn, convenienceFeeBp: estimate.snapshot.convenienceFeeBp },
    description: `Deposit for ${job.jobNumber} (${estimate.estimateNumber} v${estimate.version})`,
    keyPrefix: `hhmc-deposit:${estimate.id}`,
  };
}

async function invoicePayable(s: Scope, invoiceId: string): Promise<Payable> {
  // The job's lock first, then the invoice's, like settlePayment: the webhook for this very payment
  // can arrive while it is being recorded, and the two must wait for each other, not collide.
  await takeLock(s, `hhmc-estimates:${(await loadInvoice(s, invoiceId)).jobId}`);
  await takeLock(s, `hhmc-invoice-pay:${invoiceId}`);
  const invoice = await loadInvoice(s, invoiceId);
  assertInvoiceOpen(invoice);
  const baseCents = balanceOf(invoice);
  if (baseCents <= 0) throw new ValidationError('This invoice has no balance to pay.');
  const job = await loadJob(s, invoice.jobId);
  return {
    kind: 'invoice',
    job,
    estimate: null,
    invoice,
    baseCents,
    fee: { convenienceFeeOn: invoice.convenienceFeeOn, convenienceFeeBp: invoice.convenienceFeeBp },
    description: `Payment on ${invoice.invoiceNumber} (${job.jobNumber})`,
    keyPrefix: `hhmc-invoice:${invoice.id}`,
  };
}

/** A customer link pays exactly the one estimate or invoice it is for. */
function linkPayable(s: Scope): Promise<Payable> {
  const { ctx } = s;
  const subjectId = ctx.link?.subjectId ?? '';
  if (linkFor(ctx, PURPOSE.estimate, subjectId)) return depositPayable(s, subjectId);
  if (linkFor(ctx, PURPOSE.invoice, subjectId)) return invoicePayable(s, subjectId);
  throw new NotFoundError();
}

function linkPermission(ctx: BusinessContext): string {
  if (ctx.link?.purpose === PURPOSE.estimate) return P.customerEstimate;
  if (ctx.link?.purpose === PURPOSE.invoice) return P.customerInvoice;
  throw new NotFoundError();
}

/** The Authorize.net invoice number: "<job number>/<estimate or invoice number>" (20 characters at most). */
export function anetInvoiceNumber(p: { job: { jobNumber: string }; estimate: { estimateNumber: string } | null; invoice: { invoiceNumber: string } | null }): string {
  return `${p.job.jobNumber}/${p.invoice?.invoiceNumber ?? p.estimate?.estimateNumber ?? ''}`.slice(0, 20);
}

/** Sent to Authorize.net with every charge (its merchant-defined fields): which business, job, estimate or invoice, and customer. */
function metadataFor(s: Scope, p: Payable, extra: { baseCents: number; feeCents: number; idempotencyKey: string; source: string; funding: CardFunding }): Record<string, string> {
  return {
    sai_business: s.ctx.business.id,
    sai_env: s.ctx.environment,
    sai_module: 'hhmc',
    business: s.ctx.business.code,
    kind: p.kind,
    job_id: p.job.id,
    job_number: p.job.jobNumber,
    customer_id: p.job.customerId,
    ...(p.estimate ? { estimate_id: p.estimate.id, estimate_number: `${p.estimate.estimateNumber} v${p.estimate.version}` } : {}),
    ...(p.invoice ? { invoice_id: p.invoice.id, invoice_number: p.invoice.invoiceNumber } : {}),
    base_cents: String(extra.baseCents),
    fee_cents: String(extra.feeCents),
    idempotency_key: extra.idempotencyKey,
    source: extra.source,
    funding: extra.funding,
  };
}

// ---------------------------------------------------------------- the customer pays (link)

export type CardQuote = {
  baseCents: number;
  feeCents: number;
  totalCents: number;
  /** 4 for 4%; null when no fee applies to this card. */
  feePercent: number | null;
  funding: CardFunding;
  card: string;
};

function quoteFor(p: Payable, card: { label: string; funding: CardFunding }): CardQuote {
  const feeCents = cardFeeFor(p.baseCents, p.fee, card.funding);
  return {
    baseCents: p.baseCents,
    feeCents,
    totalCents: p.baseCents + feeCents,
    feePercent: feeCents > 0 ? p.fee.convenienceFeeBp / 100 : null,
    funding: card.funding,
    card: card.label,
  };
}

/** What the customer will pay with a credit or a debit card (shown before they pay). */
export async function quoteByLink(ctx: BusinessContext, funding: CardFunding): Promise<CardQuote> {
  return withScope(ctx, linkPermission(ctx), async (s) => quoteFor(await linkPayable(s), { label: funding === 'credit' ? 'Credit card' : 'Debit card', funding }));
}

export type PayResult =
  | { status: 'succeeded'; message: string }
  | { status: 'processing'; message: string }
  | { status: 'failed'; message: string };

export type BillingInput = { firstName: string; lastName: string; address: string; city: string; state: string; zip: string };

export type PayByLinkInput = {
  /** The one-time token Authorize.net's hosted form gave the browser. */
  opaque: Opaque;
  funding: CardFunding;
  billing: BillingInput;
  attemptKey: string;
  /** The total the customer was shown: anything else is refused. */
  expectedTotalCents: number;
  ip: string | null;
};

function cleanBilling(b: BillingInput): BillingInput {
  const t = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, max);
  const out = { firstName: t(b.firstName, 50), lastName: t(b.lastName, 50), address: t(b.address, 60), city: t(b.city, 40), state: t(b.state, 40), zip: t(b.zip, 20) };
  if (!out.firstName || !out.lastName) throw new ValidationError('Enter the cardholder\'s first and last name.');
  if (!out.address || !out.zip) throw new ValidationError('Enter the card\'s billing address and ZIP code.');
  return out;
}

/**
 * The customer pays on their link: charges the card they typed into Authorize.net's hosted
 * form, saves it for the balance, and records the payment (a manager confirms the move afterwards).
 */
export async function payByLink(ctx: BusinessContext, input: PayByLinkInput, now: Date = new Date()): Promise<PayResult> {
  if (!ATTEMPT_KEY.test(input.attemptKey)) throw new ValidationError('Reload the page and try again.');
  if (!isOpaque(input.opaque)) throw new ValidationError('Enter your card details again.');
  const funding = parseFunding(input.funding);
  const billing = cleanBilling(input.billing);
  const account = anetAccountFor(ctx.environment);
  if (!account || cardMode(ctx) !== 'authorizenet') throw new ValidationError('Card payments are not available right now.');
  // An earlier payment that is held or got no answer is looked up first: never two charges for one amount.
  const earlier = await checkPaymentByLink(ctx, now);
  if (earlier) return earlier;
  const done = await withScope(ctx, linkPermission(ctx), async (s): Promise<Settled> => {
    const p = await linkPayable(s);
    await refuseWhilePending(s, p);
    const quote = quoteFor(p, { label: '', funding });
    if (quote.totalCents !== input.expectedTotalCents) throw new ValidationError('The total has changed. Check the amount and confirm again.');
    const customer = await loadCustomer(s, p.job.customerId);
    const idempotencyKey = `${p.keyPrefix}:${input.attemptKey}`;
    // The same attempt sent twice (a double tap), or already recorded by the webhook: done.
    const [already] = await s.db.select().from(payments).where(and(s.where(payments, 'include'), eq(payments.idempotencyKey, idempotencyKey))).limit(1);
    if (already?.status === 'succeeded') {
      const booked = p.kind === 'deposit' && p.job.stage === 'booked';
      return { result: { status: 'succeeded', message: p.kind === 'deposit' ? depositMessage(booked, false) : 'Your payment was received. Thank you!' } as PayResult, confirmJobId: null, receipt: false };
    }
    const invoiceNumber = anetInvoiceNumber(p);
    const metadata = metadataFor(s, p, { baseCents: quote.baseCents, feeCents: quote.feeCents, idempotencyKey, source: 'customer_link', funding });
    let outcome: PaymentOutcome;
    try {
      outcome = await chargeToken(account, {
        amountCents: quote.totalCents,
        invoiceNumber,
        description: `${ctx.business.name}: ${p.description}`,
        metadata,
        funding,
        opaque: input.opaque,
        customer: { id: merchantCustomerId(customer), email: customer.email },
        billTo: { ...billing, country: 'US' },
        customerIp: input.ip,
      });
    } catch (error) {
      if (!(error instanceof AnetUnreachableError)) throw error;
      console.error('Authorize.net payment: no answer:', error.message);
      const found = await findRecentCharge(account, invoiceNumber, idempotencyKey).catch(() => null);
      // Not found does not mean not charged: kept as pending until Authorize.net can say.
      outcome = found ?? { account, id: '', status: 'held', amountCents: quote.totalCents, metadata, customerRef: null, paymentMethodRef: null, card: null, failureReason: NO_ANSWER_REASON, failureCode: null };
    }
    return settlePayment(s, outcome, now);
  });
  if (done.pending) await tellManagersPending(ctx, done.pending);
  if (done.confirmJobId) return { ...done.result, message: depositMessage(await afterDepositPaid(ctx, done.confirmJobId, now), done.receipt) };
  return done.result;
}

/**
 * What the customer is told after paying a deposit: the date is "booked" ONLY when the booking
 * went through; otherwise the office confirms it. A receipt is promised only if one will be sent.
 */
export function depositMessage(booked: boolean, receipt: boolean): string {
  return `${booked ? 'Thank you! Your deposit is paid and your move date is booked.' : 'Thank you! Your deposit is paid. Our office will confirm your move date with you shortly.'}${receipt ? ' A receipt is on its way by email.' : ''}`;
}

// ---------------------------------------------------------------- recording what Authorize.net did

/** A card payment that is held or got no answer, as the managers are told about it. */
type PendingAlert = { jobId: string; jobNumber: string; amount: string; what: string; reason: string };
type Settled = { result: PayResult; confirmJobId: string | null; receipt: boolean; pending?: PendingAlert };

const HELD_MESSAGE = 'Your payment is being reviewed by the card company. Please do not pay again: this page will show it once it is approved.';
const NO_ANSWER_MESSAGE = 'The card company did not answer, so we do not know yet whether your payment went through. Please do not pay again: check here in a few minutes.';

const cents = (text: string | undefined): number => (/^\d{1,10}$/.test(text ?? '') ? Number(text) : 0);

/** Saves the card a payment was made with, so the balance can be charged later. Best effort. */
async function keepCard(s: Scope, customerId: string, outcome: PaymentOutcome): Promise<boolean> {
  try {
    const funding = outcome.card?.funding ?? 'unknown';
    let saved: { customerProfileId: string; paymentProfileId: string; card: NonNullable<PaymentOutcome['card']> } | null = null;
    if (outcome.customerRef && outcome.paymentMethodRef) {
      const card = await paymentProfileCard(outcome.account, outcome.customerRef, outcome.paymentMethodRef, funding);
      if (card) saved = { customerProfileId: outcome.customerRef, paymentProfileId: outcome.paymentMethodRef, card };
    } else {
      const customer = await loadCustomer(s, customerId);
      saved = await saveCardFromTransaction(outcome.account, { transId: outcome.id, customerProfileId: await anetProfileFor(s, customerId), merchantCustomerId: merchantCustomerId(customer), email: customer.email, funding });
    }
    if (!saved) return false;
    // The name and billing address the customer typed on the page, when Authorize.net's copy has none.
    const card = { ...saved.card, cardholderName: saved.card.cardholderName ?? outcome.card?.cardholderName ?? null, billingAddress: saved.card.billingAddress ?? outcome.card?.billingAddress ?? null };
    await saveCard(s, customerId, { provider: 'authorizenet', customerRef: saved.customerProfileId, paymentMethodRef: saved.paymentProfileId, card });
    return true;
  } catch (error) {
    if (!(error instanceof AnetUnreachableError)) throw error;
    console.error('Authorize.net: the card could not be saved:', error.message);
    return false;
  }
}

/**
 * Writes a finished Authorize.net payment into our records: the payment row, the deposit on the
 * estimate or the credit on the invoice, the card on file, the receipt. Called from the
 * customer's page and by the webhook; whichever comes first does the work and the other finds
 * it done (one payment row per attempt, guaranteed by its key).
 */
export async function settlePayment(s: Scope, outcome: PaymentOutcome, now: Date = new Date()): Promise<Settled> {
  const m = outcome.metadata;
  if (m.sai_business !== s.ctx.business.id || m.sai_env !== s.ctx.environment || m.sai_module !== 'hhmc') throw new NotFoundError();
  if (!m.idempotency_key || !isUuid(m.job_id ?? '')) throw new NotFoundError();
  // The job's lock first, then the invoice's: the same order as everything else that touches them.
  await takeLock(s, `hhmc-estimates:${m.job_id}`);
  if (m.kind === 'invoice' && isUuid(m.invoice_id ?? '')) await takeLock(s, `hhmc-invoice-pay:${m.invoice_id}`);
  const succeeded = outcome.status === 'succeeded';
  const held = outcome.status === 'held';
  let feeCents = cents(m.fee_cents);
  if (cents(m.base_cents) + feeCents !== outcome.amountCents) feeCents = 0;
  const base = m.kind === 'deposit' ? `Deposit for ${m.job_number} (${m.estimate_number})` : `Payment on ${m.invoice_number} (${m.job_number})`;
  const { payment, created, opened } = await recordProviderPayment(s, {
    idempotencyKey: m.idempotency_key,
    status: succeeded ? 'succeeded' : held ? 'pending' : 'failed',
    amountCents: outcome.amountCents,
    feeCents,
    description: `${base}${feeCents ? `, incl. credit card fee ${money(feeCents)}` : ''}`,
    customerId: isUuid(m.customer_id ?? '') ? m.customer_id : null,
    subjectType: m.kind === 'deposit' ? estimateEntity.key : invoiceEntity.key,
    subjectId: m.kind === 'deposit' ? m.estimate_id : m.invoice_id,
    providerRef: outcome.id || null,
    cardBrand: outcome.card ? brandLabel(outcome.card.brand) : null,
    cardLast4: outcome.card?.last4 ?? null,
    failureReason: held ? (outcome.failureReason ?? HELD_REASON) : outcome.failureReason,
  });
  if (held && payment.status !== 'succeeded') {
    const reason = payment.failureReason ?? HELD_REASON;
    if (opened) await pendingNote(s, m.job_id, payment.amountCents, reason);
    return {
      result: { status: 'processing', message: outcome.id ? HELD_MESSAGE : NO_ANSWER_MESSAGE },
      confirmJobId: null,
      receipt: false,
      ...(opened ? { pending: { jobId: m.job_id, jobNumber: m.job_number, amount: money(payment.amountCents), what: base, reason } } : {}),
    };
  }
  if (!succeeded && !held) return { result: { status: 'failed', message: outcome.failureReason ?? 'The card was declined. Please try another card.' }, confirmJobId: null, receipt: false };
  const receipt = await receiptWillBeEmailed(s);
  const thanks = m.kind === 'deposit' ? depositMessage((await loadJob(s, m.job_id)).stage === 'booked', receipt) : `Thank you! Your payment was received.${receipt ? ' A receipt is on its way by email.' : ''}`;
  if (!created) return { result: { status: 'succeeded', message: thanks }, confirmJobId: null, receipt };

  const note = (body: string) => createRecord(s, noteEntity, { jobId: m.job_id, kind: 'note', body, authorName: 'System' });
  if (isUuid(m.customer_id ?? '') && !(await keepCard(s, m.customer_id, outcome)))
    await note(`The card used for ${money(payment.amountCents)} could not be saved with Authorize.net, so "Charge remaining balance" is not available. Send the customer the payment link for the balance.`);

  if (m.kind === 'deposit') {
    const estimate = await loadEstimate(s, m.estimate_id);
    const job = await loadJob(s, estimate.jobId);
    if (estimate.depositPaymentId || estimate.depositPaidCents > 0) {
      await note(`A second card payment of ${money(payment.amountCents)} arrived for a deposit that was already paid. Refund it from Payments if it was not meant.`);
      return { result: { status: 'succeeded', message: thanks }, confirmJobId: null, receipt };
    }
    await applyDeposit(s, estimate, job, payment, now);
    return { result: { status: 'succeeded', message: thanks }, confirmJobId: job.id, receipt };
  }

  const invoice = await loadInvoice(s, m.invoice_id);
  const open = invoice.status === 'sent' || invoice.status === 'partially_paid';
  const credit = open ? Math.min(payment.amountCents - payment.feeCents, Math.max(balanceOf(invoice), 0)) : 0;
  if (credit < payment.amountCents - payment.feeCents)
    await note(`A card payment of ${money(payment.amountCents)} arrived on ${invoice.invoiceNumber} for more than its balance. Refund the difference from Payments.`);
  if (credit > 0) await creditInvoice(s, invoice, payment, credit, now);
  return { result: { status: 'succeeded', message: thanks }, confirmJobId: null, receipt };
}

// ---------------------------------------------------------------- payments held, or with no answer

/** How long Authorize.net gets to show a charge it never answered about, before it counts as not made. */
const NO_ANSWER_WAIT_MS = 10 * 60_000;

function pendingNote(s: Scope, jobId: string, amountCents: number, reason: string) {
  return createRecord(s, noteEntity, {
    jobId,
    kind: 'note',
    body: `A card payment of ${money(amountCents)} is not settled yet: ${reason} Do not charge the customer again until it is checked (Payments > Check with Authorize.net).`,
    authorName: 'System',
  });
}

async function tellManagersPending(ctx: BusinessContext, p: PendingAlert) {
  await notifyManagers(ctx, {
    subject: `Card payment to check: ${p.jobNumber} (${p.amount})`,
    body: `${p.what}: ${p.amount}.\n\n${p.reason}\n\nDo not charge the customer again until it is checked. It is checked automatically every time the scheduler runs. To check it now, open the work request, find the payment and press "Check with Authorize.net". A payment held for review is approved or declined in Authorize.net:\n${siteUrl()}/console/${ctx.business.slug}/${ctx.environment}/app/jobs/${p.jobId}`,
    subjectType: jobEntity.key,
    subjectId: p.jobId,
  });
}

const pendingWhere = (s: Scope, subjectId?: string) =>
  and(s.where(payments, 'include'), eq(payments.provider, 'authorizenet'), eq(payments.status, 'pending'), subjectId ? eq(payments.subjectId, subjectId) : undefined);

/** Inside the charge's own transaction (its lock is held): refuses while an earlier payment is pending. */
async function refuseWhilePending(s: Scope, p: Payable): Promise<void> {
  const [row] = await s.db.select({ id: payments.id }).from(payments).where(pendingWhere(s, (p.invoice ?? p.estimate)!.id)).limit(1);
  if (row) throw new ValidationError('An earlier card payment is still being checked. Please do not pay again: reload this page in a few minutes.');
}

/**
 * Asks Authorize.net what became of one pending payment and records it: paid, declined, still
 * held, or (after ten minutes with no trace of it) never charged. Null = nothing is pending any more
 * and no money was taken.
 */
async function settlePending(s: Scope, row: typeof payments.$inferSelect, now: Date): Promise<Settled | null> {
  const waiting = (message: string): Settled => ({ result: { status: 'processing', message }, confirmJobId: null, receipt: false });
  const account = anetAccountFor(s.ctx.environment);
  const subject = await jobOfPayment(s, row);
  if (!account || !subject || !row.idempotencyKey) return waiting(NO_ANSWER_MESSAGE);
  const job = await loadJob(s, subject.jobId);
  let outcome: PaymentOutcome | null;
  try {
    outcome = row.providerRef ? await loadPayment(account, row.providerRef) : await findRecentCharge(account, anetInvoiceNumber({ job, estimate: subject.estimate, invoice: subject.invoice }), row.idempotencyKey, row.createdAt);
  } catch (error) {
    if (!(error instanceof AnetUnreachableError)) throw error;
    console.error('Authorize.net pending payment: no answer:', error.message);
    return waiting(NO_ANSWER_MESSAGE);
  }
  if (!outcome && row.providerRef) return waiting(HELD_MESSAGE);
  if (outcome && !outcome.voided) {
    const done = await settlePayment(s, outcome, now);
    return done.result.status === 'failed' ? null : done;
  }
  if (!outcome && now.getTime() - row.createdAt.getTime() < NO_ANSWER_WAIT_MS) return waiting(NO_ANSWER_MESSAGE);
  await takeLock(s, `hhmc-estimates:${job.id}`);
  const failureReason = outcome ? 'Cancelled in Authorize.net: the card was not charged.' : 'Authorize.net has no record of this charge: the card was not charged.';
  // The webhook may have recorded it while we asked: only a payment still pending is closed.
  const [still] = await s.db.select({ id: payments.id }).from(payments).where(and(pendingWhere(s), eq(payments.id, row.id))).limit(1);
  if (!still) return null;
  await updateRecord(s, paymentEntity, row.id, { status: 'failed', failureReason });
  await createRecord(s, noteEntity, { jobId: job.id, kind: 'note', body: `The card payment of ${money(row.amountCents)} that was being checked did not go through. ${failureReason}`, authorName: 'System' });
  return null;
}

/** Checks every pending card payment on one estimate or invoice. Null when none is pending any more and none was paid. */
async function checkPending(ctx: BusinessContext, permission: string, subjectId: string, now: Date): Promise<PayResult | null> {
  const rows = await withScope(ctx, permission, (s) => s.db.select().from(payments).where(pendingWhere(s, subjectId)).orderBy(payments.createdAt));
  let answer: PayResult | null = null;
  for (const row of rows) {
    const done = await withScope(ctx, permission, (s) => settlePending(s, row, now));
    if (!done) continue;
    const message = done.confirmJobId ? depositMessage(await afterDepositPaid(ctx, done.confirmJobId, now), done.receipt) : done.result.message;
    if (answer?.status !== 'succeeded') answer = { ...done.result, message };
  }
  return answer;
}

/** The customer's page: checks a payment that is held or got no answer. Null = nothing pending, so they may pay. */
export async function checkPaymentByLink(ctx: BusinessContext, now: Date = new Date()): Promise<PayResult | null> {
  return checkPending(ctx, linkPermission(ctx), ctx.link?.subjectId ?? '', now);
}

/** Whether the customer's page must show "being checked" instead of the payment form. */
export async function hasPendingPaymentByLink(ctx: BusinessContext): Promise<boolean> {
  const subjectId = ctx.link?.subjectId ?? '';
  return withScope(ctx, linkPermission(ctx), async (s) => (await s.db.select({ id: payments.id }).from(payments).where(pendingWhere(s, subjectId)).limit(1)).length > 0);
}

/** "Check with Authorize.net" (managers) on a card payment that is held or got no answer. */
export async function checkPendingPayment(ctx: BusinessContext, paymentId: string, now: Date = new Date()): Promise<string> {
  if (ctx.link) throw new ForbiddenError(P.paymentsCharge);
  if (!isUuid(paymentId)) throw new NotFoundError();
  const row = await withScope(ctx, P.paymentsCharge, async (s) => {
    authorize(ctx, CORE.paymentsWrite);
    authorize(ctx, P.jobsWrite);
    authorize(ctx, P.estimatesWrite);
    authorize(ctx, P.invoicesWrite);
    const [found] = await s.db.select().from(payments).where(and(s.where(payments), eq(payments.id, paymentId))).limit(1);
    return found;
  });
  if (!row?.subjectId) throw new NotFoundError();
  if (row.status !== 'pending') return 'This payment is already settled: reload the page.';
  const result = await checkPending(ctx, P.paymentsCharge, row.subjectId, now);
  if (!result) {
    // The webhook or the scheduler may have settled it while we asked.
    const status = await withScope(ctx, P.paymentsCharge, async (s) => (await s.db.select({ status: payments.status }).from(payments).where(and(s.where(payments), eq(payments.id, paymentId))).limit(1))[0]?.status);
    return status === 'succeeded' ? 'Checked: the payment went through and is recorded.' : 'Checked: the card was not charged. The customer can pay again.';
  }
  if (result.status === 'succeeded') return 'Checked: the payment went through and is recorded.';
  return 'Still open at Authorize.net. If it is held for review, approve or decline it there; otherwise check again in a few minutes. Do not charge the customer again yet.';
}

/** Run by the scheduler: every pending card payment, so none waits for somebody to look. */
export async function checkPendingInScope(s: Scope, now: Date = new Date()): Promise<string> {
  const rows = await s.db.select().from(payments).where(pendingWhere(s)).orderBy(payments.createdAt);
  let settled = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      // Each in its own transaction: one that cannot be read must not undo or stop the others.
      const open = await withScope(s.ctx, 'business.overview.read', async (own) => {
        const done = await settlePending(own, row, now);
        if (done?.confirmJobId) await markNeedsScheduling(own, done.confirmJobId, now);
        return done?.result.status === 'processing';
      });
      if (!open) settled += 1;
    } catch (error) {
      failed += 1;
      console.error(`Pending card payment ${row.id} could not be checked:`, error instanceof Error ? error.message : error);
    }
  }
  return `checked ${rows.length}, settled ${settled}${failed ? `, failed ${failed}` : ''}`;
}

// ---------------------------------------------------------------- a manager charges the balance

export type BalanceCharge = {
  card: string;
  baseCents: number;
  feeCents: number;
  totalCents: number;
  feePercent: number | null;
  funding: CardFunding;
};

function fundingOf(card: { provider: string; funding: CardFunding }): CardFunding {
  // The stand-in card of a site without a card processor counts as a credit card.
  if (card.provider === 'mock') return 'credit';
  // What the customer said when they paid with it (Authorize.net does not tell us).
  return card.funding;
}

async function balanceChargeFor(s: Scope, invoice: typeof hhmcInvoices.$inferSelect): Promise<{ quote: BalanceCharge; card: NonNullable<Awaited<ReturnType<typeof cardOnFile>>> } | null> {
  const card = await cardOnFile(s, invoice.customerId);
  const baseCents = balanceOf(invoice);
  if (!card || baseCents <= 0) return null;
  if (card.provider !== providerFor(s.ctx.environment).name) return null;
  const funding = fundingOf(card);
  const feeCents = cardFeeFor(baseCents, invoice, funding);
  return { card, quote: { card: cardLabel(card), baseCents, feeCents, totalCents: baseCents + feeCents, feePercent: feeCents > 0 ? invoice.convenienceFeeBp / 100 : null, funding } };
}

/**
 * What "Charge remaining balance" would charge, for the button's confirm dialog: the saved card,
 * the balance, the fee (credit cards only) and the total. Null when there is nothing to charge
 * or the person may not charge cards. `error` = the card company could not be asked right now.
 */
export async function balanceChargePreview(ctx: BusinessContext, invoiceId: string): Promise<{ quote: BalanceCharge | null; error: string | null }> {
  if (ctx.link || !can(ctx, P.paymentsCharge) || !can(ctx, CORE.paymentsWrite) || !can(ctx, P.invoicesWrite) || cardMode(ctx) === 'off') return { quote: null, error: null };
  try {
    return await withScope(ctx, P.paymentsCharge, async (s) => {
      const invoice = await loadInvoice(s, invoiceId);
      if (invoice.status !== 'sent' && invoice.status !== 'partially_paid') return { quote: null, error: null };
      return { quote: (await balanceChargeFor(s, invoice))?.quote ?? null, error: null };
    });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) return { quote: null, error: null };
    console.error('Could not prepare the balance charge:', error instanceof Error ? error.message : error);
    return { quote: null, error: 'The saved card could not be checked just now. Reload the page to try again.' };
  }
}

/**
 * "Charge remaining balance" (managers only): charges the customer's saved card for the invoice
 * balance, plus the card fee when it is a credit card. A decline keeps the invoice open, leaves
 * a note on the job and emails the manager; the payment link is the fallback.
 */
export async function chargeBalance(
  ctx: BusinessContext,
  invoiceId: string,
  input: { attemptKey: string; expectedTotalCents: number },
  now: Date = new Date(),
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  if (ctx.link) throw new ForbiddenError(P.paymentsCharge);
  if (!ATTEMPT_KEY.test(input.attemptKey)) throw new ValidationError('Reload the page and try again.');
  const earlier = isUuid(invoiceId) ? await checkPending(ctx, P.paymentsCharge, invoiceId, now) : null;
  if (earlier?.status === 'succeeded') return { ok: true, message: 'An earlier card payment on this invoice went through and is now recorded. Nothing more was charged.' };
  if (earlier) return { ok: false, message: 'An earlier card payment on this invoice is still being checked with Authorize.net, so nothing was charged now. Do not charge it again yet.' };
  const done = await withScope(ctx, P.paymentsCharge, async (s) => {
    authorize(ctx, CORE.paymentsWrite);
    authorize(ctx, P.invoicesWrite);
    authorize(ctx, P.jobsWrite);
    const p = await invoicePayable(s, invoiceId);
    await refuseWhilePending(s, p);
    const invoice = p.invoice!;
    await takeLock(s, `hhmc-estimates:${p.job.id}`);
    const charge = await balanceChargeFor(s, invoice);
    if (!charge) throw new ValidationError('This customer has no card on file. Send the payment link instead.');
    const { quote, card } = charge;
    if (quote.totalCents !== input.expectedTotalCents) throw new ValidationError('The amount has changed. Reload the page and check it again.');
    const idempotencyKey = `${p.keyPrefix}:${input.attemptKey}`;
    // The same attempt sent twice (a double click), or already recorded by the webhook: done.
    const [already] = await s.db.select().from(payments).where(and(s.where(payments, 'include'), eq(payments.idempotencyKey, idempotencyKey))).limit(1);
    if (already?.status === 'succeeded') return { ok: true as const, total: already.amountCents, receipt: false };
    const payment = await takePayment(s, {
      amountCents: quote.totalCents,
      feeCents: quote.feeCents,
      description: `${p.description}${quote.feeCents ? `, incl. credit card fee ${money(quote.feeCents)}` : ''} · saved card charged by ${ctx.actor.name}`,
      idempotencyKey,
      customerId: invoice.customerId,
      method: 'card',
      paymentMethodToken: card.paymentRef ?? card.stripePaymentMethodId ?? undefined,
      providerCustomerRef: card.customerRef ?? card.stripeCustomerId ?? undefined,
      invoiceNumber: anetInvoiceNumber(p),
      funding: quote.funding,
      offSession: true,
      savedCard: { brand: brandLabel(card.cardBrand), last4: card.cardLast4 },
      metadata: metadataFor(s, p, { baseCents: quote.baseCents, feeCents: quote.feeCents, idempotencyKey, source: 'saved_card', funding: quote.funding }),
      subjectType: invoiceEntity.key,
      subjectId: invoice.id,
    });
    if (payment.status === 'pending') {
      await pendingNote(s, p.job.id, payment.amountCents, payment.failureReason ?? NO_ANSWER_REASON);
      return { ok: false as const, reason: payment.failureReason ?? NO_ANSWER_REASON, alert: null };
    }
    if (payment.status !== 'succeeded') {
      const reason = payment.failureReason ?? 'The card was declined.';
      await createRecord(s, noteEntity, { jobId: p.job.id, kind: 'note', body: `The saved card (${quote.card}) could not be charged ${money(quote.totalCents)} for ${invoice.invoiceNumber}: ${reason} The invoice stays open; send the customer the payment link.`, authorName: ctx.actor.name });
      const customer = await loadCustomer(s, invoice.customerId);
      return { ok: false as const, reason, alert: { invoiceNumber: invoice.invoiceNumber, jobNumber: p.job.jobNumber, jobId: p.job.id, customer: personName(customer), card: quote.card, total: money(quote.totalCents) } };
    }
    await creditInvoice(s, invoice, payment, quote.baseCents, now);
    return { ok: true as const, total: quote.totalCents, receipt: await receiptWillBeEmailed(s) };
  });
  if (done.ok) return { ok: true, message: `Charged ${money(done.total)}.${done.receipt ? ' The receipt is on its way to the customer.' : ' No receipt email is sent (automatic customer emails are off): send one from the invoice if needed.'}` };
  const a = done.alert;
  if (!a) return { ok: false, message: `Not settled yet. ${done.reason} Do not charge the customer again: press "Check with Authorize.net" on the payment in a few minutes.` };
  await notifyManagers(ctx, {
    subject: `Card declined: ${a.invoiceNumber} (${a.customer})`,
    body: `The saved card ${a.card} was declined when ${ctx.actor.name} tried to charge ${a.total} for invoice ${a.invoiceNumber} (${a.jobNumber}, ${a.customer}).\n\nReason: ${done.reason}\n\nThe invoice is still open. Open it and press "Send payment link" so the customer can pay with another card:\n${siteUrl()}/console/${ctx.business.slug}/${ctx.environment}/app/invoices/${invoiceId}`,
    subjectType: invoiceEntity.key,
    subjectId: invoiceId,
  });
  return { ok: false, message: `The card was not charged. ${done.reason} The invoice is still open: send the payment link so the customer can pay another way.` };
}

/** The card on file a customer may use on their invoice link: its label and the total, or null. */
export async function savedCardForLink(ctx: BusinessContext): Promise<BalanceCharge | null> {
  if (ctx.link?.purpose !== PURPOSE.invoice || cardMode(ctx) === 'off') return null;
  return withScope(ctx, P.customerInvoice, async (s) => {
    const invoice = await loadInvoice(s, ctx.link!.subjectId);
    if (invoice.status !== 'sent' && invoice.status !== 'partially_paid') return null;
    return (await balanceChargeFor(s, invoice))?.quote ?? null;
  });
}

/** The customer pays their invoice with the card they saved when paying the deposit. */
export async function paySavedCardByLink(ctx: BusinessContext, input: { attemptKey: string; expectedTotalCents: number }, now: Date = new Date()): Promise<PayResult> {
  if (ctx.link?.purpose !== PURPOSE.invoice) throw new NotFoundError();
  if (!ATTEMPT_KEY.test(input.attemptKey)) throw new ValidationError('Reload the page and try again.');
  const earlier = await checkPaymentByLink(ctx, now);
  if (earlier) return earlier;
  const done = await withScope(ctx, P.customerInvoice, async (s): Promise<{ result: PayResult; pending?: PendingAlert }> => {
    const p = await linkPayable(s);
    await refuseWhilePending(s, p);
    const invoice = p.invoice!;
    await takeLock(s, `hhmc-estimates:${p.job.id}`);
    const charge = await balanceChargeFor(s, invoice);
    if (!charge) throw new ValidationError('There is no card on file. Enter a card instead.');
    const { quote, card } = charge;
    if (quote.totalCents !== input.expectedTotalCents) throw new ValidationError('The total has changed. Check the amount and confirm again.');
    const idempotencyKey = `${p.keyPrefix}:${input.attemptKey}`;
    const [already] = await s.db.select().from(payments).where(and(s.where(payments, 'include'), eq(payments.idempotencyKey, idempotencyKey))).limit(1);
    if (already?.status === 'succeeded') return { result: { status: 'succeeded', message: 'Thank you! Your payment was received.' } };
    const payment = await takePayment(s, {
      amountCents: quote.totalCents,
      feeCents: quote.feeCents,
      description: `${p.description}${quote.feeCents ? `, incl. credit card fee ${money(quote.feeCents)}` : ''} · card on file, paid by the customer`,
      idempotencyKey,
      customerId: invoice.customerId,
      method: 'card',
      paymentMethodToken: card.paymentRef ?? card.stripePaymentMethodId ?? undefined,
      providerCustomerRef: card.customerRef ?? card.stripeCustomerId ?? undefined,
      invoiceNumber: anetInvoiceNumber(p),
      funding: quote.funding,
      savedCard: { brand: brandLabel(card.cardBrand), last4: card.cardLast4 },
      metadata: metadataFor(s, p, { baseCents: quote.baseCents, feeCents: quote.feeCents, idempotencyKey, source: 'customer_saved_card', funding: quote.funding }),
      subjectType: invoiceEntity.key,
      subjectId: invoice.id,
    });
    if (payment.status === 'pending') {
      const reason = payment.failureReason ?? NO_ANSWER_REASON;
      await pendingNote(s, p.job.id, payment.amountCents, reason);
      return { result: { status: 'processing', message: payment.providerRef ? HELD_MESSAGE : NO_ANSWER_MESSAGE }, pending: { jobId: p.job.id, jobNumber: p.job.jobNumber, amount: money(payment.amountCents), what: p.description, reason } };
    }
    if (payment.status !== 'succeeded') return { result: { status: 'failed', message: `${payment.failureReason ?? 'The card was declined.'} Please enter another card.` } };
    await creditInvoice(s, invoice, payment, quote.baseCents, now);
    return { result: { status: 'succeeded', message: `Thank you! Your payment was received.${(await receiptWillBeEmailed(s)) ? ' A receipt is on its way by email.' : ''}` } };
  });
  if (done.pending) await tellManagersPending(ctx, done.pending);
  return done.result;
}

/** Tells the managers by email (the company address in Settings, and whoever is acting). Best effort. */
async function notifyManagers(ctx: BusinessContext, message: { subject: string; body: string; subjectType: string; subjectId: string }) {
  try {
    const settings = await loadSettings(ctx);
    const recipients = [...new Set([settings.companyEmail, ctx.actor.email].map((e) => e?.trim().toLowerCase()).filter((e): e is string => Boolean(e) && /^[^@\s]+@[^@\s]+$/.test(e!)))];
    if (recipients.length === 0) return;
    const system: BusinessContext = { ...ctx, permissions: new Set([...ctx.permissions, CORE.notificationsWrite]) };
    await withScope(system, CORE.notificationsWrite, async (s) => {
      for (const recipient of recipients) await sendHhmcNotification(s, { recipient, ...message });
    });
  } catch (error) {
    console.error('Could not email the managers:', error instanceof Error ? error.message : error);
  }
}

// ---------------------------------------------------------------- refunds

async function jobOfPayment(s: Scope, payment: typeof payments.$inferSelect) {
  if (payment.subjectType === estimateEntity.key && payment.subjectId) {
    const [estimate] = await s.db.select().from(hhmcEstimates).where(and(s.where(hhmcEstimates, 'include'), eq(hhmcEstimates.id, payment.subjectId))).limit(1);
    if (estimate) return { jobId: estimate.jobId, estimate, invoice: null };
  }
  if (payment.subjectType === invoiceEntity.key && payment.subjectId) {
    const [invoice] = await s.db.select().from(hhmcInvoices).where(and(s.where(hhmcInvoices, 'include'), eq(hhmcInvoices.id, payment.subjectId))).limit(1);
    if (invoice) return { jobId: invoice.jobId, estimate: null, invoice };
  }
  if (payment.subjectType === jobEntity.key && payment.subjectId) return { jobId: payment.subjectId, estimate: null, invoice: null };
  return null;
}

/**
 * Brings the estimate, invoice and job in line with money sent back:
 * - a deposit refund lowers the deposit received. Only a FULL refund of the deposit payment takes a
 *   Confirmed move off the calendar (back to "Estimate sent"). A partial refund (goodwill, a
 *   price correction) keeps the move booked: QA, Dec 3 2026, a $10 refund freed the trucks of a
 *   paid move without telling anyone;
 * - on an OPEN invoice the refunded part is owed again (the balance goes back up);
 * - on a PAID invoice nothing is owed again: it stays paid and shows what was refunded.
 * `payment` is the row BEFORE this refund; `amountCents` is what was just sent back.
 */
async function applyRefund(s: Scope, payment: typeof payments.$inferSelect, amountCents: number, reason: string, by: string, now: Date) {
  const subject = await jobOfPayment(s, payment);
  if (!subject) return;
  const system: Scope = { ...s, ctx: { ...s.ctx, permissions: new Set([...s.ctx.permissions, P.jobsWrite, P.estimatesWrite, P.invoicesWrite, CORE.schedulingWrite]) } };
  // The part of the refund that had been credited (the rest was card fee).
  const baseShare = payment.amountCents > 0 ? mulDivRound(amountCents, payment.amountCents - payment.feeCents, payment.amountCents) : 0;
  const notes: string[] = [];
  let invoice = subject.invoice;
  // A deposit: paid on the estimate, or (moves brought over from Movegistics) on the work request.
  if (!subject.invoice) {
    const estimate = subject.estimate;
    // An imported deposit has no payment id on the estimate.
    if (estimate && (estimate.depositPaymentId === payment.id || estimate.depositPaymentId === null))
      await updateRecord(system, estimateEntity, estimate.id, { depositPaidCents: Math.max(0, estimate.depositPaidCents - amountCents) });
    const [billed] = await s.db
      .select()
      .from(hhmcInvoices)
      .where(and(s.where(hhmcInvoices, 'include'), eq(hhmcInvoices.jobId, subject.jobId), ne(hhmcInvoices.status, 'void')))
      .limit(1);
    invoice = billed ?? null;
    if (invoice && (invoice.status === 'draft' || invoice.status === 'sent' || invoice.status === 'partially_paid')) {
      invoice = await updateRecord(system, invoiceEntity, invoice.id, { depositReceivedCents: Math.max(0, invoice.depositReceivedCents - baseShare), refundedCents: invoice.refundedCents + amountCents });
      notes.push(`The balance of ${invoice.invoiceNumber} went up by ${money(baseShare)}.`);
    } else if (invoice) {
      invoice = await updateRecord(system, invoiceEntity, invoice.id, { refundedCents: invoice.refundedCents + amountCents });
    } else {
      const job = await loadJob(s, subject.jobId);
      const wholePaymentBack = payment.refundedCents + amountCents >= payment.amountCents;
      if (job.stage === 'booked' && !wholePaymentBack) {
        notes.push('The move stays booked (a partial refund). Cancel it on the work request if the customer is not moving with us.');
      } else if (job.stage === 'booked' && estimate && !depositCovered(await depositsReceived(s, job.id), estimate.depositCents)) {
        await releaseAppointments(system, job.id, 'Deposit refunded');
        await moveStage(system, job.id, 'estimate_sent', {}, now);
        await cancelQueued(system, { triggers: ['job_booked', 'move_reminder'], jobId: job.id }, 'The deposit was refunded.');
        notes.push('The move came off the calendar (back to Estimate sent): its deposit is no longer fully paid.');
      }
    }
  } else if (invoice) {
    if (invoice.status === 'sent' || invoice.status === 'partially_paid') {
      const paidCents = Math.max(0, invoice.paidCents - baseShare);
      const balance = balanceDueCents(baseTotalCents(invoice), invoice.depositReceivedCents, paidCents);
      invoice = await updateRecord(system, invoiceEntity, invoice.id, { paidCents, refundedCents: invoice.refundedCents + amountCents, status: invoiceStatusAfterPayment(balance, paidCents > 0) });
      notes.push(`The balance of ${invoice.invoiceNumber} went up by ${money(baseShare)}.`);
    } else {
      invoice = await updateRecord(system, invoiceEntity, invoice.id, { refundedCents: invoice.refundedCents + amountCents });
      notes.push(`${invoice.invoiceNumber} stays ${invoice.status === 'paid' ? 'paid' : invoice.status}; it now shows ${money(invoice.refundedCents)} refunded.`);
    }
  }
  const full = payment.refundedCents + amountCents >= payment.amountCents;
  const how = payment.provider === 'authorizenet' ? `to ${cardLabel(payment)} through Authorize.net` : payment.provider === 'manual' ? '(recorded only: return the money the way it was paid)' : '(test card)';
  await createRecord(system, noteEntity, {
    jobId: subject.jobId,
    kind: 'note',
    body: [`${full ? 'Full' : 'Partial'} refund of ${money(amountCents)} ${how}. Reason: ${reason}`, ...notes].join(' '),
    authorName: by,
  });
}

/**
 * Refund a payment in full or in part (managers only), with a reason. A card payment taken
 * through Authorize.net goes back to the same card (voided, if it has not settled yet); cash, check and Shopify payments
 * are only recorded as refunded (the money goes back the way it came).
 */
export async function refundJobPayment(
  ctx: BusinessContext,
  paymentId: string,
  input: { amount: string; reason: string },
  now: Date = new Date(),
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  if (ctx.link) throw new ForbiddenError(P.paymentsRefund);
  const reason = input.reason.trim();
  if (reason.length < 3) throw new ValidationError('Give the reason for the refund.');
  if (reason.length > 300) throw new ValidationError('Keep the reason to 300 characters.');
  const amountCents = parseMoney(input.amount);
  if (amountCents === null || amountCents <= 0) throw new ValidationError('Enter the refund amount in dollars.');
  if (!isUuid(paymentId)) throw new NotFoundError();
  return withScope(ctx, P.paymentsRefund, async (s) => {
    authorize(ctx, CORE.paymentsWrite);
    authorize(ctx, P.jobsWrite);
    const [found] = await s.db.select().from(payments).where(and(s.where(payments), eq(payments.id, paymentId))).limit(1);
    if (!found) throw new NotFoundError();
    const subject = await jobOfPayment(s, found);
    if (!subject) throw new ValidationError('This payment does not belong to a work request.');
    await takeLock(s, `hhmc-estimates:${subject.jobId}`);
    if (subject.invoice) await takeLock(s, `hhmc-invoice-pay:${subject.invoice.id}`);
    // Read again now that nobody else can be changing it.
    const [payment] = await s.db.select().from(payments).where(and(s.where(payments), eq(payments.id, paymentId))).limit(1);
    const job = await loadJob(s, subject.jobId);
    const refund = await refundPayment(s, {
      paymentId,
      amountCents,
      reason,
      metadata: {
        sai_business: ctx.business.id,
        sai_env: ctx.environment,
        sai_module: 'hhmc',
        business: ctx.business.code,
        job_id: job.id,
        job_number: job.jobNumber,
        customer_id: job.customerId,
        ...(subject.estimate ? { estimate_id: subject.estimate.id, estimate_number: `${subject.estimate.estimateNumber} v${subject.estimate.version}` } : {}),
        ...(subject.invoice ? { invoice_id: subject.invoice.id, invoice_number: subject.invoice.invoiceNumber } : {}),
        reason: reason.slice(0, 300),
        refunded_by: ctx.actor.name.slice(0, 100),
      },
    });
    if (refund.status === 'unknown') {
      await createRecord(s, noteEntity, { jobId: job.id, kind: 'note', body: `Refund of ${money(amountCents)} pending verification: Authorize.net did not answer, so it is not known whether the money went back. Press "Check with Authorize.net" on the payment before refunding again. Reason given: ${reason}`, authorName: ctx.actor.name });
      return { ok: false as const, message: `Pending verification: Authorize.net did not answer, so it is not known yet whether the ${money(amountCents)} refund went through. Do not refund again: press "Check with Authorize.net" on this payment in a few minutes.` };
    }
    if (refund.status !== 'succeeded') return { ok: false as const, message: `The refund did not go through. ${refund.reason.split('FAILED: ')[1] ?? ''}`.trim() };
    await applyRefund(s, payment, amountCents, reason, ctx.actor.name, now);
    if (refund.providerRef?.startsWith('void:'))
      return { ok: true as const, message: `Cancelled (voided) ${money(amountCents)} before it settled: the customer's card is not charged at all.` };
    return { ok: true as const, message: `Refunded ${money(amountCents)}${payment.provider === 'authorizenet' ? ' to the card. It usually reaches the customer in 5 to 10 days.' : '.'}` };
  });
}

/**
 * "Check with Authorize.net" (managers) for a payment with a refund pending verification: asks
 * Authorize.net what it holds against the charge, records a refund that went through exactly
 * once (and updates the deposit or invoice), or clears one that did not so it can be sent again.
 */
export async function verifyRefund(ctx: BusinessContext, paymentId: string, now: Date = new Date()): Promise<{ ok: boolean; message: string }> {
  if (ctx.link) throw new ForbiddenError(P.paymentsRefund);
  if (!isUuid(paymentId)) throw new NotFoundError();
  return withScope(ctx, P.paymentsRefund, async (s) => {
    authorize(ctx, CORE.paymentsWrite);
    authorize(ctx, P.jobsWrite);
    const [found] = await s.db.select().from(payments).where(and(s.where(payments), eq(payments.id, paymentId))).limit(1);
    if (!found) throw new NotFoundError();
    const subject = await jobOfPayment(s, found);
    if (subject) await takeLock(s, `hhmc-estimates:${subject.jobId}`);
    if (subject?.invoice) await takeLock(s, `hhmc-invoice-pay:${subject.invoice.id}`);
    const account = anetAccountFor(ctx.environment);
    const lookup = async (ref: string) => {
      if (found.provider !== 'authorizenet' || !account) throw new ValidationError('Only a payment taken through Authorize.net can be checked.');
      try {
        return await refundsOf(account, ref);
      } catch (error) {
        if (error instanceof AnetUnreachableError) throw new ValidationError('Authorize.net still does not answer. The refund stays "Pending verification"; try again in a few minutes.');
        throw error;
      }
    };
    const before = found;
    const { recorded, cleared } = await verifyPendingRefunds(s, paymentId, lookup, now);
    let running = before;
    for (const r of recorded) {
      await applyRefund(s, running, r.amountCents, r.reason || 'Refunded in Authorize.net', ctx.actor.name, now);
      running = { ...running, refundedCents: running.refundedCents + r.amountCents };
    }
    if (recorded.length) return { ok: true, message: `Verified: Authorize.net shows ${recorded.length === 1 ? 'the refund' : `${recorded.length} refunds`} of ${money(recorded.reduce((t, r) => t + r.amountCents, 0))}. It is recorded once.` };
    if (cleared) return { ok: true, message: 'Verified: Authorize.net shows no refund, so nothing went back to the customer. You can refund again.' };
    return { ok: true, message: 'Nothing is pending verification on this payment.' };
  });
}

/** Refunds still pending verification (for the Today view). */
export async function pendingRefunds(s: Scope) {
  return s.db
    .select({ id: refunds.id, paymentId: refunds.paymentId, amountCents: refunds.amountCents, createdAt: refunds.createdAt, subjectType: payments.subjectType, subjectId: payments.subjectId })
    .from(refunds)
    .innerJoin(payments, eq(payments.id, refunds.paymentId))
    .where(and(s.where(refunds), eq(refunds.status, 'unknown')));
}

// ---------------------------------------------------------------- the Authorize.net webhook

/**
 * What Authorize.net tells our webhook (src/app/api/authorizenet/webhook), already checked and
 * read back by the core. Every branch is safe to run twice.
 */
export async function handlePaymentEvent(ctx: BusinessContext, event: ProviderEvent, now: Date = new Date()): Promise<string> {
  if ('payment' in event) {
    if (event.payment.metadata.sai_module !== 'hhmc') return 'not an HHMC payment';
    const done = await withScope(ctx, CORE.paymentsWrite, (s) => settlePayment(s, event.payment, now));
    if (done.confirmJobId) await afterDepositPaid(ctx, done.confirmJobId, now);
    return `payment ${done.result.status}`;
  }
  return withScope(ctx, CORE.paymentsWrite, async (s) => {
    const known = await paymentByProviderRef(s, event.paymentRef);
    if (!known) return 'refund for a payment we do not have';
    const subject = await jobOfPayment(s, known);
    if (subject) await takeLock(s, `hhmc-estimates:${subject.jobId}`);
    let before = known;
    const added = await recordProviderRefunds(s, known.id, event.refunds);
    for (const refund of added) {
      await applyRefund(s, before, refund.amountCents, refund.reason || 'Refunded in Authorize.net', 'Authorize.net', now);
      before = { ...before, refundedCents: before.refundedCents + refund.amountCents };
    }
    return added.length ? `recorded ${added.length} refund${added.length === 1 ? '' : 's'}` : 'refunds already recorded';
  });
}

// ---------------------------------------------------------------- the customer's receipt

export type ReceiptLine = { id: string; paidAt: Date | null; amountCents: number; feeCents: number; refundedCents: number; card: string | null; method: string };

/** The payments made on this link's estimate or invoice, for the receipt on the customer's page. */
export async function receiptByLink(ctx: BusinessContext): Promise<ReceiptLine[]> {
  const subjectId = ctx.link?.subjectId ?? '';
  return withScope(ctx, linkPermission(ctx), async (s) => {
    const rows = await s.db
      .select()
      .from(payments)
      .where(and(s.where(payments, 'include'), eq(payments.subjectId, subjectId), eq(payments.status, 'succeeded')))
      .orderBy(payments.createdAt);
    return rows.map((p) => ({ id: p.id, paidAt: p.paidAt, amountCents: p.amountCents, feeCents: p.feeCents, refundedCents: p.refundedCents, card: p.cardLast4 ? cardLabel(p) : null, method: p.method }));
  });
}

// ---------------------------------------------------------------- the daily reconciliation

/**
 * Card payments against what Authorize.net settled (core/payments/reconcile.ts), run by the
 * scheduler: every day since the last complete check up to yesterday (a failed or incomplete day
 * is retried, a missed day is backfilled). The managers are emailed when something does not match
 * or a check cannot finish; the Today view shows the same, with a Retry button.
 */
export async function reconcilePaymentsInScope(s: Scope, now: Date = new Date()): Promise<string> {
  const days = await daysToReconcile(s, now);
  const out: string[] = [];
  for (const day of days) out.push(await reconcileOneDay(s, day, false));
  return out.join('; ') || 'nothing to check';
}

async function reconcileOneDay(s: Scope, day: string, force: boolean): Promise<string> {
  const result = await reconcileDay(s, day, { force });
  if (result.status === 'mismatch' || result.status === 'failed' || result.status === 'incomplete') {
    const lines = result.mismatches.slice(0, 20).map((m) => `- ${m.kind.replace('_', ' ')}: ${m.invoiceNumber ?? ''} transaction ${m.transId ?? '—'}: ours ${m.oursCents === null ? '—' : money(m.oursCents)}, Authorize.net ${m.theirsCents === null ? '—' : money(m.theirsCents)}. ${m.note}`);
    await notifyManagers(s.ctx, {
      subject: result.status === 'mismatch' ? `Payments to check: ${result.mismatches.length} mismatch${result.mismatches.length === 1 ? '' : 'es'} on ${day}` : `Payment check for ${day} could not finish`,
      body: `${result.status === 'mismatch' ? `The check of card payments against what Authorize.net settled on ${day} found:` : `The check of card payments for ${day} could not finish (Authorize.net did not answer, or a transaction could not be read). It is retried automatically every time the scheduler runs; you can also press Retry on the Today page.`}\n\n${lines.join('\n')}\n\n${siteUrl()}/console/${s.ctx.business.slug}/${s.ctx.environment}/app`,
      subjectType: 'core.payment',
      subjectId: s.ctx.business.id,
    });
  }
  return `${day}: ${result.status}, ${result.matched}/${result.settled} matched, ${result.mismatches.length} mismatches`;
}

/** "Retry" on one day's payment check (managers): runs it again now, whatever it found before. */
export async function retryReconciliation(ctx: BusinessContext, day: string): Promise<string> {
  if (ctx.link) throw new ForbiddenError(P.paymentMethodsRead);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ValidationError('Choose a day.');
  const system: BusinessContext = { ...ctx, permissions: new Set([...ctx.permissions, CORE.paymentsRead, CORE.notificationsWrite]) };
  return withScope(system, P.paymentMethodsRead, async (s) => {
    authorize(ctx, P.jobsWrite);
    return reconcileOneDay(s, day, true);
  });
}

/** The payment checks' state for the Today view (null when no card processor is connected). */
export async function reconciliationHealth(ctx: BusinessContext, now: Date = new Date()): Promise<ReconcileHealth | null> {
  if (ctx.link || !can(ctx, P.paymentMethodsRead)) return null;
  return withScope(ctx, P.paymentMethodsRead, (s) => reconcileHealth({ ...s, ctx: { ...s.ctx, permissions: new Set([...s.ctx.permissions, CORE.paymentsRead]) } }, now));
}

export type ReconciliationRow = Awaited<ReturnType<typeof recentReconciliations>>[number];

/** The last two weeks of checks, for Data › Payment methods (managers). */
export async function reconciliationsFor(ctx: BusinessContext): Promise<ReconciliationRow[]> {
  if (ctx.link) throw new ForbiddenError(P.paymentMethodsRead);
  return withScope(ctx, P.paymentMethodsRead, (s) => recentReconciliations({ ...s, ctx: { ...s.ctx, permissions: new Set([...s.ctx.permissions, CORE.paymentsRead]) } }));
}

/** Refunds still pending verification on these payments (payments panel: "Pending verification"). */
export async function pendingRefundsFor(ctx: BusinessContext, paymentIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (paymentIds.length === 0 || !can(ctx, CORE.paymentsRead)) return out;
  const rows = await withScope(ctx, CORE.paymentsRead, (s) =>
    s.db.select({ paymentId: refunds.paymentId, amountCents: refunds.amountCents }).from(refunds).where(and(s.where(refunds), eq(refunds.status, 'unknown'), inArray(refunds.paymentId, paymentIds))),
  );
  for (const r of rows) out.set(r.paymentId, (out.get(r.paymentId) ?? 0) + r.amountCents);
  return out;
}
