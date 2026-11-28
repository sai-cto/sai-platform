/**
 * CARD PAYMENTS THROUGH STRIPE (test mode): the deposit, the balance, refunds, and what the
 * Stripe webhook tells us.
 *
 * The rules (managers and CTO, Nov 2026):
 * - The customer types their card ONLY into Stripe's own form (the Payment Element). We never
 *   see the number or the security code; Stripe tells us the brand, last four digits, expiry,
 *   whether it is a credit or a debit card, and the name and billing address they gave.
 * - Signing the estimate leads to the deposit (20% of the estimate). Paying it saves the card
 *   for later and CONFIRMS the move: it goes on the calendar.
 * - The card fee (Settings › "Card convenience fee", 4%) is added to CREDIT card payments only,
 *   never to debit or prepaid cards, and only when the estimate or invoice has the fee switched
 *   on. The customer sees the fee and the total before they pay.
 * - After the move a manager charges the saved card for the invoice balance. A decline keeps
 *   the invoice open; the manager is told and can send the payment link instead.
 * - A manager can refund a payment in full or in part, with a reason.
 * - Whatever happens in the customer's browser, Stripe also tells our webhook. Both paths end
 *   in settleIntent(), which records a payment once however many times it is called.
 *
 * Money: the customer pays Stripe, Stripe pays SAI's bank. This code only tells Stripe what
 * to charge.
 */
import { and, eq, ne } from 'drizzle-orm';
import { isPilotMode, siteUrl } from '@/core/demo/pilot';
import { payments } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { takeLock } from '@/core/db/lock';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { linkFor } from '@/core/links/links';
import { sendNotification } from '@/core/notifications/notifications';
import {
  paymentByProviderRef,
  providerFor,
  recordDispute,
  recordProviderPayment,
  recordProviderRefunds,
  refundPayment,
  takePayment,
} from '@/core/payments/payments';
import type { CardFunding } from '@/core/payments/provider';
import {
  chargeNewCard,
  loadIntent,
  previewCard,
  savedCard,
  stripePublishableKey,
  type IntentOutcome,
  type ProviderEvent,
} from '@/core/payments/stripe-gateway';
import { authorize, can } from '@/core/rbac/permissions';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { estimateEntity, invoiceEntity, jobEntity, noteEntity } from '../entities';
import { CORE, P } from '../permissions';
import { invoiceStatusAfterPayment } from '../rules';
import { hhmcEstimates, hhmcInvoices } from '../schema';
import { loadSettings } from '../settings';
import { cancelQueued } from './automations';
import { confirmAfterDeposit, depositCovered, releaseAppointments } from './booking';
import { loadCustomer, loadEstimate, loadInvoice, loadJob, money, personName, PURPOSE } from './common';
import { applyDeposit, depositJob, estimateForDeposit } from './estimates';
import { assertInvoiceOpen, balanceOf, creditInvoice } from './invoices';
import { depositsReceived, moveStage } from './jobs';
import { balanceDueCents, baseTotalCents, cardFeeOnPayment, mulDivRound, parseMoney } from './pricing';
import { brandLabel, cardLabel, cardOnFile, saveCard, stripeCustomerFor } from './saved-cards';

/** How card payments work here: Stripe's form, the test-card choice (no processor), or not at all. */
export type CardMode = 'stripe' | 'mock' | 'off';

export function cardMode(ctx: Pick<BusinessContext, 'environment'>): CardMode {
  if (providerFor(ctx.environment).name === 'stripe') return 'stripe';
  // The pilot's live mode without a card processor takes no card payments (P5-31).
  return isPilotMode() && ctx.environment === 'live' ? 'off' : 'mock';
}

/** What the browser needs to show Stripe's card form. The publishable key is not a secret. */
export function stripeFormConfig(): { publishableKey: string } {
  return { publishableKey: stripePublishableKey() };
}

type FeeRule = { convenienceFeeOn: boolean; convenienceFeeBp: number };

