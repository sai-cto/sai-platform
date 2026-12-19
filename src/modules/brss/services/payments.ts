/**
 * Card payments through the card processor (Stripe's TEST mode for now; payments/index.ts decides
 * where it may run). docs/brss/payments.md explains it for managers.
 *
 * Every card charge takes three steps, so the processor is never called inside a database
 * transaction and nothing is ever charged without a record of it (known issue KI-3: Salesforce
 * marked lines paid first and charged after):
 *
 *   1. begin:  check everything and write the attempt down ("created"): the lines it pays and
 *              the amount are fixed, and the order takes no other payment until it ends
 *   2. ask:    the processor charges a saved card (with a key that makes a second try harmless),
 *              or the customer types a new card on the processor's own page ("waiting")
 *   3. settle: only when the processor says the money was taken are the lines marked paid and
 *              the payment written, in one transaction; a refusal changes nothing else
 *
 * A crash between the steps leaves an open attempt. The scheduled catch-up looks it up at the
 * processor and settles it; news from the processor (webhooks) goes through the same settle().
 * Card numbers never reach this server (KI-4): new cards are typed on the processor's page.
 */
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import { NotFoundError, ValidationError } from '@/core/errors';
import { siteUrl } from '@/core/demo/pilot';
import { fieldBasePath } from '@/core/modules/field-path';
import { nextRecordNumber } from '@/core/records/numbering';
import { archiveRecord, createRecord, restoreRecord, updateRecord } from '@/core/records/records';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { appointmentEntity, cardAttemptEntity, cardCustomerEntity, cardEventEntity, issueEntity, orderEntity, paymentEntity, savedCardEntity } from '../entities';
import { cardSetup, processorFor } from '../payments';
import type { CardEvent, CardOnFile, CardProcessor, ChargeOutcome } from '../payments/types';
import { P } from '../permissions';
import { computeAmounts, overdueMonthlyFeeCents, storageEndDue, type Amounts } from '../rules';
import { brssAppointments, brssCardAttempts, brssCardCustomers, brssCardEvents, brssIssues, brssOrderItems, brssOrders, brssPayments, brssSavedCards, type CardAttemptPurpose, type CardAttemptStatus, type CardProvider } from '../schema';
import { afterCompleted, findAppointment } from './appointments';
import { loadCatalog } from './catalog';
import { blankToNull, isUuid, today } from './common';
import { activeLines, addLine, amountsDue, applyPayment, assertNoOpenCardAttempt, assertOrderOpen, findOrder, recalcOrder, type Order, type OrderLine, type Payment } from './orders';
import { loadSettings } from './settings';

export type CardAttempt = typeof brssCardAttempts.$inferSelect;
export type SavedCard = typeof brssSavedCards.$inferSelect;

/** Stripe's smallest card charge. */
export const MIN_CARD_CENTS = 50;
/** An attempt nobody heard back about after this long is looked up at the processor. */
const CATCH_UP_MINUTES = 10;
const MINUTE = 60_000;

/** Who may take this payment, and for which order (and visit). Checked inside the transaction. */
export type PayAccess = {
  permission: string;
  open: (s: Scope) => Promise<{ order: Order; appointmentId: string | null }>;
};

/** The office (managers): any open order. */
export function officeAccess(orderId: string): PayAccess {
  return { permission: P.paymentsWrite, open: async (s) => ({ order: await findOrder(s, orderId), appointmentId: null }) };
}

export type PayResult =
  | { status: 'paid'; totalCents: number; payment: Payment; repeated: boolean }
  | { status: 'failed'; reason: string }
  /** The processor's page: the action sends the browser there. */
  | { status: 'redirect'; url: string }
  /** No answer from the processor: nothing is marked paid until the catch-up has found out. */
  | { status: 'unknown' };

function processorOrThrow(ctx: BusinessContext): CardProcessor {
  const setup = cardSetup(ctx.environment);
  if (!setup.ok) throw new ValidationError(setup.reason);
  return setup.processor;
}

function description(order: Order | null, purpose: CardAttemptPurpose): string {
  const what = purpose === 'fee' ? 'fee' : purpose === 'overdue_storage' ? 'overdue storage' : 'payment';
  return order ? `Big Red Shipping & Storage ${what}, order ${order.orderNumber}` : 'Big Red Shipping & Storage card on file';
}

// ---- reading ---------------------------------------------------------------------------------

/** The customer's saved cards for this processor, newest first. */
export function savedCardsOf(s: Scope, customerId: string, provider: CardProvider): Promise<SavedCard[]> {
  return s.db
    .select()
    .from(brssSavedCards)
    .where(and(s.where(brssSavedCards), eq(brssSavedCards.customerId, customerId), eq(brssSavedCards.provider, provider)))
    .orderBy(desc(brssSavedCards.createdAt));
}

export async function openAttemptOf(s: Scope, orderId: string): Promise<CardAttempt | null> {
  const [row] = await s.db
    .select()
    .from(brssCardAttempts)
    .where(and(s.where(brssCardAttempts, 'include'), eq(brssCardAttempts.orderId, orderId), inArray(brssCardAttempts.status, ['created', 'waiting'])))
    .orderBy(desc(brssCardAttempts.createdAt))
    .limit(1);
  return row ?? null;
}

export type CardOptions = { available: true; provider: CardProvider; /** Real money. */ live: boolean; cards: SavedCard[]; open: CardAttempt | null; recent: CardAttempt[] } | { available: false; reason: string; open: CardAttempt | null; recent: CardAttempt[] };

/** What the order and visit pages offer: saved cards, an open attempt, and the last few tries. */
export async function cardOptionsInScope(s: Scope, order: Order): Promise<CardOptions> {
  const setup = cardSetup(s.ctx.environment);
  const open = await openAttemptOf(s, order.id);
  const recent = await s.db
    .select()
    .from(brssCardAttempts)
    .where(and(s.where(brssCardAttempts, 'include'), eq(brssCardAttempts.orderId, order.id), inArray(brssCardAttempts.status, ['failed', 'cancelled'])))
    .orderBy(desc(brssCardAttempts.createdAt))
    .limit(3);
  if (!setup.ok) return { available: false, reason: setup.reason, open, recent };
  const cards = order.customerId ? await savedCardsOf(s, order.customerId, setup.processor.name) : [];
  return { available: true, provider: setup.processor.name, live: s.ctx.environment === 'live', cards, open, recent };
}

