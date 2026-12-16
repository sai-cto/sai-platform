/**
 * Taking payments and issuing refunds.
 *
 * Order of events (this is deliberate — see docs/DECISIONS.md, P1-8):
 *   1. ask the provider to charge, with an idempotency key;
 *   2. write the payment row in the caller's transaction, together with whatever the
 *      caller marks as paid.
 * If the transaction fails after step 1, retrying with the same key returns the same
 * charge, so nobody is charged twice and nothing is ever "paid" without a payment row.
 */
import { and, eq, sql } from 'drizzle-orm';
import { payments, refunds } from '../db/schema';
import { txOf, type Scope } from '../db/scope';
import { NotFoundError, ValidationError } from '../errors';
import { isUuid } from '../ids';
import { authorize } from '../rbac/permissions';
import { customers } from '../db/schema';
import { paymentEntity, refundEntity } from '../records/core-entities';
import { logActivity } from '../audit/log';
import { createRecord, updateRecord } from '../records/records';
import type { Row } from '../records/types';
import { isDemoMode } from '../demo/demo';
import { isPilotMode } from '../demo/pilot';
import { mockProvider } from './mock-provider';
import type { CardFunding, PaymentProvider } from './provider';
import { accountFor, type AnetAccount } from './authorizenet-api';
import { createAuthorizeNetProvider } from './authorizenet-provider';

const anetProviders = new Map<AnetAccount, PaymentProvider>();

/**
 * Which card processor a payment goes to.
 * - The hosted demo site always uses the mock provider.
 * - With PAYMENT_PROVIDER=authorizenet: test mode ALWAYS uses the Authorize.net sandbox (no real
 *   money, ever); live mode uses the real Authorize.net account only once the CTO has switched it
 *   on (AUTHORIZENET_LIVE_ENABLED), and the sandbox until then.
 * - Otherwise the mock provider.
 */
export function providerFor(environment: 'live' | 'sandbox'): PaymentProvider {
  if (isDemoMode()) return mockProvider;
  const account = accountFor(environment);
  if (!account) return mockProvider;
  if (!anetProviders.has(account)) anetProviders.set(account, createAuthorizeNetProvider(account));
  return anetProviders.get(account)!;
}

/** The Authorize.net account a console mode uses, or null (mock / not connected). */
export function anetAccountFor(environment: 'live' | 'sandbox'): AnetAccount | null {
  return isDemoMode() ? null : accountFor(environment);
}

/** True if any of the texts holds a character the database cannot store (the NUL byte). */
function hasControlCharacters(...texts: (string | undefined)[]): boolean {
  return texts.some((text) => text !== undefined && text.includes('\u0000'));
}

/** The most one payment may be: $1,000,000. Far above anything real; well inside what the database can store. */
export const MAX_PAYMENT_CENTS = 100_000_000;

export type TakePaymentInput = {
  amountCents: number;
  description: string;
  idempotencyKey: string;
  customerId?: string | null;
  method?: 'card' | 'cash' | 'check' | 'other';
  kind?: 'charge' | 'authorization';
  paymentMethodToken?: string;
  subjectType?: string;
  subjectId?: string;
  /**
   * Money already taken outside the platform (cash, a check, a card through another system such
   * as Shopify): recorded as it is, never sent to a card processor, whatever the method.
   */
  recordOnly?: boolean;
  /** When a recorded payment was received (default now). Only with recordOnly; never in the future. */
  paidAt?: Date;
  /** The part of amountCents that is a card fee (the rest is what gets credited). */
  feeCents?: number;
  /** A saved card: the provider's customer it is saved under, charged without the customer present. */
  providerCustomerRef?: string;
  offSession?: boolean;
  /** Sent to the provider with the charge (business, job, estimate or invoice, customer). */
  metadata?: Record<string, string>;
  /** The saved card being charged (brand and last four only), so a refused attempt still says which card. */
  savedCard?: { brand: string; last4: string };
  /** Our reference in the processor's own records ("<job number>/<invoice number>", 20 characters at most). */
  invoiceNumber?: string;
  /** Credit, debit or prepaid, as saved with the card. */
  funding?: CardFunding;
};