/** The card fee on `baseCents`: only when the fee is on, and only for a credit card. */
export function cardFeeFor(baseCents: number, rule: FeeRule, funding: CardFunding): number {
  return rule.convenienceFeeOn && funding === 'credit' ? cardFeeOnPayment(baseCents, rule.convenienceFeeBp) : 0;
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

/** Sent to Stripe with every charge: which business, job, estimate or invoice, and customer. */
function metadataFor(s: Scope, p: Payable, extra: { baseCents: number; feeCents: number; idempotencyKey: string; source: string }): Record<string, string> {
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

function quoteFor(p: Payable, card: { brand: string; last4: string; funding: CardFunding }): CardQuote {
  const feeCents = cardFeeFor(p.baseCents, p.fee, card.funding);
  return {
    baseCents: p.baseCents,
    feeCents,
    totalCents: p.baseCents + feeCents,
    feePercent: feeCents > 0 ? p.fee.convenienceFeeBp / 100 : null,
    funding: card.funding,
    card: cardLabel({ cardBrand: card.brand, cardLast4: card.last4 }),
  };
}

/**
 * Step 1 of paying: the customer has typed a card into Stripe's form (nothing is charged yet).
 * Stripe tells us whether it is a credit or a debit card, so the page can show the fee and the
 * exact total BEFORE they pay.
 */
export async function quoteCardByLink(ctx: BusinessContext, confirmationTokenId: string): Promise<CardQuote> {
  return withScope(ctx, linkPermission(ctx), async (s) => {
    const p = await linkPayable(s);
    const card = await previewCard(confirmationTokenId);
    if (!card) throw new ValidationError('Enter your card details again.');
    return quoteFor(p, card);
  });
}

export type PayResult =
  | { status: 'succeeded'; message: string }
  /** The bank wants the customer to approve the payment (3-D Secure): Stripe's script takes over. */
  | { status: 'requires_action'; clientSecret: string; paymentIntentId: string }
  | { status: 'processing'; message: string }
  | { status: 'failed'; message: string };

/**
 * Step 2: the customer has seen the total and pressed Pay. Charges the card through Stripe and
 * saves it for later. `expectedTotalCents` is the total they were shown: anything else is refused.
 */
export async function payByLink(
  ctx: BusinessContext,
  input: { confirmationTokenId: string; attemptKey: string; expectedTotalCents: number; returnPath?: string },
  now: Date = new Date(),
): Promise<PayResult> {
  if (!ATTEMPT_KEY.test(input.attemptKey)) throw new ValidationError('Reload the page and try again.');
  const done = await withScope(ctx, linkPermission(ctx), async (s) => {
    const p = await linkPayable(s);
    const card = await previewCard(input.confirmationTokenId);
    if (!card) throw new ValidationError('Enter your card details again.');
    const quote = quoteFor(p, card);
    if (quote.totalCents !== input.expectedTotalCents) throw new ValidationError('The total has changed. Check the amount and confirm again.');
    const customer = await loadCustomer(s, p.job.customerId);
    const idempotencyKey = `${p.keyPrefix}:${input.attemptKey}`;
    const outcome = await chargeNewCard({
      amountCents: quote.totalCents,
      description: p.description,
      customerRef: await stripeCustomerFor(s, customer),
      confirmationTokenId: input.confirmationTokenId,
      // Cards never leave the page (3-D Secure opens on it); Stripe still wants somewhere to return to.
      returnUrl: `${siteUrl()}${input.returnPath ?? '/'}`,
      metadata: metadataFor(s, p, { baseCents: quote.baseCents, feeCents: quote.feeCents, idempotencyKey, source: 'customer_link' }),
      idempotencyKey: `${s.ctx.business.id}:${s.ctx.environment}:${idempotencyKey}`,
    });
    if (outcome.status === 'requires_action' && outcome.clientSecret)
      return { result: { status: 'requires_action', clientSecret: outcome.clientSecret, paymentIntentId: outcome.id } as PayResult, confirmJobId: null };
    return settleIntent(s, outcome, now);
  });
  if (done.confirmJobId) await confirmAfterDeposit(ctx, done.confirmJobId, now);
  return done.result;
}

/**
 * After 3-D Secure: the browser says it is done; we ask Stripe what really happened. The
 * payment must be the one for this link's estimate or invoice.
 */
export async function finishPayByLink(ctx: BusinessContext, paymentIntentId: string, now: Date = new Date()): Promise<PayResult> {
  const permission = linkPermission(ctx);
  const outcome = await loadIntent(paymentIntentId);
  const subjectId = ctx.link?.subjectId ?? '';
  if (!outcome || outcome.metadata.sai_business !== ctx.business.id || outcome.metadata.sai_env !== ctx.environment) throw new NotFoundError();
  if (outcome.metadata.estimate_id !== subjectId && outcome.metadata.invoice_id !== subjectId) throw new NotFoundError();
  const done = await withScope(ctx, permission, (s) => settleIntent(s, outcome, now));
  if (done.confirmJobId) await confirmAfterDeposit(ctx, done.confirmJobId, now);
  return done.result;
}

// ---------------------------------------------------------------- recording what Stripe did

type Settled = { result: PayResult; confirmJobId: string | null };

const cents = (text: string | undefined): number => (/^\d{1,10}$/.test(text ?? '') ? Number(text) : 0);

/**
 * Writes a finished Stripe payment into our records: the payment row, the deposit on the
 * estimate or the credit on the invoice, the card on file, the receipt. Called from the
 * customer's page, after 3-D Secure, and by the webhook; whichever comes first does the work
 * and the others find it done (one payment row per attempt, guaranteed by its key).
 */
export async function settleIntent(s: Scope, outcome: IntentOutcome, now: Date = new Date()): Promise<Settled> {
  const m = outcome.metadata;
  if (m.sai_business !== s.ctx.business.id || m.sai_env !== s.ctx.environment || m.sai_module !== 'hhmc') throw new NotFoundError();
  if (outcome.status === 'processing' || outcome.status === 'requires_action')
    return { result: { status: 'processing', message: 'Your payment is still being processed. We will email your receipt as soon as it is complete.' }, confirmJobId: null };
  if (!m.idempotency_key || !isUuid(m.job_id ?? '')) throw new NotFoundError();
  // The job's lock first, then the invoice's: the same order as everything else that touches them.
  await takeLock(s, `hhmc-estimates:${m.job_id}`);
  if (m.kind === 'invoice' && isUuid(m.invoice_id ?? '')) await takeLock(s, `hhmc-invoice-pay:${m.invoice_id}`);
  const succeeded = outcome.status === 'succeeded';
  let feeCents = cents(m.fee_cents);
  if (cents(m.base_cents) + feeCents !== outcome.amountCents) feeCents = 0;
  const base = m.kind === 'deposit' ? `Deposit for ${m.job_number} (${m.estimate_number})` : `Payment on ${m.invoice_number} (${m.job_number})`;
  const { payment, created } = await recordProviderPayment(s, {
    idempotencyKey: m.idempotency_key,
    status: succeeded ? 'succeeded' : 'failed',
    amountCents: outcome.amountCents,
    feeCents,
    description: `${base}${feeCents ? `, incl. credit card fee ${money(feeCents)}` : ''}`,
    customerId: isUuid(m.customer_id ?? '') ? m.customer_id : null,
    subjectType: m.kind === 'deposit' ? estimateEntity.key : invoiceEntity.key,
    subjectId: m.kind === 'deposit' ? m.estimate_id : m.invoice_id,
    providerRef: outcome.id || null,
    cardBrand: outcome.card ? brandLabel(outcome.card.brand) : null,
    cardLast4: outcome.card?.last4 ?? null,
    failureReason: outcome.failureReason,
  });
  if (!succeeded) return { result: { status: 'failed', message: outcome.failureReason ?? 'The card was declined. Please try another card.' }, confirmJobId: null };
  const thanks = m.kind === 'deposit' ? 'Thank you! Your deposit is paid and your move is confirmed. A receipt is on its way.' : 'Thank you! Your payment was received. A receipt is on its way.';
  if (!created) return { result: { status: 'succeeded', message: thanks }, confirmJobId: null };

  const note = (body: string) => createRecord(s, noteEntity, { jobId: m.job_id, kind: 'note', body, authorName: 'System' });
  if (isUuid(m.customer_id ?? '') && outcome.card && outcome.customerRef && outcome.paymentMethodRef)
    await saveCard(s, m.customer_id, { provider: 'stripe', customerRef: outcome.customerRef, paymentMethodRef: outcome.paymentMethodRef, card: outcome.card });

  if (m.kind === 'deposit') {
    const estimate = await loadEstimate(s, m.estimate_id);
    const job = await loadJob(s, estimate.jobId);
    if (estimate.depositPaymentId || estimate.depositPaidCents > 0) {
      await note(`A second card payment of ${money(payment.amountCents)} arrived for a deposit that was already paid. Refund it from Payments if it was not meant.`);
      return { result: { status: 'succeeded', message: thanks }, confirmJobId: null };
    }
    await applyDeposit(s, estimate, job, payment, now);
    return { result: { status: 'succeeded', message: thanks }, confirmJobId: job.id };
  }

  const invoice = await loadInvoice(s, m.invoice_id);
  const open = invoice.status === 'sent' || invoice.status === 'partially_paid';
  const credit = open ? Math.min(payment.amountCents - payment.feeCents, Math.max(balanceOf(invoice), 0)) : 0;
  if (credit < payment.amountCents - payment.feeCents)
    await note(`A card payment of ${money(payment.amountCents)} arrived on ${invoice.invoiceNumber} for more than its balance. Refund the difference from Payments.`);
  if (credit > 0) await creditInvoice(s, invoice, payment, credit, now);
  return { result: { status: 'succeeded', message: thanks }, confirmJobId: null };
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

async function fundingOf(s: Scope, card: { provider: string; stripePaymentMethodId: string }): Promise<CardFunding> {
  // The stand-in card of a site without a card processor counts as a credit card.
  if (card.provider !== 'stripe' || providerFor(s.ctx.environment).name !== 'stripe') return 'credit';
  return (await savedCard(card.stripePaymentMethodId))?.funding ?? 'unknown';
}

async function balanceChargeFor(s: Scope, invoice: typeof hhmcInvoices.$inferSelect): Promise<{ quote: BalanceCharge; card: NonNullable<Awaited<ReturnType<typeof cardOnFile>>> } | null> {
  const card = await cardOnFile(s, invoice.customerId);
  const baseCents = balanceOf(invoice);
  if (!card || baseCents <= 0) return null;
  if (card.provider !== providerFor(s.ctx.environment).name) return null;
  const funding = await fundingOf(s, card);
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
    console.error('Could not read the saved card from Stripe:', error instanceof Error ? error.message : error);
    return { quote: null, error: 'The saved card could not be checked with Stripe just now. Reload the page to try again.' };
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
  const done = await withScope(ctx, P.paymentsCharge, async (s) => {
    authorize(ctx, CORE.paymentsWrite);
    authorize(ctx, P.invoicesWrite);
    authorize(ctx, P.jobsWrite);
    const p = await invoicePayable(s, invoiceId);
    const invoice = p.invoice!;
    await takeLock(s, `hhmc-estimates:${p.job.id}`);
    const charge = await balanceChargeFor(s, invoice);
    if (!charge) throw new ValidationError('This customer has no card on file. Send the payment link instead.');
    const { quote, card } = charge;
    if (quote.totalCents !== input.expectedTotalCents) throw new ValidationError('The amount has changed. Reload the page and check it again.');
    const idempotencyKey = `${p.keyPrefix}:${input.attemptKey}`;
    // The same attempt sent twice (a double click), or already recorded by the webhook: done.
    const [already] = await s.db.select().from(payments).where(and(s.where(payments, 'include'), eq(payments.idempotencyKey, idempotencyKey))).limit(1);
    if (already?.status === 'succeeded') return { ok: true as const, total: already.amountCents };
    const payment = await takePayment(s, {
      amountCents: quote.totalCents,
      feeCents: quote.feeCents,
      description: `${p.description}${quote.feeCents ? `, incl. credit card fee ${money(quote.feeCents)}` : ''} · saved card charged by ${ctx.actor.name}`,
      idempotencyKey,
      customerId: invoice.customerId,
      method: 'card',
      paymentMethodToken: card.stripePaymentMethodId,
      providerCustomerRef: card.stripeCustomerId,
      offSession: true,
      savedCard: { brand: brandLabel(card.cardBrand), last4: card.cardLast4 },
      metadata: metadataFor(s, p, { baseCents: quote.baseCents, feeCents: quote.feeCents, idempotencyKey, source: 'saved_card' }),
      subjectType: invoiceEntity.key,
      subjectId: invoice.id,
    });
    if (payment.status !== 'succeeded') {
      const reason = payment.failureReason ?? 'The card was declined.';
      await createRecord(s, noteEntity, { jobId: p.job.id, kind: 'note', body: `The saved card (${quote.card}) could not be charged ${money(quote.totalCents)} for ${invoice.invoiceNumber}: ${reason} The invoice stays open; send the customer the payment link.`, authorName: ctx.actor.name });
      const customer = await loadCustomer(s, invoice.customerId);
      return { ok: false as const, reason, alert: { invoiceNumber: invoice.invoiceNumber, jobNumber: p.job.jobNumber, jobId: p.job.id, customer: personName(customer), card: quote.card, total: money(quote.totalCents) } };
    }
    await creditInvoice(s, invoice, payment, quote.baseCents, now);
    return { ok: true as const, total: quote.totalCents };
  });
  if (done.ok) return { ok: true, message: `Charged ${money(done.total)}. The receipt is on its way to the customer.` };
  const a = done.alert;
  await notifyManagers(ctx, {
    subject: `Card declined: ${a.invoiceNumber} (${a.customer})`,
    body: `The saved card ${a.card} was declined when ${ctx.actor.name} tried to charge ${a.total} for invoice ${a.invoiceNumber} (${a.jobNumber}, ${a.customer}).\n\nReason: ${done.reason}\n\nThe invoice is still open. Open it and press "Send payment link" so the customer can pay with another card:\n${siteUrl()}/console/${ctx.business.slug}/${ctx.environment}/app/invoices/${invoiceId}`,
    subjectType: invoiceEntity.key,
    subjectId: invoiceId,
  });
  return { ok: false, message: `The card was not charged. ${done.reason} The invoice is still open: send the payment link so the customer can pay another way.` };
}

/** Tells the managers by email (the company address in Settings, and whoever is acting). Best effort. */
async function notifyManagers(ctx: BusinessContext, message: { subject: string; body: string; subjectType: string; subjectId: string }) {
  try {
    const settings = await loadSettings(ctx);
    const recipients = [...new Set([settings.companyEmail, ctx.actor.email].map((e) => e?.trim().toLowerCase()).filter((e): e is string => Boolean(e) && /^[^@\s]+@[^@\s]+$/.test(e!)))];
    if (recipients.length === 0) return;
    const system: BusinessContext = { ...ctx, permissions: new Set([...ctx.permissions, CORE.notificationsWrite]) };
    await withScope(system, CORE.notificationsWrite, async (s) => {
      for (const recipient of recipients) await sendNotification(s, { recipient, ...message });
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
 * - a deposit refund lowers the deposit received; a Confirmed move whose deposit is no longer
 *   fully paid comes off the calendar (back to "Estimate sent"), exactly like an unpaid one;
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
  if (subject.estimate) {
    const estimate = subject.estimate;
    if (estimate.depositPaymentId === payment.id)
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
      if (job.stage === 'booked' && !depositCovered(await depositsReceived(s, job.id), estimate.depositCents)) {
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
  const how = payment.provider === 'stripe' ? `to ${cardLabel(payment)} through Stripe` : payment.provider === 'manual' ? '(recorded only: return the money the way it was paid)' : '(test card)';
  await createRecord(system, noteEntity, {
    jobId: subject.jobId,
    kind: 'note',
    body: [`${full ? 'Full' : 'Partial'} refund of ${money(amountCents)} ${how}. Reason: ${reason}`, ...notes].join(' '),
    authorName: by,
  });
}

/**
 * Refund a payment in full or in part (managers only), with a reason. A card payment taken
 * through Stripe is refunded through Stripe to the same card; cash, check and Shopify payments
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
    if (refund.status !== 'succeeded') return { ok: false as const, message: `The refund did not go through. ${refund.reason.split('FAILED: ')[1] ?? ''}`.trim() };
    await applyRefund(s, payment, amountCents, reason, ctx.actor.name, now);
    return { ok: true as const, message: `Refunded ${money(amountCents)}${payment.provider === 'stripe' ? ' to the card. It usually reaches the customer in 5 to 10 days.' : '.'}` };
  });
}

// ---------------------------------------------------------------- the Stripe webhook

/**
 * What Stripe tells our webhook (src/app/api/stripe/webhook), already checked and reduced by the
 * core. Every branch is safe to run twice.
 */
export async function handlePaymentEvent(ctx: BusinessContext, event: ProviderEvent, now: Date = new Date()): Promise<string> {
  if ('intent' in event) {
    if (event.intent.metadata.sai_module !== 'hhmc') return 'not an HHMC payment';
    const done = await withScope(ctx, CORE.paymentsWrite, (s) => settleIntent(s, event.intent, now));
    if (done.confirmJobId) await confirmAfterDeposit(ctx, done.confirmJobId, now);
    return `payment ${done.result.status}`;
  }
  if (event.kind === 'refunded') {
    return withScope(ctx, CORE.paymentsWrite, async (s) => {
      const known = await paymentByProviderRef(s, event.paymentIntentId);
      if (!known) return 'refund for a payment we do not have';
      const subject = await jobOfPayment(s, known);
      if (subject) await takeLock(s, `hhmc-estimates:${subject.jobId}`);
      let before = known;
      const added = await recordProviderRefunds(s, known.id, event.refunds);
      for (const refund of added) {
        await applyRefund(s, before, refund.amountCents, refund.reason || 'Refunded in the Stripe dashboard', 'Stripe', now);
        before = { ...before, refundedCents: before.refundedCents + refund.amountCents };
      }
      return added.length ? `recorded ${added.length} refund${added.length === 1 ? '' : 's'}` : 'refunds already recorded';
    });
  }
  // A dispute (chargeback): flag the payment, leave a note on the job, tell the managers once.
  const alert = await withScope(ctx, CORE.paymentsWrite, async (s) => {
    const payment = await paymentByProviderRef(s, event.paymentIntentId);
    if (!payment) return null;
    const first = payment.disputeStatus === null;
    if (payment.disputeStatus === event.status) return null;
    await recordDispute(s, payment.id, event.status);
    const subject = await jobOfPayment(s, payment);
    if (!subject) return null;
    const job = await loadJob(s, subject.jobId);
    await createRecord(s, noteEntity, {
      jobId: job.id,
      kind: 'note',
      body: `The customer's bank ${first ? 'opened a dispute on' : 'updated the dispute on'} the card payment of ${money(payment.amountCents)} (${cardLabel(payment)}): ${event.reason.replace(/_/g, ' ')}, now "${event.status.replace(/_/g, ' ')}". Answer it in the Stripe dashboard.`,
      authorName: 'Stripe',
    });
    return first ? { jobNumber: job.jobNumber, jobId: job.id, amount: money(payment.amountCents), paymentId: payment.id } : null;
  });
  if (alert)
    await notifyManagers(ctx, {
      subject: `Payment dispute on ${alert.jobNumber}`,
      body: `A customer's bank has disputed a card payment of ${alert.amount} on ${alert.jobNumber} (${event.reason.replace(/_/g, ' ')}).\n\nStripe holds the money until it is settled. Answer the dispute in the Stripe dashboard before its deadline.\n\n${siteUrl()}/console/${ctx.business.slug}/${ctx.environment}/app/jobs/${alert.jobId}`,
      subjectType: 'core.payment',
      subjectId: alert.paymentId,
    });
  return `dispute ${event.status}`;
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