export function cardOptions(ctx: BusinessContext, orderId: string): Promise<CardOptions> {
  return withScope(ctx, P.paymentsRead, async (s) => cardOptionsInScope(s, await findOrder(s, orderId)));
}

/** A customer's saved cards, for the customer page. */
export function customerCards(ctx: BusinessContext, customerId: string): Promise<{ available: boolean; reason: string | null; cards: SavedCard[] }> {
  return withScope(ctx, P.paymentsRead, async (s) => {
    const setup = cardSetup(s.ctx.environment);
    if (!setup.ok) return { available: false, reason: setup.reason, cards: [] };
    return { available: true, reason: null, cards: await savedCardsOf(s, customerId, setup.processor.name) };
  });
}

// ---- step 1: begin ---------------------------------------------------------------------------

export type CardPayInput = {
  /** The form's one-time key: a double tap or a retry starts one charge. */
  key: string;
  savedCardId?: string | null;
  saveCard?: boolean;
  discount?: string;
  tip?: string;
};

async function attemptByKey(s: Scope, key: string): Promise<CardAttempt | null> {
  const [row] = await s.db.select().from(brssCardAttempts).where(and(s.where(brssCardAttempts, 'include'), eq(brssCardAttempts.idempotencyKey, key))).limit(1);
  return row ?? null;
}