/** Makes concurrent calls for the same key wait for each other (released when the transaction ends). */
async function lockKey(s: Scope, key: string): Promise<void> {
  await txOf(s).execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${s.ctx.business.id}:${s.ctx.environment}:${key}`}, 0))`,
  );
}

/**
 * Charges (or records) a payment. Returns the payment row; check row.status.
 * A failed card attempt is recorded with status "failed" so there is a trace of it; one that is
 * held for review or got no answer is "pending" until the provider says what became of it.
 */
export async function takePayment(
  s: Scope,
  input: TakePaymentInput,
): Promise<Row<typeof payments>> {
  // Permission and input first: nobody without payments.write can reach the provider.
  authorize(s.ctx, 'payments.write');
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
    throw new ValidationError('The amount must be more than zero.');
  if (!input.idempotencyKey) throw new ValidationError('A payment needs an idempotency key.');
  // Everything the database could refuse is checked here, BEFORE the card is charged.
  if (input.amountCents > MAX_PAYMENT_CENTS)
    throw new ValidationError('That amount is too large for a single payment.');
  if (input.customerId != null && !isUuid(input.customerId))
    throw new ValidationError('A linked record does not exist in this business.');
  if (input.subjectId !== undefined && !isUuid(input.subjectId))
    throw new ValidationError('A linked record does not exist in this business.');
  if (input.idempotencyKey.length > 200 || input.description.length > 1000)
    throw new ValidationError('The payment description or key is too long.');
  if (hasControlCharacters(input.description, input.idempotencyKey, input.subjectType))
    throw new ValidationError('The payment text contains characters that cannot be stored.');
  const feeCents = input.feeCents ?? 0;
  if (!Number.isInteger(feeCents) || feeCents < 0 || feeCents >= input.amountCents)
    throw new ValidationError('The card fee must be less than the payment.');

  // Same key = same payment. The lock makes a second, simultaneous request wait here until
  // the first has finished; it then finds the first one's row and returns it. The unique
  // index on (business, environment, idempotency_key) is the database's own guarantee.
  await lockKey(s, input.idempotencyKey);
  const [existing] = await s.db
    .select()
    .from(payments)
    .where(and(s.where(payments, 'include'), eq(payments.idempotencyKey, input.idempotencyKey)))
    .limit(1);
  if (existing) return existing;

  // Every link is checked BEFORE the card is charged. (The database would refuse a customer
  // from another business or environment anyway, but by then the money would have moved.)
  if (input.customerId) {
    const [customer] = await s.db
      .select({ id: customers.id })
      .from(customers)
      .where(and(s.where(customers, 'include'), eq(customers.id, input.customerId)))
      .limit(1);
    if (!customer) throw new ValidationError('A linked record does not exist in this business.');
  }

  const method = input.method ?? 'card';
  if (input.paidAt !== undefined) {
    if (!input.recordOnly) throw new ValidationError('Only a recorded payment can carry its own date.');
    if (Number.isNaN(input.paidAt.getTime()) || input.paidAt.getTime() > Date.now() + 60_000)
      throw new ValidationError('The payment date cannot be in the future.');
  }
  // Pilot (real data, not yet live): until a card processor is connected, a live card payment
  // would only pretend. Refused before anything is recorded. Test mode still uses test cards.
  // (A card payment taken elsewhere and only recorded here is fine.)
  if (isPilotMode() && method === 'card' && !input.recordOnly && s.ctx.environment === 'live' && providerFor('live').name === 'mock')
    throw new ValidationError('Card payments are not connected yet. Record a cash or check payment instead.');
  const kind = input.kind ?? 'charge';
  const common = {
    customerId: input.customerId ?? null,
    kind,
    amountCents: input.amountCents,
    feeCents,
    currency: 'usd',
    method,
    idempotencyKey: input.idempotencyKey,
    description: input.description,
    subjectType: input.subjectType ?? null,
    subjectId: input.subjectId ?? null,
  };

  // Cash, cheque, other offline payments and anything taken outside the platform are simply recorded.
  if (method !== 'card' || input.recordOnly) {
    return createRecord(s, paymentEntity, {
      ...common,
      status: 'succeeded',
      provider: 'manual',
      paidAt: input.paidAt ?? new Date(),
    });
  }

  const provider = providerFor(s.ctx.environment);
  const result = await provider.charge({
    amountCents: input.amountCents,
    currency: 'usd',
    description: input.description,
    idempotencyKey: `${s.ctx.business.id}:${s.ctx.environment}:${input.idempotencyKey}`,
    paymentMethodToken: input.paymentMethodToken,
    customerRef: input.providerCustomerRef,
    offSession: input.offSession,
    metadata: input.metadata,
    invoiceNumber: input.invoiceNumber,
    funding: input.funding,
    kind,
  });
  if (!result.ok) {
    return createRecord(s, paymentEntity, {
      ...common,
      status: result.pending ? 'pending' : 'failed',
      provider: provider.name,
      providerRef: result.providerRef ?? null,
      failureReason: result.failureReason.slice(0, 500),
      cardBrand: input.savedCard?.brand ?? null,
      cardLast4: /^\d{4}$/.test(input.savedCard?.last4 ?? '') ? input.savedCard!.last4 : null,
    });
  }
  return createRecord(s, paymentEntity, {
    ...common,
    status: 'succeeded',
    provider: provider.name,
    providerRef: result.providerRef,
    // The saved card's own label when there is one, so the brand reads the same on every payment.
    cardBrand: input.savedCard?.brand ?? result.cardBrand ?? null,
    cardLast4: result.cardLast4 ?? input.savedCard?.last4 ?? null,
    paidAt: new Date(),
  });
}

