/**
 * Stripe, in TEST MODE ONLY: it refuses to start with anything but a test key, so it cannot move
 * real money. Bank accounts and cards are typed or picked on Stripe's own page (Checkout in setup
 * mode, with Stripe Financial Connections for the bank sign-in), so no account or card number ever
 * reaches our server: what comes back is a token and the last four digits.
 *
 * The keys come from the environment (STRIPE_RENT_SECRET_KEY, STRIPE_RENT_WEBHOOK_SECRET).
 */
import Stripe from 'stripe';
import { ValidationError } from '@/core/errors';
import type { MethodKind } from '../schema';
import type { ChargeInput, ChargeOutcome, ProviderEvent, RentProvider, SavedMethod } from './types';

const CLOCK_SLACK_SECONDS = 300;
const TEST_KEY = /^(sk|rk)_test_/;

export function assertTestKey(key: string | undefined): string {
  if (!key) throw new ValidationError('Online payments are not set up yet: STRIPE_RENT_SECRET_KEY is missing.');
  if (!TEST_KEY.test(key)) throw new Error('Refusing to start: STRIPE_RENT_SECRET_KEY is not a Stripe TEST key. Live payments need the owner’s approval first.');
  return key;
}

let client: Stripe | undefined;

function stripe(): Stripe {
  const host = process.env.STRIPE_API_HOST;
  // STRIPE_API_HOST points at stripe-mock in tests ("localhost:12111").
  const [hostname, port] = (host ?? '').split(':');
  client ??= new Stripe(assertTestKey(process.env.STRIPE_RENT_SECRET_KEY), host ? { host: hostname, port: Number(port), protocol: 'http', maxNetworkRetries: 1 } : { maxNetworkRetries: 2, timeout: 20_000 });
  return client;
}

/** Tests pass a fake; `undefined` goes back to the real client. */
export function setStripeForTests(fake: Stripe | undefined): void {
  client = fake;
}

const idOf = (value: string | { id: string } | null | undefined): string | null => (typeof value === 'string' ? value : (value?.id ?? null));
const name = (brand: string) => brand.charAt(0).toUpperCase() + brand.slice(1);

export function describeMethod(method: Stripe.PaymentMethod): SavedMethod {
  if (method.type === 'us_bank_account' && method.us_bank_account) {
    return { methodRef: method.id, kind: 'bank', label: method.us_bank_account.bank_name ?? 'Bank account', last4: method.us_bank_account.last4 ?? '', expMonth: null, expYear: null };
  }
  if (method.type === 'card' && method.card) {
    // Only a card Stripe is sure is a credit card may carry a fee: debit and prepaid never do.
    const kind: MethodKind = method.card.funding === 'credit' ? 'credit' : 'debit';
    return { methodRef: method.id, kind, label: kind === 'credit' ? name(method.card.brand) : `${name(method.card.brand)} debit`, last4: method.card.last4, expMonth: method.card.exp_month, expYear: method.card.exp_year };
  }
  throw new ValidationError('That kind of account can’t be used for rent.');
}

export async function createCustomer(input: { name: string; email: string; accountId: string }): Promise<string> {
  const customer = await stripe().customers.create({ name: input.name, email: input.email, metadata: { accountId: input.accountId } }, { idempotencyKey: `resident-customer:${input.accountId}` });
  return customer.id;
}

