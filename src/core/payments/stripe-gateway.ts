/**
 * Everything the platform says to Stripe, in one place. TEST MODE ONLY.
 *
 * - It refuses to start with anything but Stripe TEST keys (sk_test_..., pk_test_...), so this
 *   code cannot move real money. The keys come from the environment (AWS Secrets Manager on the
 *   hosted site, .env.local on a laptop) and are never stored in the database or the repository.
 * - Card numbers and security codes never reach this server: the customer types them into
 *   Stripe's own form (the Payment Element) in their browser. What comes back to us is an
 *   opaque id, plus the few facts Stripe shares about the card (brand, last four digits,
 *   expiry, credit or debit, the name and billing address the customer gave).
 * - Every charge and refund carries metadata saying which business, job, estimate or invoice
 *   and customer it is for; the webhook uses the same metadata to find our records.
 */
import Stripe from 'stripe';
import type { BillingAddress, CardFunding, CardSummary } from './provider';

export type StripeLike = {
  confirmationTokens: { retrieve(id: string): Promise<Stripe.ConfirmationToken> };
  customers: {
    create(params: Stripe.CustomerCreateParams, options?: { idempotencyKey?: string }): Promise<{ id: string }>;
  };
  paymentIntents: {
    create(params: Stripe.PaymentIntentCreateParams, options?: { idempotencyKey?: string }): Promise<Stripe.PaymentIntent>;
    retrieve(id: string, params?: Stripe.PaymentIntentRetrieveParams): Promise<Stripe.PaymentIntent>;
  };
  paymentMethods: { retrieve(id: string): Promise<Stripe.PaymentMethod> };
  refunds: {
    create(params: Stripe.RefundCreateParams, options?: { idempotencyKey?: string }): Promise<{ id: string; status: string | null }>;
  };
  charges: { retrieve(id: string, params?: Stripe.ChargeRetrieveParams): Promise<Stripe.Charge> };
  webhooks: { constructEvent(payload: string, header: string, secret: string): Stripe.Event };
};

export function assertTestKey(key: string | undefined): string {
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set.');
  if (!key.startsWith('sk_test_')) {
    throw new Error(
      'Refusing to start: STRIPE_SECRET_KEY is not a Stripe TEST key. Only test-mode keys are allowed.',
    );
  }
  return key;
}

let client: StripeLike | undefined;

export function stripeClient(): StripeLike {
  client ??= new Stripe(assertTestKey(process.env.STRIPE_SECRET_KEY)) as unknown as StripeLike;
  return client;
}

/** Tests pass a fake; `undefined` goes back to the real client. */
export function setStripeClient(fake: StripeLike | undefined): void {
  client = fake;
}

/** True when Stripe is the configured card processor (PAYMENT_PROVIDER=stripe). */
export function stripeConfigured(): boolean {
  return process.env.PAYMENT_PROVIDER === 'stripe';
}

/** The key the browser loads Stripe's card form with. Test keys only, like the secret key. */
export function stripePublishableKey(): string {
  const key = process.env.STRIPE_PUBLISHABLE_KEY ?? '';
  if (!key.startsWith('pk_test_')) throw new Error('STRIPE_PUBLISHABLE_KEY is missing or is not a Stripe TEST key.');
  return key;
}

const FUNDINGS: readonly CardFunding[] = ['credit', 'debit', 'prepaid', 'unknown'];

function addressOf(address: Stripe.Address | null | undefined): BillingAddress | null {
  if (!address) return null;
  return {
    line1: address.line1 ?? null,
    line2: address.line2 ?? null,
    city: address.city ?? null,
    state: address.state ?? null,
    postalCode: address.postal_code ?? null,
    country: address.country ?? null,
  };
}

type CardFacts = { brand: string; last4: string; exp_month: number; exp_year: number; funding?: string | null };

function cardSummary(
  card: CardFacts | null | undefined,
  billing: { name?: string | null; address?: Stripe.Address | null } | null | undefined,
): CardSummary | null {
  if (!card) return null;
  const funding = FUNDINGS.find((f) => f === card.funding) ?? 'unknown';
  return {
    brand: card.brand,
    last4: card.last4,
    expMonth: card.exp_month,
    expYear: card.exp_year,
    funding,
    cardholderName: billing?.name ?? null,
    billingAddress: addressOf(billing?.address),
  };
}

