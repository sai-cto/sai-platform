/**
 * Stripe. Test data uses the test key and real residents the live key, each from its own setting, and
 * a key of the wrong kind is refused: test data can never move real money, and real rent is never
 * "paid" with test money. Charging real money also needs livePaymentsOn() (config.ts).
 *
 * Bank accounts and cards are typed or picked on Stripe's own page (Checkout in setup mode, with
 * Stripe Financial Connections for the bank sign-in), so no account or card number ever reaches our
 * server: what comes back is a token and the last four digits.
 */
import Stripe from 'stripe';
import { ValidationError } from '@/core/errors';
import type { Environment } from '@/core/tenancy/context';
import { LIVE_KEY, livePaymentsOn } from '../config';
import type { MethodKind } from '../schema';
import type { ChargeInput, ChargeOutcome, ProviderEvent, RentProvider, SavedMethod } from './types';

const CLOCK_SLACK_SECONDS = 300;
const TEST_KEY = /^(sk|rk)_test_/;
const KEYS = {
  sandbox: { name: 'STRIPE_RENT_SECRET_KEY', form: TEST_KEY, kind: 'TEST', webhook: 'STRIPE_RENT_WEBHOOK_SECRET' },
  live: { name: 'STRIPE_RENT_LIVE_SECRET_KEY', form: LIVE_KEY, kind: 'LIVE', webhook: 'STRIPE_RENT_LIVE_WEBHOOK_SECRET' },
} as const;

export function stripeKey(environment: Environment, env: NodeJS.ProcessEnv = process.env): string {
  const { name, form, kind } = KEYS[environment];
  const key = env[name];
  if (!key) throw new ValidationError(`Stripe is not connected yet: ${name} is missing.`);
  if (!form.test(key)) throw new Error(`Refusing to start: ${name} is not a Stripe ${kind} key.`);
  return key;
}

const clients = new Map<Environment, Stripe>();

export function stripeFor(environment: Environment): Stripe {
  const made = clients.get(environment);
  if (made) return made;
  // STRIPE_API_HOST points test mode at stripe-mock in tests ("localhost:12111"). Never the live key.
  const [host, port] = (environment === 'sandbox' ? (process.env.STRIPE_API_HOST ?? '') : '').split(':');
  const client = new Stripe(stripeKey(environment), host ? { host, port: Number(port), protocol: 'http', maxNetworkRetries: 1 } : { maxNetworkRetries: 2, timeout: 20_000 });
  clients.set(environment, client);
  return client;
}

/** Tests pass a fake; `undefined` goes back to the real client. */
export function setStripeForTests(fake: Stripe | undefined, environment: Environment = 'sandbox'): void {
  if (fake) clients.set(environment, fake);
  else clients.clear();
}

export const idOf = (value: string | { id: string } | null | undefined): string | null => (typeof value === 'string' ? value : (value?.id ?? null));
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

export async function createCustomer(environment: Environment, input: { name: string; email: string; accountId: string }): Promise<string> {
  const customer = await stripeFor(environment).customers.create({ name: input.name, email: input.email, metadata: { accountId: input.accountId } }, { idempotencyKey: `resident-customer:${input.accountId}` });
  return customer.id;
}

/** Stripe's own page for adding a bank account or card. Nothing is charged there. */
export async function methodSetupUrl(environment: Environment, input: { customerRef: string; cards: boolean; returnUrl: string; cancelUrl: string }): Promise<string> {
  const session = await stripeFor(environment).checkout.sessions.create({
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
export async function finishedSetup(environment: Environment, sessionId: string): Promise<SetupResult> {
  if (!sessionId.startsWith(environment === 'live' ? 'cs_live_' : 'cs_test_')) return { customerRef: null, method: null };
  const session = await stripeFor(environment).checkout.sessions.retrieve(sessionId, { expand: ['setup_intent.payment_method'] });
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

async function charge(environment: Environment, input: ChargeInput): Promise<ChargeOutcome> {
  // Switched off after the payment was written down but before it was sent. It ends here, so that it
  // is not sent by surprise the day payments are switched on again.
  if (environment === 'live' && !livePaymentsOn()) return { status: 'failed', ref: null, reason: 'Online payments were switched off before it was sent.' };
  try {
    const intent = await stripeFor(environment).paymentIntents.create(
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

export const stripeProvider = (environment: Environment): RentProvider => ({
  name: 'stripe',
  charge: (input) => charge(environment, input),
  async find({ paymentId, customerRef, since }) {
    const created = { gte: Math.floor(since.getTime() / 1000) - CLOCK_SLACK_SECONDS };
    for await (const intent of stripeFor(environment).paymentIntents.list({ customer: customerRef ?? undefined, created, limit: 100 })) {
      if (intent.metadata.paymentId === paymentId) return intent.id;
    }
    return null;
  },
  async check(ref) {
    return outcomeOf(await stripeFor(environment).paymentIntents.retrieve(ref));
  },
  async cancel(ref) {
    try {
      return (await stripeFor(environment).paymentIntents.cancel(ref)).status === 'canceled';
    } catch (error) {
      if (error instanceof Stripe.errors.StripeInvalidRequestError) return false;
      throw error;
    }
  },
  async refund({ ref, cents, key }) {
    try {
      const refund = await stripeFor(environment).refunds.create({ payment_intent: ref, amount: cents }, { idempotencyKey: key });
      return refund.status === 'failed' || refund.status === 'canceled' ? { ok: false, reason: 'The processor refused the refund.' } : { ok: true };
    } catch (error) {
      if (error instanceof Stripe.errors.StripeInvalidRequestError) return { ok: false, reason: error.message };
      // The same refund was asked before for another amount, and its answer was lost.
      if (error instanceof Stripe.errors.StripeIdempotencyError) return { ok: false, reason: 'a refund of a different amount was already started for this payment. Enter that amount, or look it up at Stripe first.' };
      throw error;
    }
  },
  async forget(methodRef) {
    await stripeFor(environment).paymentMethods.detach(methodRef);
  },
});

/**
 * Checks the signature on a webhook and puts it in our words, with the data it is about: real or test.
 * Null when Stripe did not sign it, when it is older than five minutes (a replay), or when a live event
 * comes with the test secret or the other way round.
 */
export function readEvent(payload: string, signature: string | null): { environment: Environment; event: ProviderEvent } | null {
  if (!signature) return null;
  for (const environment of ['live', 'sandbox'] as const) {
    const secret = process.env[KEYS[environment].webhook];
    if (!secret) continue;
    try {
      const event = Stripe.webhooks.constructEvent(payload, signature, secret);
      return event.livemode === (environment === 'live') ? { environment, event: normalize(event) } : null;
    } catch {
      continue; // signed with the other secret, or not by Stripe
    }
  }
  return null;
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