/** Stripe's own page for adding a bank account or card. Nothing is charged there. */
export async function methodSetupUrl(input: { customerRef: string; cards: boolean; returnUrl: string; cancelUrl: string }): Promise<string> {
  const session = await stripe().checkout.sessions.create({
    mode: 'setup',
    customer: input.customerRef,
    currency: 'usd',
    allowed_payment_method_types: input.cards ? ['us_bank_account', 'card'] : ['us_bank_account'],
    success_url: `${input.returnUrl}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: input.cancelUrl,
  });
  if (!session.url) throw new Error('Stripe returned no page to send the resident to.');
  return session.url;
}

export type SetupResult = { customerRef: string | null; method: SavedMethod | null };

/** What the resident added there. The caller checks that the customer is theirs. */
export async function finishedSetup(sessionId: string): Promise<SetupResult> {
  const session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ['setup_intent.payment_method'] });
  const intent = typeof session.setup_intent === 'object' ? session.setup_intent : null;
  const method = intent?.status === 'succeeded' && typeof intent.payment_method === 'object' ? intent.payment_method : null;
  return { customerRef: idOf(session.customer), method: method ? describeMethod(method) : null };
}

function outcomeOf(intent: Stripe.PaymentIntent): ChargeOutcome {
  if (intent.status === 'succeeded') return { status: 'succeeded', ref: intent.id };
  if (intent.status === 'processing') return { status: 'processing', ref: intent.id };
  const url = intent.next_action?.redirect_to_url?.url;
  if (intent.status === 'requires_action' && url) return { status: 'needs_action', ref: intent.id, url };
  return { status: 'failed', ref: intent.id, reason: intent.last_payment_error?.message ?? 'The payment did not go through.' };
}

async function charge(input: ChargeInput): Promise<ChargeOutcome> {
  try {
    const intent = await stripe().paymentIntents.create(
      {
        amount: input.totalCents,
        currency: 'usd',
        customer: input.customerRef ?? undefined,
        payment_method: input.method.ref,
        allowed_payment_method_types: [input.method.kind === 'bank' ? 'us_bank_account' : 'card'],
        description: input.description,
        metadata: { paymentId: input.paymentId },
        confirm: true,
        ...(input.present ? { return_url: input.returnUrl } : { off_session: true }),
      },
      { idempotencyKey: input.key },
    );
    return outcomeOf(intent);
  } catch (error) {
    // A refused card is an answer, not a fault. Anything else (network, a bad key) is thrown: the
    // payment stays "created" and is sent again with the same key.
    if (error instanceof Stripe.errors.StripeCardError || error instanceof Stripe.errors.StripeInvalidRequestError) {
      return { status: 'failed', ref: error.payment_intent?.id ?? null, reason: error instanceof Stripe.errors.StripeCardError ? error.message : 'This account can’t be charged. Add it again or use another.' };
    }
    throw error;
  }
}

export const stripeProvider: RentProvider = {
  name: 'stripe',
  charge,
  async find({ paymentId, customerRef, since }) {
    const created = { gte: Math.floor(since.getTime() / 1000) - CLOCK_SLACK_SECONDS };
    for await (const intent of stripe().paymentIntents.list({ customer: customerRef ?? undefined, created, limit: 100 })) {
      if (intent.metadata.paymentId === paymentId) return intent.id;
    }
    return null;
  },
  async check(ref) {
    return outcomeOf(await stripe().paymentIntents.retrieve(ref));
  },
  async cancel(ref) {
    try {
      return (await stripe().paymentIntents.cancel(ref)).status === 'canceled';
    } catch (error) {
      if (error instanceof Stripe.errors.StripeInvalidRequestError) return false;
      throw error;
    }
  },
  async refund({ ref, cents, key }) {
    try {
      const refund = await stripe().refunds.create({ payment_intent: ref, amount: cents }, { idempotencyKey: key });
      return refund.status === 'failed' || refund.status === 'canceled' ? { ok: false, reason: 'The processor refused the refund.' } : { ok: true };
    } catch (error) {
      if (error instanceof Stripe.errors.StripeInvalidRequestError) return { ok: false, reason: error.message };
      // The same refund was asked before for another amount, and its answer was lost.
      if (error instanceof Stripe.errors.StripeIdempotencyError) return { ok: false, reason: 'a refund of a different amount was already started for this payment. Enter that amount, or look it up at Stripe first.' };
      throw error;
    }
  },
  async forget(methodRef) {
    await stripe().paymentMethods.detach(methodRef);
  },
};

/**
 * Checks the signature on a webhook and puts it in our words; null when it was not signed by Stripe
 * (or is older than five minutes: a replay).
 */
export function readEvent(payload: string, signature: string | null): ProviderEvent | null {
  const secret = process.env.STRIPE_RENT_WEBHOOK_SECRET;
  if (!secret || !signature) return null;
  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(payload, signature, secret);
  } catch {
    return null;
  }
  if (event.livemode) return null; // test mode only, whatever the secret says
  return normalize(event);
}

function normalize(event: Stripe.Event): ProviderEvent {
  const base = { id: event.id, rawType: event.type };
  const none: ProviderEvent = { ...base, kind: 'ignored', ref: null, paymentId: null, totalCents: null, reason: null };
  switch (event.type) {
    case 'payment_intent.succeeded':
      return { ...base, kind: 'succeeded', ref: event.data.object.id, paymentId: event.data.object.metadata.paymentId ?? null, totalCents: event.data.object.amount_received, reason: null };
    case 'payment_intent.payment_failed':
      return { ...base, kind: 'failed', ref: event.data.object.id, paymentId: event.data.object.metadata.paymentId ?? null, totalCents: event.data.object.amount, reason: event.data.object.last_payment_error?.message ?? null };
    // A bank payment returned after it succeeded, and a card chargeback, both arrive as a dispute
    // that takes the money back.
    case 'charge.dispute.funds_withdrawn':
      return { ...base, kind: 'returned', ref: idOf(event.data.object.payment_intent), paymentId: null, totalCents: event.data.object.amount, reason: event.data.object.reason.replace(/_/g, ' ') };
    default:
      return none;
  }
}