/**
 * How much of a payment has already been refunded. Read from the running total kept on the
 * payment itself, so archiving — or permanently deleting — a refund row can never make the
 * money refundable again.
 */
export async function refundedCents(s: Scope, paymentId: string): Promise<number> {
  authorize(s.ctx, 'payments.read');
  if (!isUuid(paymentId)) return 0;
  const [row] = await s.db
    .select({ total: payments.refundedCents })
    .from(payments)
    .where(and(s.where(payments, 'include'), eq(payments.id, paymentId)))
    .limit(1);
  return row?.total ?? 0;
}

export async function refundPayment(
  s: Scope,
  input: { paymentId: string; amountCents: number; reason: string; metadata?: Record<string, string> },
): Promise<Row<typeof refunds>> {
  // Permission and input first: nobody without payments.write can reach the provider.
  authorize(s.ctx, 'payments.write');
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
    throw new ValidationError('The refund must be more than zero.');
  if (!isUuid(input.paymentId)) throw new NotFoundError();
  if (input.reason.length > 500 || hasControlCharacters(input.reason))
    throw new ValidationError(
      'The refund reason is too long or contains characters that cannot be stored.',
    );

  // Load AND lock the payment in one step, so two refunds at the same moment cannot both
  // see "nothing refunded yet" and together give back more than was paid.
  const [payment] = await txOf(s)
    .select()
    .from(payments)
    .where(and(s.where(payments), eq(payments.id, input.paymentId)))
    .for('update');
  if (!payment) throw new NotFoundError();
  if (payment.status !== 'succeeded' || payment.kind !== 'charge')
    throw new ValidationError('Only a completed charge can be refunded.');
  const already = payment.refundedCents;
  // A refund whose answer was lost may have gone through: it is checked before anything else is sent.
  const [pending] = await s.db
    .select({ amountCents: refunds.amountCents })
    .from(refunds)
    .where(and(s.where(refunds, 'include'), eq(refunds.paymentId, payment.id), eq(refunds.status, 'unknown')))
    .limit(1);
  if (pending)
    throw new ValidationError(
      `A refund of ${(pending.amountCents / 100).toFixed(2)} on this payment is pending verification (the card company did not answer). Press "Check with Authorize.net" before trying again.`,
    );
  if (already + input.amountCents > payment.amountCents) {
    throw new ValidationError(
      `Only ${((payment.amountCents - already) / 100).toFixed(2)} is left to refund on this payment.`,
    );
  }

  let providerRef: string | null = null;
  let failure: string | null = null;
  let unknown = false;
  let voided = false;
  // Stripe is no longer connected: its past payments stay on record, read-only.
  if (payment.provider === 'stripe')
    throw new ValidationError('This payment was taken through Stripe, which is no longer connected. Refund it in the Stripe dashboard, then note it here.');
  if (payment.provider !== 'manual') {
    // Refund through the provider that took the payment. Never "refund" a card payment
    // through the mock: that would record money as returned when none was.
    const provider = payment.provider === 'mock' ? mockProvider : providerFor(s.ctx.environment);
    if (provider.name !== payment.provider) {
      throw new ValidationError(
        `This payment was taken with ${payment.provider}, which is not the active payment provider. Ask the tech team.`,
      );
    }
    const result = await provider.refund({
      providerRef: payment.providerRef ?? '',
      amountCents: input.amountCents,
      idempotencyKey: `${payment.id}:refund:${already}:${input.amountCents}`,
      alreadyRefundedCents: already,
      metadata: input.metadata,
    });
    if (result.ok) {
      providerRef = result.providerRef;
      voided = result.voided === true;
    } else {
      failure = result.failureReason;
      unknown = result.unknown === true;
    }
  }

  if (unknown) {
    // Not counted as refunded, and not as failed: "Pending verification" until checked (verifyPendingRefunds).
    return createRecord(s, refundEntity, {
      paymentId: payment.id,
      amountCents: input.amountCents,
      reason: `${input.reason} — PENDING VERIFICATION: ${failure}`.slice(0, 500),
      status: 'unknown',
      providerRef: null,
    });
  }

  if (failure === null) {
    await updateRecord(s, paymentEntity, payment.id, {
      refundedCents: already + input.amountCents,
    });
  }
  return createRecord(s, refundEntity, {
    paymentId: payment.id,
    amountCents: input.amountCents,
    reason: failure !== null ? `${input.reason} — FAILED: ${failure}` : voided ? `${input.reason} (voided before it settled: the card is not charged)` : input.reason,
    status: failure === null ? 'succeeded' : 'failed',
    providerRef,
  });
}