/** The card the customer just typed into Stripe's form, before anything is charged. */
export async function previewCard(confirmationTokenId: string): Promise<CardSummary | null> {
  if (!/^ctoken_[A-Za-z0-9]{6,200}$/.test(confirmationTokenId)) return null;
  const token = await stripeClient().confirmationTokens.retrieve(confirmationTokenId);
  const preview = token.payment_method_preview;
  return cardSummary(preview?.card, preview?.billing_details);
}

/** A card saved earlier, as Stripe has it now. */
export async function savedCard(paymentMethodId: string): Promise<CardSummary | null> {
  const method = await stripeClient().paymentMethods.retrieve(paymentMethodId);
  return cardSummary(method.card, method.billing_details);
}

/** Creates the Stripe Customer a card is saved under. The same key returns the same customer. */
export async function createStripeCustomer(input: {
  name: string;
  email: string | null;
  metadata: Record<string, string>;
  idempotencyKey: string;
}): Promise<string> {
  const customer = await stripeClient().customers.create(
    { name: input.name || undefined, email: input.email || undefined, metadata: input.metadata },
    { idempotencyKey: input.idempotencyKey },
  );
  return customer.id;
}

export type IntentStatus = 'succeeded' | 'requires_action' | 'processing' | 'failed' | 'canceled';

/** A Stripe PaymentIntent, reduced to what the platform needs. */
export type IntentOutcome = {
  id: string;
  status: IntentStatus;
  /** Only while the customer still has to act (3-D Secure): given to Stripe's script in their browser. */
  clientSecret: string | null;
  amountCents: number;
  metadata: Record<string, string>;
  customerRef: string | null;
  paymentMethodRef: string | null;
  card: CardSummary | null;
  failureReason: string | null;
  failureCode: string | null;
};

function intentStatus(status: string): IntentStatus {
  if (status === 'succeeded') return 'succeeded';
  if (status === 'requires_action' || status === 'requires_confirmation') return 'requires_action';
  if (status === 'processing') return 'processing';
  if (status === 'canceled') return 'canceled';
  // requires_payment_method after an attempt = the card was refused.
  return 'failed';
}

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  typeof value === 'string' ? value : (value?.id ?? null);

export function intentOutcome(intent: Stripe.PaymentIntent): IntentOutcome {
  const status = intentStatus(intent.status);
  const method = typeof intent.payment_method === 'object' ? intent.payment_method : null;
  const failed = intent.last_payment_error ?? null;
  const failedMethod = failed?.payment_method ?? null;
  const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  const chargeCard = charge?.payment_method_details?.card ?? null;
  const card =
    cardSummary(method?.card, method?.billing_details) ??
    cardSummary(failedMethod?.card, failedMethod?.billing_details) ??
    (chargeCard?.brand && chargeCard.last4
      ? cardSummary(
          { brand: chargeCard.brand, last4: chargeCard.last4, exp_month: chargeCard.exp_month ?? 0, exp_year: chargeCard.exp_year ?? 0, funding: chargeCard.funding },
          charge?.billing_details,
        )
      : null);
  return {
    id: intent.id,
    status,
    clientSecret: status === 'requires_action' ? intent.client_secret : null,
    amountCents: intent.amount,
    metadata: intent.metadata ?? {},
    customerRef: idOf(intent.customer),
    paymentMethodRef: idOf(intent.payment_method) ?? idOf(failedMethod),
    card,
    failureReason: status === 'failed' || status === 'canceled' ? declineMessage(failed?.code, failed?.decline_code, failed?.message) : null,
    failureCode: status === 'failed' ? (failed?.decline_code ?? failed?.code ?? null) : null,
  };
}