async function attemptById(s: Scope, id: string): Promise<CardAttempt> {
  if (!isUuid(id)) throw new NotFoundError();
  const [row] = await s.db.select().from(brssCardAttempts).where(and(s.where(brssCardAttempts, 'include'), eq(brssCardAttempts.id, id))).limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

async function ownCard(s: Scope, customerId: string, cardId: string, provider: CardProvider): Promise<SavedCard> {
  if (!isUuid(cardId)) throw new ValidationError('Choose the card again.');
  const [card] = await s.db
    .select()
    .from(brssSavedCards)
    .where(and(s.where(brssSavedCards), eq(brssSavedCards.id, cardId), eq(brssSavedCards.customerId, customerId), eq(brssSavedCards.provider, provider)))
    .limit(1);
  // Only the customer's own saved card can be charged (Salesforce charged a saved card that only
  // matched the typed last four digits: managers' retest, Nov 2026).
  if (!card) throw new ValidationError('That card is not saved for this customer. Choose one of theirs, or use a new card.');
  return card;
}

type Planned = { lines: OrderLine[]; amounts: Amounts };

/** Writes the attempt down. The lines and the amount are fixed here. */
async function begin(s: Scope, order: Order, input: { key: string; purpose: CardAttemptPurpose; provider: CardProvider; appointmentId: string | null; savedCardId: string | null; saveCard: boolean; planned: Planned }): Promise<CardAttempt> {
  await assertNoOpenCardAttempt(s, order.id);
  if (!order.customerId) throw new ValidationError('This order has no customer, so no card can be charged. Add the customer first.');
  const { lines, amounts } = input.planned;
  if (amounts.totalCents < MIN_CARD_CENTS) throw new ValidationError(amounts.totalCents === 0 ? 'Nothing is due after the discount: record it as a $0 payment instead.' : 'Card payments must be at least $0.50. Record a small amount as cash instead.');
  if (input.savedCardId) await ownCard(s, order.customerId, input.savedCardId, input.provider);
  return createRecord(s, cardAttemptEntity, {
    purpose: input.purpose,
    status: 'created',
    provider: input.provider,
    orderId: order.id,
    customerId: order.customerId,
    appointmentId: input.appointmentId,
    lineIds: lines.map((line) => line.id),
    amountCents: amounts.totalCents,
    subtotalCents: amounts.subtotalCents,
    discountCents: amounts.discountCents,
    taxCents: amounts.taxCents,
    tipCents: amounts.tipCents,
    savedCardId: input.savedCardId,
    saveCard: input.saveCard,
    idempotencyKey: input.key,
  });
}

/** The processor's customer for ours, made the first time a card is used (once: the key). */
async function ensureCardCustomer(ctx: BusinessContext, permission: string, processor: CardProcessor, customerId: string): Promise<string> {
  const found = await withScope(ctx, permission, async (s) => {
    const [person] = await s.db.select({ firstName: customers.firstName, lastName: customers.lastName, email: customers.email }).from(customers).where(and(s.where(customers, 'include'), eq(customers.id, customerId))).limit(1);
    if (!person) throw new NotFoundError();
    const [known] = await s.db.select().from(brssCardCustomers).where(and(s.where(brssCardCustomers), eq(brssCardCustomers.customerId, customerId), eq(brssCardCustomers.provider, processor.name))).limit(1);
    return { person, known: known ?? null };
  });
  if (found.known) return found.known.customerRef;
  const { person } = found;
  const ref = await processor.createCustomer({ customerId, name: `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim() || 'BRSS customer', email: person.email });
  await withScope(ctx, permission, async (s) => {
    await takeLock(s, `brss-card-customer:${customerId}`);
    const [again] = await s.db.select({ id: brssCardCustomers.id }).from(brssCardCustomers).where(and(s.where(brssCardCustomers, 'include'), eq(brssCardCustomers.customerId, customerId), eq(brssCardCustomers.provider, processor.name))).limit(1);
    if (!again) await createRecord(s, cardCustomerEntity, { customerId, provider: processor.name, customerRef: ref });
  });
  return ref;
}

/** Where the processor's page sends the browser back to: the crew app for crew, the console for the office. */
export function returnUrl(ctx: BusinessContext, attemptId: string, cancelled = false): string {
  const app = can(ctx, P.ordersRead) ? `/console/${ctx.business.slug}/${ctx.environment}/app` : fieldBasePath(ctx.business.slug, ctx.environment);
  const base = `${siteUrl()}${app}/card-return/${attemptId}`;
  return cancelled ? `${base}?cancelled=1` : `${base}?session_id={CHECKOUT_SESSION_ID}`;
}

// ---- taking a payment ------------------------------------------------------------------------

/**
 * Takes a card payment for what is due: a saved card is charged at once; a new card is typed on
 * the processor's page (the result asks the action to send the browser there).
 */
export async function payByCard(ctx: BusinessContext, access: PayAccess, input: CardPayInput): Promise<PayResult> {
  const processor = processorOrThrow(ctx);
  const key = blankToNull(input.key, 100);
  if (!key) throw new ValidationError('Please reload the page and try again.');
  const begun = await withScope(ctx, access.permission, async (s) => {
    const earlier = await attemptByKey(s, `card:${key}`);
    if (earlier) return earlier;
    const { order, appointmentId } = await access.open(s);
    await takeLock(s, `brss-order:${order.id}`);
    assertOrderOpen(await findOrder(s, order.id));
    const { unpaid, amounts } = await amountsDue(s, order, input);
    return begin(s, order, { key: `card:${key}`, purpose: 'payment', provider: processor.name, appointmentId, savedCardId: input.savedCardId || null, saveCard: !input.savedCardId && input.saveCard !== false, planned: { lines: unpaid, amounts } });
  });
  return carryOn(ctx, access.permission, begun);
}

/** Step 2 for an attempt, wherever it stands (a repeat of the form lands here too). */
async function carryOn(ctx: BusinessContext, permission: string, attempt: CardAttempt): Promise<PayResult> {
  if (attempt.status === 'succeeded') return paidResult(ctx, permission, attempt, true);
  if (attempt.status === 'failed' || attempt.status === 'cancelled') return { status: 'failed', reason: attempt.failureReason ?? 'The card was not charged.' };
  if (attempt.status === 'waiting') {
    const state = await processorFor(attempt.provider, ctx.environment).readCheckout(attempt.checkoutRef ?? '');
    if (state.state === 'open' && state.url) return { status: 'redirect', url: state.url };
    return settleFromProcessor(ctx, permission, attempt.id);
  }
  return attempt.savedCardId ? chargeSaved(ctx, permission, attempt) : openCheckout(ctx, permission, attempt);
}

async function paidResult(ctx: BusinessContext, permission: string, attempt: CardAttempt, repeated: boolean): Promise<PayResult> {
  const payment = await withScope(ctx, permission, async (s) => {
    const [row] = attempt.paymentId ? await s.db.select().from(brssPayments).where(and(s.where(brssPayments, 'include'), eq(brssPayments.id, attempt.paymentId))).limit(1) : [];
    return row ?? null;
  });
  if (!payment) return { status: 'unknown' };
  return { status: 'paid', totalCents: payment.amountCents, payment, repeated };
}

async function chargeSaved(ctx: BusinessContext, permission: string, attempt: CardAttempt): Promise<PayResult> {
  const processor = processorFor(attempt.provider, ctx.environment);
  const card = await withScope(ctx, permission, async (s) => {
    const found = await ownCard(s, attempt.customerId, attempt.savedCardId ?? '', attempt.provider);
    const order = attempt.orderId ? await findOrder(s, attempt.orderId) : null;
    await updateRecord(s, cardAttemptEntity, attempt.id, { submittedAt: new Date() });
    return { card: found, order };
  });
  const customerRef = await ensureCardCustomer(ctx, permission, processor, attempt.customerId);
  let outcome: ChargeOutcome;
  try {
    outcome = await processor.chargeSaved({ attemptId: attempt.id, key: `brss-charge:${attempt.id}`, customerRef, methodRef: card.card.methodRef, amountCents: attempt.amountCents, description: description(card.order, attempt.purpose) });
  } catch {
    // No answer: we do not know whether it was charged. It stays "created" (the order takes no
    // other payment) until the catch-up has asked the processor.
    return { status: 'unknown' };
  }
  return settle(ctx, permission, attempt.id, outcome, { brand: card.card.brand, last4: card.card.last4, methodRef: card.card.methodRef, expMonth: card.card.expMonth, expYear: card.card.expYear });
}

async function openCheckout(ctx: BusinessContext, permission: string, attempt: CardAttempt): Promise<PayResult> {
  const processor = processorFor(attempt.provider, ctx.environment);
  const order = await withScope(ctx, permission, async (s) => (attempt.orderId ? findOrder(s, attempt.orderId) : null));
  const customerRef = await ensureCardCustomer(ctx, permission, processor, attempt.customerId);
  const page = await processor.startCheckout({ attemptId: attempt.id, customerRef, amountCents: attempt.amountCents, description: description(order, attempt.purpose), saveCard: attempt.saveCard, successUrl: returnUrl(ctx, attempt.id), cancelUrl: returnUrl(ctx, attempt.id, true) });
  await withScope(ctx, permission, (s) => updateRecord(s, cardAttemptEntity, attempt.id, { status: 'waiting', checkoutRef: page.ref, submittedAt: new Date() }));
  return { status: 'redirect', url: page.url };
}

// ---- step 3: settle --------------------------------------------------------------------------

/**
 * What the processor answered, now or later. Only these moves exist; anything else (the same
 * answer twice, an old event after a newer one) changes nothing:
 *   created, waiting → succeeded, failed, cancelled · failed, cancelled → succeeded (confirmed money
 *   is always recorded, even when it arrives after we gave up on it)
 */
export async function settle(ctx: BusinessContext, permission: string, attemptId: string, outcome: ChargeOutcome | { status: 'cancelled'; reason: string }, card: CardOnFile & { brand: string } | null = null): Promise<PayResult> {
  return withScope(ctx, permission, (s) => settleInScope(s, attemptId, outcome, card));
}

export async function settleInScope(s: Scope, attemptId: string, outcome: ChargeOutcome | { status: 'cancelled'; reason: string }, knownCard: CardOnFile | null = null): Promise<PayResult> {
  await takeLock(s, `brss-card-attempt:${attemptId}`);
  const attempt = await attemptById(s, attemptId); // read again: it may have changed while we waited
  if (attempt.status === 'succeeded') {
    const [payment] = attempt.paymentId ? await s.db.select().from(brssPayments).where(and(s.where(brssPayments, 'include'), eq(brssPayments.id, attempt.paymentId))).limit(1) : [];
    return payment ? { status: 'paid', totalCents: payment.amountCents, payment, repeated: true } : { status: 'unknown' };
  }
  if (outcome.status === 'processing') return { status: 'unknown' };
  if (outcome.status === 'failed' || outcome.status === 'cancelled') {
    if (attempt.status === 'created' || attempt.status === 'waiting')
      await updateRecord(s, cardAttemptEntity, attempt.id, { status: outcome.status, failureReason: outcome.reason, providerRef: outcome.status === 'failed' ? (outcome.ref ?? attempt.providerRef) : attempt.providerRef, settledAt: new Date() });
    return { status: 'failed', reason: outcome.reason };
  }
  // The money is in. Never record an amount other than what the processor collected.
  if (outcome.amountCents !== attempt.amountCents) throw new Error(`Card attempt ${attempt.id}: the processor collected ${outcome.amountCents}, expected ${attempt.amountCents}.`);
  const card = outcome.card ?? knownCard;
  if (attempt.purpose === 'save_card') {
    await updateRecord(s, cardAttemptEntity, attempt.id, { status: 'succeeded', settledAt: new Date() });
    return { status: 'unknown' };
  }
  if (!attempt.orderId) throw new Error(`Card attempt ${attempt.id} has no order.`);
  await takeLock(s, `brss-order:${attempt.orderId}`);
  const order = await findOrder(s, attempt.orderId);
  const lines = await linesOf(s, attempt);
  const amounts: Amounts = { subtotalCents: attempt.subtotalCents, discountCents: attempt.discountCents, taxCents: attempt.taxCents, tipCents: attempt.tipCents, totalCents: attempt.amountCents };
  const payment = await applyPayment(s, order, lines, amounts, {
    method: 'card',
    reference: null,
    cardLast4: card?.last4 ?? null,
    cardBrand: card?.brand ?? null,
    stripeChargeRef: outcome.ref,
    stripeCardRef: card?.methodRef ?? null,
    provider: attempt.provider,
    idempotencyKey: attempt.idempotencyKey,
    appointmentId: attempt.appointmentId,
  });
  await updateRecord(s, cardAttemptEntity, attempt.id, { status: 'succeeded', providerRef: outcome.ref, paymentId: payment.id, failureReason: null, settledAt: new Date() });
  if (attempt.saveCard && card && !attempt.savedCardId) await keepCard(s, attempt.customerId, attempt.provider, card);
  // Paid at a visit (purpose "payment" with a visit): the visit is complete, as when crew record
  // a payment. A fee or overdue charge on a visit leaves the visit as it is.
  if (attempt.purpose === 'payment' && attempt.appointmentId) await finishPaidVisit(s, attempt.appointmentId);
  return { status: 'paid', totalCents: payment.amountCents, payment, repeated: false };
}

/** The attempt's lines that are still on the order and unpaid. */
async function linesOf(s: Scope, attempt: CardAttempt): Promise<OrderLine[]> {
  if (attempt.lineIds.length === 0 || !attempt.orderId) return [];
  const rows = await s.db
    .select()
    .from(brssOrderItems)
    .where(and(s.where(brssOrderItems, 'include'), eq(brssOrderItems.orderId, attempt.orderId), inArray(brssOrderItems.id, attempt.lineIds)));
  return rows.filter((line) => line.status !== 'paid');
}

async function finishPaidVisit(s: Scope, appointmentId: string): Promise<void> {
  const appointment = await findAppointment(s, appointmentId);
  if (appointment.status === 'completed' || appointment.status === 'cancelled' || appointment.status === 'no_show') return;
  const after = await updateRecord(s, appointmentEntity, appointment.id, { status: 'completed', completedAt: appointment.completedAt ?? new Date(), lockedAt: appointment.lockedAt ?? new Date() });
  await afterCompleted(s, after);
}

async function keepCard(s: Scope, customerId: string, provider: CardProvider, card: CardOnFile): Promise<void> {
  const [existing] = await s.db.select().from(brssSavedCards).where(and(s.where(brssSavedCards, 'include'), eq(brssSavedCards.provider, provider), eq(brssSavedCards.methodRef, card.methodRef))).limit(1);
  if (existing) {
    if (existing.archivedAt) await restoreRecord(s, savedCardEntity, existing.id);
    return;
  }
  await createRecord(s, savedCardEntity, { customerId, provider, methodRef: card.methodRef, brand: card.brand, last4: card.last4, expMonth: card.expMonth, expYear: card.expYear });
}

/** Asks the processor how an open attempt stands and records the answer. */
export async function settleFromProcessor(ctx: BusinessContext, permission: string, attemptId: string, options: { giveUp?: boolean } = {}): Promise<PayResult> {
  const attempt = await withScope(ctx, permission, (s) => attemptById(s, attemptId));
  if (attempt.status === 'succeeded') return paidResult(ctx, permission, attempt, true);
  const processor = processorFor(attempt.provider, ctx.environment);
  if (attempt.checkoutRef) {
    const state = await processor.readCheckout(attempt.checkoutRef);
    if (state.state === 'complete') return settle(ctx, permission, attempt.id, state.outcome);
    if (state.state === 'saved') return saveFromSetup(ctx, permission, attempt, state.card);
    if (state.state === 'expired') return settle(ctx, permission, attempt.id, { status: 'cancelled', reason: 'The card page was closed without paying.' });
    if (options.giveUp && (await processor.expireCheckout(attempt.checkoutRef))) return settle(ctx, permission, attempt.id, { status: 'cancelled', reason: 'The card page was left open too long, so it was closed. Nothing was charged.' });
    return state.url ? { status: 'redirect', url: state.url } : { status: 'unknown' };
  }
  if (attempt.status !== 'created') return { status: 'failed', reason: attempt.failureReason ?? 'The card was not charged.' };
  const customerRef = await ensureCardCustomer(ctx, permission, processor, attempt.customerId);
  const found = await processor.find({ attemptId: attempt.id, customerRef, since: attempt.submittedAt ?? attempt.createdAt });
  if (found) return settle(ctx, permission, attempt.id, found);
  // It never reached the processor. A saved-card charge may be sent again with the same key;
  // the catch-up gives up instead, so a card is never charged long after the visit.
  if (options.giveUp) return settle(ctx, permission, attempt.id, { status: 'failed', ref: null, reason: 'Stripe never received this charge, so nothing was charged. Take the payment again.' });
  return attempt.savedCardId ? chargeSaved(ctx, permission, attempt) : { status: 'unknown' };
}

// ---- the processor's page: back in the console ------------------------------------------------

export type ReturnView = { attempt: CardAttempt; result: PayResult; orderNumber: string | null };

/**
 * The browser came back from the processor's page. The answer is read from the processor itself,
 * never from the address bar. Crew may only see an attempt for a visit they can open.
 */
export async function finishCardReturn(ctx: BusinessContext, attemptId: string, input: { cancelled: boolean; canOpenVisit: (s: Scope, appointmentId: string) => Promise<void> }): Promise<ReturnView> {
  const manager = can(ctx, P.paymentsWrite);
  const permission = manager ? P.paymentsWrite : P.crewUse;
  const attempt = await withScope(ctx, permission, async (s) => {
    const found = await attemptById(s, attemptId);
    if (!manager) {
      if (!found.appointmentId) throw new NotFoundError();
      await input.canOpenVisit(s, found.appointmentId);
    }
    return found;
  });
  let result: PayResult;
  if (attempt.status === 'waiting' && input.cancelled && attempt.checkoutRef) {
    const closed = await processorFor(attempt.provider, ctx.environment).expireCheckout(attempt.checkoutRef);
    result = closed ? await settle(ctx, permission, attempt.id, { status: 'cancelled', reason: 'Cancelled on the card page. Nothing was charged.' }) : await settleFromProcessor(ctx, permission, attempt.id);
  } else if (attempt.status === 'waiting' || attempt.status === 'created') {
    result = await settleFromProcessor(ctx, permission, attempt.id);
  } else {
    result = attempt.status === 'succeeded' ? await paidResult(ctx, permission, attempt, true) : { status: 'failed', reason: attempt.failureReason ?? 'The card was not charged.' };
  }
  const after = await withScope(ctx, permission, async (s) => {
    const fresh = await attemptById(s, attemptId);
    const [order] = fresh.orderId ? await s.db.select({ orderNumber: brssOrders.orderNumber }).from(brssOrders).where(and(s.where(brssOrders, 'include'), eq(brssOrders.id, fresh.orderId))).limit(1) : [];
    return { fresh, orderNumber: order?.orderNumber ?? null };
  });
  return { attempt: after.fresh, result, orderNumber: after.orderNumber };
}

/** Closes an open card page from the order (the customer walked away). */
export async function cancelCardAttempt(ctx: BusinessContext, orderId: string): Promise<PayResult> {
  const attempt = await withScope(ctx, P.paymentsWrite, async (s) => openAttemptOf(s, (await findOrder(s, orderId)).id));
  if (!attempt) throw new ValidationError('There is no card payment open on this order.');
  return settleFromProcessor(ctx, P.paymentsWrite, attempt.id, { giveUp: true });
}

// ---- saved cards -------------------------------------------------------------------------------

/** Saving a card without charging it: the customer types it on the processor's page. */
export async function startSavingCard(ctx: BusinessContext, customerId: string, rawKey: string): Promise<PayResult> {
  const processor = processorOrThrow(ctx);
  const key = blankToNull(rawKey, 100);
  if (!key) throw new ValidationError('Please reload the page and try again.');
  const attempt = await withScope(ctx, P.paymentsWrite, async (s) => {
    const earlier = await attemptByKey(s, `save:${key}`);
    if (earlier) return earlier;
    if (!isUuid(customerId)) throw new NotFoundError();
    const [customer] = await s.db.select({ id: customers.id }).from(customers).where(and(s.where(customers), eq(customers.id, customerId))).limit(1);
    if (!customer) throw new NotFoundError();
    return createRecord(s, cardAttemptEntity, { purpose: 'save_card', status: 'created', provider: processor.name, customerId, idempotencyKey: `save:${key}` });
  });
  if (attempt.status !== 'created') return attempt.checkoutRef ? settleFromProcessor(ctx, P.paymentsWrite, attempt.id) : { status: 'unknown' };
  const customerRef = await ensureCardCustomer(ctx, P.paymentsWrite, processor, customerId);
  const page = await processor.startCardSetup({ attemptId: attempt.id, customerRef, successUrl: returnUrl(ctx, attempt.id), cancelUrl: returnUrl(ctx, attempt.id, true) });
  await withScope(ctx, P.paymentsWrite, (s) => updateRecord(s, cardAttemptEntity, attempt.id, { status: 'waiting', checkoutRef: page.ref, submittedAt: new Date() }));
  return { status: 'redirect', url: page.url };
}

async function saveFromSetup(ctx: BusinessContext, permission: string, attempt: CardAttempt, card: CardOnFile | null): Promise<PayResult> {
  return withScope(ctx, permission, async (s) => {
    await takeLock(s, `brss-card-attempt:${attempt.id}`);
    const fresh = await attemptById(s, attempt.id);
    if (fresh.status === 'succeeded') return { status: 'unknown' } as PayResult;
    if (!card) {
      await updateRecord(s, cardAttemptEntity, fresh.id, { status: 'failed', failureReason: 'No card was saved.', settledAt: new Date() });
      return { status: 'failed', reason: 'No card was saved.' } as PayResult;
    }
    await keepCard(s, fresh.customerId, fresh.provider, card);
    await updateRecord(s, cardAttemptEntity, fresh.id, { status: 'succeeded', settledAt: new Date() });
    return { status: 'unknown' } as PayResult;
  });
}

/** Removes a saved card here and at the processor, so it can never be charged again. */
export async function removeSavedCard(ctx: BusinessContext, cardId: string): Promise<void> {
  const card = await withScope(ctx, P.paymentsWrite, async (s) => {
    if (!isUuid(cardId)) throw new NotFoundError();
    const [row] = await s.db.select().from(brssSavedCards).where(and(s.where(brssSavedCards), eq(brssSavedCards.id, cardId))).limit(1);
    if (!row) throw new NotFoundError();
    return row;
  });
  const setup = cardSetup(ctx.environment);
  if (setup.ok && setup.processor.name === card.provider) await setup.processor.forget(card.methodRef);
  await withScope(ctx, P.paymentsWrite, (s) => archiveRecord(s, savedCardEntity, card.id));
}

// ---- refunds -----------------------------------------------------------------------------------

/**
 * A refund. A card payment taken through the processor here is refunded at the processor (same
 * key, same refund: a retry never refunds twice), and recorded once the processor agrees. A
 * payment recorded by hand, or imported from Salesforce (charged on the live Stripe account), is
 * only recorded: the money goes back outside this app.
 */
export async function refundPayment(ctx: BusinessContext, orderId: string, paymentId: string, raw: { amount?: string; notes?: string }): Promise<{ throughProcessor: boolean; cents: number }> {
  return withScope(ctx, P.paymentsWrite, async (s) => {
    if (!isUuid(paymentId)) throw new NotFoundError();
    await takeLock(s, `brss-payment:${paymentId}`);
    const [payment] = await s.db.select().from(brssPayments).where(and(s.where(brssPayments), eq(brssPayments.id, paymentId), eq(brssPayments.orderId, orderId))).limit(1);
    if (!payment) throw new NotFoundError();
    const amount = Math.round(Number((raw.amount ?? '').replace(/[$,\s]/g, '')) * 100);
    if (!Number.isFinite(amount) || amount <= 0) throw new ValidationError('Enter how much to refund.');
    if (payment.refundedCents + amount > payment.amountCents) throw new ValidationError(`That is more than is left to refund on this payment (${((payment.amountCents - payment.refundedCents) / 100).toFixed(2)}).`);
    const notes = blankToNull(raw.notes, 500);
    let throughProcessor = false;
    if (payment.provider) {
      const setup = cardSetup(s.ctx.environment);
      if (!setup.ok || setup.processor.name !== payment.provider) throw new ValidationError(setup.ok ? 'This payment was taken through another card processor. Refund it there.' : setup.reason);
      if (!payment.stripeChargeRef) throw new ValidationError('This payment has no charge reference at the card processor. Refund it there by hand.');
      const answer = await setup.processor.refund({ ref: payment.stripeChargeRef, cents: amount, key: `brss-refund:${payment.id}:${payment.refundedCents}:${amount}` });
      if (!answer.ok) throw new ValidationError(`Stripe did not refund it: ${answer.reason}`);
      throughProcessor = true;
    }
    const note = [throughProcessor ? `Refunded $${(amount / 100).toFixed(2)} through Stripe${s.ctx.environment === 'live' ? '' : ' (test mode)'}` : `Refund of $${(amount / 100).toFixed(2)} recorded`, notes].filter(Boolean).join(': ');
    await updateRecord(s, paymentEntity, paymentId, { refundedCents: payment.refundedCents + amount, refundNotes: [payment.refundNotes, note].filter(Boolean).join('\n') });
    await recalcOrder(s, orderId);
    return { throughProcessor, cents: amount };
  });
}

// ---- fees and overdue storage: charged to the saved card -----------------------------------------

/**
 * Charges these unpaid lines (a late-change or no-show fee, an overdue storage month) to the
 * customer's newest saved card, as Salesforce did (BRSS_LateChangeService.chargeFee). Without a
 * card, or when the card is refused, the lines stay on the order unpaid.
 */
export async function chargeLinesToSavedCard(ctx: BusinessContext, permission: string, orderId: string, lineIds: string[], purpose: 'fee' | 'overdue_storage'): Promise<{ charged: boolean; totalCents: number; reason: string | null }> {
  const result = await chargeLines(ctx, permission, { orderId, lineIds, purpose, key: `${purpose}:${[...lineIds].sort().join(',')}`, savedCardId: null });
  if (result.status === 'paid') return { charged: true, totalCents: result.totalCents, reason: null };
  return { charged: false, totalCents: result.totalCents, reason: result.status === 'failed' ? result.reason : 'no answer from Stripe yet' };
}

export type LineCharge = { orderId: string; lineIds: string[]; purpose: CardAttemptPurpose; key: string; savedCardId: string | null };
export type LineChargeResult = { status: 'paid'; totalCents: number } | { status: 'failed'; totalCents: number; reason: string } | { status: 'unknown'; totalCents: number };

/**
 * Charges exactly these unpaid lines, plus tax, to one saved card: the one named, or the customer's
 * newest. The same key never charges twice. "unknown": no answer yet, the catch-up will find out.
 */
export async function chargeLines(ctx: BusinessContext, permission: string, input: LineCharge): Promise<LineChargeResult> {
  const setup = cardSetup(ctx.environment);
  if (!setup.ok) return { status: 'failed', totalCents: 0, reason: setup.reason };
  const begun = await withScope(ctx, permission, async (s) => {
    const earlier = await attemptByKey(s, input.key);
    if (earlier) return { attempt: earlier, total: earlier.amountCents };
    await takeLock(s, `brss-order:${input.orderId}`);
    const order = await findOrder(s, input.orderId);
    if (!order.customerId) return { attempt: null, total: 0, reason: 'the order has no customer' };
    const cards = await savedCardsOf(s, order.customerId, setup.processor.name);
    const card = input.savedCardId ? cards.find((c) => c.id === input.savedCardId) : cards[0];
    const lines = (await activeLines(s, order.id)).filter((line) => input.lineIds.includes(line.id) && line.status !== 'paid');
    const settings = await loadSettings(s);
    const amounts = computeAmounts({ subtotalCents: lines.reduce((sum, line) => sum + line.totalCents, 0), taxPercent: settings.taxPercent });
    if (lines.length === 0) return { attempt: null, total: 0, reason: 'nothing to charge' };
    if (amounts.totalCents < MIN_CARD_CENTS) return { attempt: null, total: amounts.totalCents, reason: 'card payments must be at least $0.50' };
    if (!card) return { attempt: null, total: amounts.totalCents, reason: 'no saved card' };
    if (await openAttemptOf(s, order.id)) return { attempt: null, total: amounts.totalCents, reason: 'another card payment is open on the order' };
    const appointmentId = input.purpose === 'payment' ? null : (lines[0]?.appointmentId ?? null);
    const attempt = await begin(s, order, { key: input.key, purpose: input.purpose, provider: setup.processor.name, appointmentId, savedCardId: card.id, saveCard: false, planned: { lines, amounts } });
    return { attempt, total: amounts.totalCents };
  });
  if (!begun.attempt) return { status: 'failed', totalCents: begun.total, reason: ('reason' in begun ? begun.reason : null) ?? 'not charged' };
  const result = await carryOn(ctx, permission, begun.attempt);
  if (result.status === 'paid') return { status: 'paid', totalCents: result.totalCents };
  if (result.status === 'failed') return { status: 'failed', totalCents: begun.total, reason: result.reason };
  return { status: 'unknown', totalCents: begun.total };
}

/** How a charge made with this key stands, without asking for it again. Null: it never started. */
export async function chargeStatus(s: Scope, key: string): Promise<CardAttemptStatus | null> {
  return (await attemptByKey(s, key))?.status ?? null;
}

// ---- a card typed on the website --------------------------------------------------------------

/** What the website's card fields need to hand a card to the processor (nothing is charged). */
export async function startTypedCard(ctx: BusinessContext, permission: string, customerId: string): Promise<{ provider: CardProvider; clientSecret: string; ref: string }> {
  const processor = processorOrThrow(ctx);
  const customerRef = await ensureCardCustomer(ctx, permission, processor, customerId);
  return { provider: processor.name, ...(await processor.startTypedCard({ customerRef })) };
}

/**
 * Keeps the card the customer just typed, once the processor says it is good and theirs. When it is
 * a card they had already saved, the older copy is dropped, so the list does not fill with copies;
 * the typed one is always the one that is charged (managers' retest, Nov 2026).
 */
export async function keepTypedCard(ctx: BusinessContext, permission: string, customerId: string, ref: string): Promise<{ ok: true; card: SavedCard } | { ok: false; reason: string }> {
  const processor = processorOrThrow(ctx);
  const customerRef = await ensureCardCustomer(ctx, permission, processor, customerId);
  const read = await processor.readTypedCard({ ref, customerRef });
  if (!read.ok) return read;
  const { card, copies } = await withScope(ctx, permission, async (s) => {
    await takeLock(s, `brss-card-customer:${customerId}`);
    await keepCard(s, customerId, processor.name, read.card);
    const cards = await savedCardsOf(s, customerId, processor.name);
    const kept = cards.find((c) => c.methodRef === read.card.methodRef)!;
    const same = cards.filter((c) => c.id !== kept.id && c.brand === kept.brand && c.last4 === kept.last4 && c.expMonth === kept.expMonth && c.expYear === kept.expYear);
    for (const copy of same) await archiveRecord(s, savedCardEntity, copy.id);
    return { card: kept, copies: same };
  });
  for (const copy of copies) await processor.forget(copy.methodRef);
  return { ok: true, card };
}

/**
 * After a late change or no-show added a fee: charged to the saved card where the managers
 * switched that on. The sentence to add to the action's message, or null.
 */
export async function chargeFeeIfSwitchedOn(ctx: BusinessContext, permission: string, orderId: string | null, feeLineId: string | null): Promise<string | null> {
  if (!orderId || !feeLineId) return null;
  const on = await withScope(ctx, permission, async (s) => (await loadSettings(s)).chargeFeesToSavedCard);
  if (!on) return null;
  const result = await chargeLinesToSavedCard(ctx, permission, orderId, [feeLineId], 'fee');
  if (result.charged) return `It was charged to the saved card: $${(result.totalCents / 100).toFixed(2)} with tax.`;
  return `It was not charged to a card (${result.reason ?? 'no answer'}), so it stays unpaid on the order.`;
}

/** Writes a problem where managers look (Issues), as Salesforce emailed them. */
async function raiseIssue(s: Scope, area: string, message: string, recordRef: string | null): Promise<void> {
  const [issueNumber] = await nextRecordNumber(s, issueEntity, brssIssues.issueNumber, 'IS');
  await createRecord(s, issueEntity, { issueNumber, area, message, recordRef });
}

/**
 * The monthly overdue storage charge (BRSS_StorageEndService): once the grace period is over, a
 * quarter of what was paid on the order, plus tax, charged to the saved card every month until
 * the items are delivered or discarded. Runs only where "Charge for overdue storage" is on and
 * card payments are available (test mode, for now). A card that cannot be charged leaves the fee
 * unpaid on the order and an issue for the managers.
 */
export async function chargeOverdueStorage(ctx: BusinessContext, now: Date = new Date()): Promise<string> {
  const setup = cardSetup(ctx.environment);
  if (!setup.ok) return 'card payments not available here';
  const day = today(now);
  const due = await withScope(ctx, P.paymentsWrite, async (s) => {
    const settings = await loadSettings(s);
    // BRSS keeps its settings in its own table, so the switch is checked here, not by the scheduler.
    if (!settings.chargeOverdueStorage) return null;
    const rows = await s.db
      .select({ order: brssOrders, delivery: sql<boolean>`exists (select 1 from ${brssAppointments} a where a.order_id = ${brssOrders.id} and a.archived_at is null and a.type = 'delivery' and a.status not in ('cancelled', 'no_show'))` })
      .from(brssOrders)
      .where(and(s.where(brssOrders), sql`${brssOrders.types} @> '["storage"]'::jsonb`, isNull(brssOrders.deliveredOn), isNull(brssOrders.itemsDiscardedOn), inArray(brssOrders.status, ['open', 'activated']), lt(brssOrders.storageExpirationDate, day), eq(brssOrders.isTest, false)))
      .orderBy(asc(brssOrders.storageExpirationDate))
      .limit(500);
    return rows
      .filter((row) => storageEndDue({ order: row.order, today: day, graceDays: settings.storageGraceDays, deliveryArranged: row.delivery || row.order.types.includes('ship_to_home'), monthsCharged: row.order.overdueMonthsCharged, chargeOverdueStorage: true, sendStorageEndEmails: false }) === 'charge')
      .map((row) => row.order.id);
  });
  if (!due) return 'switched off';
  let charged = 0;
  let unpaid = 0;
  for (const orderId of due) {
    const line = await withScope(ctx, P.paymentsWrite, async (s) => {
      await takeLock(s, `brss-order:${orderId}`);
      const order = await findOrder(s, orderId);
      const [paid] = await s.db.select({ cents: sql<number>`coalesce(sum(${brssPayments.amountCents} - ${brssPayments.refundedCents}), 0)::int` }).from(brssPayments).where(and(s.where(brssPayments), eq(brssPayments.orderId, orderId), eq(brssPayments.kind, 'charge')));
      const fee = overdueMonthlyFeeCents(Number(paid?.cents ?? 0));
      // The month counts whatever happens next, so it is never charged twice.
      await updateRecord(s, orderEntity, order.id, { overdueMonthsCharged: order.overdueMonthsCharged + 1, overdueMonthlyFeeCents: fee });
      if (fee <= 0) return null;
      const catalog = await loadCatalog(s);
      const product = catalog.byRole.overdue_storage;
      const made = await addLine(s, order.id, { productId: product?.id ?? null, description: `${product?.name ?? 'Overdue storage'}: month ${order.overdueMonthsCharged + 1} after the grace period`, unitPriceCents: fee, kind: 'overdue_storage', automatic: true, appointmentId: null, serviceDate: day });
      await recalcOrder(s, order.id);
      return { lineId: made.id, orderNumber: order.orderNumber };
    });
    if (!line) continue;
    const result = await chargeLinesToSavedCard(ctx, P.paymentsWrite, orderId, [line.lineId], 'overdue_storage');
    if (result.charged) charged += 1;
    else {
      unpaid += 1;
      await withScope(ctx, P.paymentsWrite, (s) => raiseIssue(s, 'Storage end', `Overdue storage not charged on order ${line.orderNumber} (${result.reason ?? 'unknown'}). It was saved as unpaid on the order.`, line.orderNumber));
    }
  }
  return `charged ${charged}, left unpaid ${unpaid}`;
}

// ---- the scheduled catch-up ------------------------------------------------------------------------

/**
 * Attempts nobody heard back about: looked up at the processor and settled. A card page left
 * open is closed after two hours (nothing was charged on it).
 */
export async function catchUpCardAttempts(ctx: BusinessContext, now: Date = new Date()): Promise<string> {
  if (!cardSetup(ctx.environment).ok) return 'card payments not available here';
  const rows = await withScope(ctx, P.paymentsWrite, (s) =>
    s.db
      .select({ id: brssCardAttempts.id, status: brssCardAttempts.status, createdAt: brssCardAttempts.createdAt })
      .from(brssCardAttempts)
      .where(and(s.where(brssCardAttempts, 'include'), inArray(brssCardAttempts.status, ['created', 'waiting']), lt(brssCardAttempts.createdAt, new Date(now.getTime() - CATCH_UP_MINUTES * MINUTE))))
      .limit(200),
  );
  let settled = 0;
  for (const row of rows) {
    const giveUp = row.status === 'created' || now.getTime() - row.createdAt.getTime() > 120 * MINUTE;
    const result = await settleFromProcessor(ctx, P.paymentsWrite, row.id, { giveUp });
    if (result.status === 'paid' || result.status === 'failed') settled += 1;
  }
  return `looked up ${rows.length}, settled ${settled}`;
}

// ---- news from the processor -------------------------------------------------------------------------

/**
 * One webhook event. Stored once by its id, so an event delivered twice (they are, by design)
 * changes nothing. An event is only a nudge: what happened is read again from the processor.
 */
export async function handleCardEvent(ctx: BusinessContext, event: CardEvent): Promise<string> {
  const fresh = await withScope(ctx, P.paymentsWrite, async (s) => {
    await takeLock(s, `brss-card-event:${event.id}`);
    const seen = await s.db.$count(brssCardEvents, and(s.where(brssCardEvents, 'include'), eq(brssCardEvents.eventId, event.id)));
    if (seen > 0) return null;
    return createRecord(s, cardEventEntity, { eventId: event.id, type: event.type });
  });
  if (!fresh) return 'already handled';
  const result = await applyEvent(ctx, event);
  await withScope(ctx, P.paymentsWrite, (s) => updateRecord(s, cardEventEntity, fresh.id, { result, processedAt: new Date() }));
  return result;
}

async function applyEvent(ctx: BusinessContext, event: CardEvent): Promise<string> {
  if (event.kind === 'attempt') {
    if (!event.attemptId || !isUuid(event.attemptId)) return 'not one of ours';
    const exists = await withScope(ctx, P.paymentsWrite, async (s) => (await s.db.$count(brssCardAttempts, and(s.where(brssCardAttempts, 'include'), eq(brssCardAttempts.id, event.attemptId!)))) > 0);
    if (!exists) return 'no attempt of ours';
    const result = await settleFromProcessor(ctx, P.paymentsWrite, event.attemptId);
    return result.status;
  }
  if (event.kind === 'refunded' && event.ref && event.cents != null) {
    return withScope(ctx, P.paymentsWrite, async (s) => {
      const [payment] = await s.db.select().from(brssPayments).where(and(s.where(brssPayments), eq(brssPayments.stripeChargeRef, event.ref!), sql`${brssPayments.provider} is not null`)).limit(1);
      if (!payment) return 'no payment of ours';
      // A refund made at Stripe itself (its dashboard) shows here too. Never more than was paid.
      const refunded = Math.min(event.cents!, payment.amountCents);
      if (refunded <= payment.refundedCents) return 'already recorded';
      await updateRecord(s, paymentEntity, payment.id, { refundedCents: refunded, refundNotes: [payment.refundNotes, `Refunded at Stripe: $${((refunded - payment.refundedCents) / 100).toFixed(2)}`].filter(Boolean).join('\n') });
      if (payment.orderId) await recalcOrder(s, payment.orderId);
      return 'refund recorded';
    });
  }
  if (event.kind === 'disputed' && event.ref) {
    return withScope(ctx, P.paymentsWrite, async (s) => {
      const [row] = await s.db.select({ orderNumber: brssOrders.orderNumber }).from(brssPayments).leftJoin(brssOrders, eq(brssOrders.id, brssPayments.orderId)).where(and(s.where(brssPayments), eq(brssPayments.stripeChargeRef, event.ref!))).limit(1);
      if (!row) return 'no payment of ours';
      await raiseIssue(s, 'Payments', `The customer disputed a card payment on order ${row.orderNumber ?? '?'} (${event.reason ?? 'no reason given'}, $${((event.cents ?? 0) / 100).toFixed(2)}). Answer it at Stripe.`, row.orderNumber);
      return 'issue raised';
    });
  }
  return 'not needed';
}