// ---------------------------------------------------------------- payments completed at the provider

export type ProviderPaymentInput = {
  /** The same key the attempt was started with: one payment row per attempt, whoever records it. */
  idempotencyKey: string;
  /** pending = held for review, or no answer yet. */
  status: 'succeeded' | 'failed' | 'pending';
  amountCents: number;
  feeCents?: number;
  description: string;
  customerId?: string | null;
  subjectType?: string;
  subjectId?: string;
  /** The provider's id of the payment (Authorize.net: the transaction id). */
  providerRef: string | null;
  cardBrand?: string | null;
  cardLast4?: string | null;
  failureReason?: string | null;
};

/**
 * Records a card payment the customer completed (or was refused) on the provider's own form.
 * The money has already moved or not; this only writes it down. Called by the page the customer
 * is on AND by the provider's webhook, in any order: the first call writes the row, later calls
 * find it. A row first written as failed or pending becomes succeeded if the provider later says
 * so, and a pending one becomes failed. `created` is true only for the call that made the payment
 * succeed; `opened` only for the call that first wrote it as pending.
 */
export async function recordProviderPayment(
  s: Scope,
  input: ProviderPaymentInput,
): Promise<{ payment: Row<typeof payments>; created: boolean; opened: boolean }> {
  authorize(s.ctx, 'payments.write');
  const provider = providerFor(s.ctx.environment);
  if (provider.name === 'mock') throw new ValidationError('No card processor is connected.');
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > MAX_PAYMENT_CENTS)
    throw new ValidationError('The amount is not valid.');
  if (!input.idempotencyKey || input.idempotencyKey.length > 200) throw new ValidationError('A payment needs an idempotency key.');
  const feeCents = input.feeCents ?? 0;
  if (!Number.isInteger(feeCents) || feeCents < 0 || feeCents >= input.amountCents) throw new ValidationError('The card fee must be less than the payment.');
  await lockKey(s, input.idempotencyKey);
  const [existing] = await s.db
    .select()
    .from(payments)
    .where(and(s.where(payments, 'include'), eq(payments.idempotencyKey, input.idempotencyKey)))
    .limit(1);
  const card = { cardBrand: input.cardBrand ?? null, cardLast4: /^\d{4}$/.test(input.cardLast4 ?? '') ? input.cardLast4 : null };
  if (existing) {
    if ((existing.status === 'failed' || existing.status === 'pending') && input.status === 'succeeded') {
      const payment = await updateRecord(s, paymentEntity, existing.id, { status: 'succeeded', providerRef: input.providerRef, failureReason: null, paidAt: new Date(), ...card });
      return { payment, created: true, opened: false };
    }
    if (existing.status === 'pending' && (input.status === 'failed' || (input.providerRef && input.providerRef !== existing.providerRef))) {
      const payment = await updateRecord(s, paymentEntity, existing.id, { status: input.status, providerRef: input.providerRef ?? existing.providerRef, failureReason: (input.failureReason ?? 'The card was declined.').slice(0, 500) });
      return { payment, created: false, opened: false };
    }
    return { payment: existing, created: false, opened: false };
  }
  const payment = await createRecord(s, paymentEntity, {
    customerId: input.customerId ?? null,
    kind: 'charge',
    amountCents: input.amountCents,
    feeCents,
    currency: 'usd',
    method: 'card',
    idempotencyKey: input.idempotencyKey,
    description: input.description.slice(0, 1000),
    subjectType: input.subjectType ?? null,
    subjectId: input.subjectId ?? null,
    status: input.status,
    provider: provider.name,
    providerRef: input.providerRef,
    failureReason: input.status !== 'succeeded' ? (input.failureReason ?? 'The card was declined.').slice(0, 500) : null,
    paidAt: input.status === 'succeeded' ? new Date() : null,
    ...card,
  });
  return { payment, created: input.status === 'succeeded', opened: input.status === 'pending' };
}