/** A sentence the customer or a manager can act on. Stripe's own card messages are safe to show. */
export function declineMessage(code?: string | null, declineCode?: string | null, message?: string | null): string {
  if (code === 'authentication_required' || declineCode === 'authentication_required')
    return 'The bank needs the cardholder to approve this payment themselves (3-D Secure), so it cannot be charged without them.';
  if (code === 'payment_intent_authentication_failure') return 'The bank could not confirm it was you (3-D Secure failed). Please try again or use another card.';
  if (declineCode === 'insufficient_funds') return 'The card was declined: insufficient funds.';
  if (code === 'expired_card') return 'The card was declined: it has expired.';
  if (code === 'incorrect_cvc') return "The card was declined: the security code is incorrect.";
  if (code === 'card_declined') return 'The card was declined by the bank.';
  return message?.trim() || 'The card was declined.';
}

type RawCardError = {
  type?: string;
  code?: string;
  decline_code?: string;
  message?: string;
  payment_intent?: Stripe.PaymentIntent;
  raw?: { payment_intent?: Stripe.PaymentIntent };
};

/** A refused card comes back from Stripe as an error that carries the PaymentIntent. */
function refusedOutcome(error: unknown, fallback: { amountCents: number; metadata: Record<string, string> }): IntentOutcome | null {
  const e = error as RawCardError;
  if (e?.type !== 'StripeCardError') return null;
  const intent = e.payment_intent ?? e.raw?.payment_intent;
  const base: IntentOutcome = intent
    ? intentOutcome(intent)
    : { id: '', status: 'failed', clientSecret: null, amountCents: fallback.amountCents, metadata: fallback.metadata, customerRef: null, paymentMethodRef: null, card: null, failureReason: null, failureCode: null };
  return {
    ...base,
    status: 'failed',
    clientSecret: null,
    failureReason: declineMessage(e.code, e.decline_code, e.message),
    failureCode: e.decline_code ?? e.code ?? null,
  };
}

export type IntentRequest = {
  amountCents: number;
  description: string;
  customerRef: string;
  metadata: Record<string, string>;
  idempotencyKey: string;
};

/**
 * The customer is on the page: charge the card they just typed into Stripe's form (a
 * confirmation token) and save it for later. The result may ask for 3-D Secure.
 */
export async function chargeNewCard(input: IntentRequest & { confirmationTokenId: string; returnUrl: string }): Promise<IntentOutcome> {
  try {
    const intent = await stripeClient().paymentIntents.create(
      {
        amount: input.amountCents,
        currency: 'usd',
        description: input.description,
        customer: input.customerRef,
        confirmation_token: input.confirmationTokenId,
        confirm: true,
        // Cards only, so nothing ever redirects away; the card is saved for the balance.
        allowed_payment_method_types: ['card'],
        setup_future_usage: 'off_session',
        use_stripe_sdk: true,
        return_url: input.returnUrl,
        metadata: input.metadata,
        expand: ['payment_method'],
      },
      { idempotencyKey: input.idempotencyKey },
    );
    return intentOutcome(intent);
  } catch (error) {
    const refused = refusedOutcome(error, input);
    if (refused) return refused;
    throw error;
  }
}

/** The customer is NOT on the page: staff charge the card saved earlier. */
export async function chargeSavedCard(input: IntentRequest & { paymentMethodRef: string }): Promise<IntentOutcome> {
  try {
    const intent = await stripeClient().paymentIntents.create(
      {
        amount: input.amountCents,
        currency: 'usd',
        description: input.description,
        customer: input.customerRef,
        payment_method: input.paymentMethodRef,
        allowed_payment_method_types: ['card'],
        off_session: true,
        confirm: true,
        metadata: input.metadata,
        expand: ['payment_method'],
      },
      { idempotencyKey: input.idempotencyKey },
    );
    const outcome = intentOutcome(intent);
    // Off-session there is nobody to complete 3-D Secure: needing it is a refusal.
    if (outcome.status === 'requires_action')
      return { ...outcome, status: 'failed', clientSecret: null, failureReason: declineMessage('authentication_required'), failureCode: 'authentication_required' };
    return outcome;
  } catch (error) {
    const refused = refusedOutcome(error, input);
    if (refused) return refused;
    throw error;
  }
}