/** The payment a provider reference (Authorize.net transaction id) belongs to, in this business and mode. */
export async function paymentByProviderRef(s: Scope, providerRef: string): Promise<Row<typeof payments> | null> {
  authorize(s.ctx, 'payments.read');
  const [row] = await s.db
    .select()
    .from(payments)
    .where(and(s.where(payments, 'include'), eq(payments.providerRef, providerRef), eq(payments.status, 'succeeded')))
    .limit(1);
  return row ?? null;
}

/**
 * Writes down refunds the provider reports (its webhook) that we do not have yet: a refund made
 * in the provider's own dashboard. Refunds made here are already recorded and are skipped: this
 * waits on the same row lock refundPayment() holds, so it never sees one half-written.
 * Returns the newly recorded refunds.
 */
export async function recordProviderRefunds(
  s: Scope,
  paymentId: string,
  reported: { ref: string; amountCents: number; reason: string | null }[],
): Promise<Row<typeof refunds>[]> {
  authorize(s.ctx, 'payments.write');
  const [payment] = await txOf(s)
    .select()
    .from(payments)
    .where(and(s.where(payments, 'include'), eq(payments.id, paymentId)))
    .for('update');
  if (!payment) throw new NotFoundError();
  const known = await s.db
    .select({ providerRef: refunds.providerRef })
    .from(refunds)
    .where(and(s.where(refunds, 'include'), eq(refunds.paymentId, paymentId)));
  const have = new Set(known.map((r) => r.providerRef));
  // Refunds sent from here whose answer was lost: one the provider now reports is THAT refund.
  const pending = await s.db
    .select()
    .from(refunds)
    .where(and(s.where(refunds, 'include'), eq(refunds.paymentId, paymentId), eq(refunds.status, 'unknown')));
  const added: Row<typeof refunds>[] = [];
  let total = payment.refundedCents;
  for (const refund of reported) {
    if (have.has(refund.ref) || refund.amountCents <= 0) continue;
    const amountCents = Math.min(refund.amountCents, payment.amountCents - total);
    if (amountCents <= 0) continue;
    total += amountCents;
    await updateRecord(s, paymentEntity, payment.id, { refundedCents: total });
    const mine = pending.find((p) => p.amountCents === amountCents);
    if (mine) {
      pending.splice(pending.indexOf(mine), 1);
      added.push(
        await updateRecord(s, refundEntity, mine.id, {
          status: 'succeeded',
          providerRef: refund.ref,
          reason: `${mine.reason.split(' — PENDING VERIFICATION')[0]} (verified with the card company)`.slice(0, 500),
        }),
      );
      continue;
    }
    added.push(
      await createRecord(s, refundEntity, {
        paymentId: payment.id,
        amountCents,
        reason: (refund.reason ?? 'Refunded in Authorize.net').slice(0, 500),
        status: 'succeeded',
        providerRef: refund.ref,
      }),
    );
  }
  return added;
}

/**
 * "Check with Authorize.net" for refunds pending verification on one payment: what the provider
 * holds is recorded (once), and a pending refund it does not hold is marked as not refunded, so
 * a new refund may be sent. Returns the refunds now recorded and how many were cleared.
 * Throws when the provider cannot be asked (the refund stays pending).
 */
export async function verifyPendingRefunds(
  s: Scope,
  paymentId: string,
  lookup: (providerRef: string) => Promise<{ ref: string; amountCents: number; reason: string | null }[]>,
  now: Date = new Date(),
): Promise<{ recorded: Row<typeof refunds>[]; cleared: number }> {
  authorize(s.ctx, 'payments.write');
  const [payment] = await txOf(s).select().from(payments).where(and(s.where(payments, 'include'), eq(payments.id, paymentId))).for('update');
  if (!payment) throw new NotFoundError();
  if (!payment.providerRef) throw new ValidationError('This payment has no card-company reference to check.');
  const reported = await lookup(payment.providerRef);
  const recorded = await recordProviderRefunds(s, paymentId, reported);
  const still = await s.db
    .select()
    .from(refunds)
    .where(and(s.where(refunds, 'include'), eq(refunds.paymentId, paymentId), eq(refunds.status, 'unknown')));
  for (const r of still)
    await updateRecord(s, refundEntity, r.id, {
      status: 'failed',
      reason: `${r.reason.split(' — PENDING VERIFICATION')[0]} — NOT REFUNDED: the card company shows no such refund (checked ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC)`.slice(0, 500),
    });
  return { recorded, cleared: still.length };
}

/** Notes a dispute (chargeback) on the payment. `status` is the provider's own word for it. */
export async function recordDispute(s: Scope, paymentId: string, status: string): Promise<Row<typeof payments>> {
  authorize(s.ctx, 'payments.write');
  return updateRecord(s, paymentEntity, paymentId, { disputeStatus: status.slice(0, 60) });
}

/**
 * Writes "who looked at which saved payment details, and when" to the activity log, in the
 * same transaction as the read that shows them: no log entry, no details.
 */
export async function logCardReveal(s: Scope, entry: { entityType: string; entityId: string; summary: string }): Promise<void> {
  await logActivity(txOf(s), s.ctx, { action: 'reveal', entityType: entry.entityType, entityId: entry.entityId, summary: entry.summary });
}