/** The PaymentIntent as Stripe has it now (after 3-D Secure, or for a webhook). */
export async function loadIntent(paymentIntentId: string): Promise<IntentOutcome | null> {
  if (!/^pi_[A-Za-z0-9]{6,200}$/.test(paymentIntentId)) return null;
  const intent = await stripeClient().paymentIntents.retrieve(paymentIntentId, { expand: ['payment_method', 'latest_charge'] });
  return intentOutcome(intent);
}

export async function refundIntent(input: {
  paymentIntentId: string;
  amountCents: number;
  metadata?: Record<string, string>;
  idempotencyKey: string;
}): Promise<{ ok: true; refundRef: string } | { ok: false; failureReason: string }> {
  try {
    const refund = await stripeClient().refunds.create(
      { payment_intent: input.paymentIntentId, amount: input.amountCents, metadata: input.metadata },
      { idempotencyKey: input.idempotencyKey },
    );
    if (refund.status === 'failed' || refund.status === 'canceled') return { ok: false, failureReason: `Refund ${refund.status}.` };
    return { ok: true, refundRef: refund.id };
  } catch (error) {
    return { ok: false, failureReason: error instanceof Error ? error.message : 'Refund failed.' };
  }
}

// ---------------------------------------------------------------- webhook

/** What a Stripe webhook event means to the platform. Anything else is acknowledged and ignored. */
export type ProviderEvent =
  | { kind: 'payment_succeeded' | 'payment_failed'; intent: IntentOutcome }
  | { kind: 'refunded'; paymentIntentId: string; metadata: Record<string, string>; refunds: { ref: string; amountCents: number; reason: string | null }[] }
  | { kind: 'dispute'; paymentIntentId: string; metadata: Record<string, string>; disputeRef: string; status: string; reason: string; amountCents: number; closed: boolean };

/** Checks the signature (STRIPE_WEBHOOK_SECRET). Throws when it is missing or wrong. */
export function verifyWebhook(payload: string, signature: string | null): Stripe.Event {
  const secret = process.env.STRIPE_WEBHOOK_SECRET ?? '';
  if (!secret.startsWith('whsec_')) throw new Error('STRIPE_WEBHOOK_SECRET is not set.');
  if (!signature) throw new Error('No Stripe signature.');
  return stripeClient().webhooks.constructEvent(payload, signature, secret);
}

export async function readEvent(event: Stripe.Event): Promise<ProviderEvent | null> {
  if (event.type === 'payment_intent.succeeded' || event.type === 'payment_intent.payment_failed') {
    // Loaded again from Stripe: the event's copy has no card details, and may be out of date.
    const intent = await loadIntent(event.data.object.id);
    if (!intent) return null;
    if (event.type === 'payment_intent.succeeded') return intent.status === 'succeeded' ? { kind: 'payment_succeeded', intent } : null;
    return intent.status === 'failed' ? { kind: 'payment_failed', intent } : null;
  }
  if (event.type === 'charge.refunded') {
    const paymentIntentId = idOf(event.data.object.payment_intent);
    if (!paymentIntentId) return null;
    // The event's copy may leave the refund list out: ask Stripe for it.
    const charge = await stripeClient().charges.retrieve(event.data.object.id, { expand: ['refunds'] });
    const refunds = (charge.refunds?.data ?? [])
      .filter((r) => r.status === 'succeeded' || r.status === 'pending')
      .map((r) => ({ ref: r.id, amountCents: r.amount, reason: r.metadata?.reason ?? r.reason ?? null }));
    return { kind: 'refunded', paymentIntentId, metadata: charge.metadata ?? {}, refunds };
  }
  if (event.type === 'charge.dispute.created' || event.type === 'charge.dispute.updated' || event.type === 'charge.dispute.closed') {
    const dispute = event.data.object;
    const paymentIntentId = idOf(dispute.payment_intent);
    if (!paymentIntentId) return null;
    const intent = await loadIntent(paymentIntentId);
    return {
      kind: 'dispute',
      paymentIntentId,
      metadata: intent?.metadata ?? {},
      disputeRef: dispute.id,
      status: dispute.status,
      reason: dispute.reason,
      amountCents: dispute.amount,
      closed: event.type === 'charge.dispute.closed',
    };
  }
  return null;
}
