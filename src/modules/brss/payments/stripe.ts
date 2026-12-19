/**
 * Stripe for BRSS. Two separate clients that can never be mixed up: the TEST one refuses anything
 * but a test key, so it cannot move real money; the LIVE one refuses anything but a live key, and
 * index.ts lets it run only on live data with the owner's switch on. Cards are typed on Stripe's own
 * page (Checkout) or in Stripe's own fields on the website; what comes back is a reference and the
 * brand, last four digits and expiry.
 *
 * The keys come from the server's environment, never the repository or the database:
 *   BRSS_STRIPE_SECRET_KEY, BRSS_STRIPE_WEBHOOK_SECRET             test mode, /api/public/hooks/brss/card-events
 *   BRSS_STRIPE_LIVE_SECRET_KEY, BRSS_STRIPE_LIVE_WEBHOOK_SECRET   live mode, …/card-events-live
 * On AWS they come from Secrets Manager (sai/console/brss-stripe-*, docs/aws.md).
 */
import Stripe from 'stripe';
import { ValidationError } from '@/core/errors';
import type { CardEvent, CardOnFile, CardProcessor, ChargeOutcome, CheckoutState } from './types';

const CLOCK_SLACK_SECONDS = 300;
const TEST_KEY = /^(sk|rk)_test_/;
/** Stripe keeps a Checkout page open at least 30 minutes; a little over that. */
const CHECKOUT_MINUTES = 35;

export function isTestKey(key: string | undefined): boolean {
  return !!key && TEST_KEY.test(key);
}

export function assertTestKey(key: string | undefined): string {
  if (!key) throw new ValidationError('Card payments are not set up yet: BRSS_STRIPE_SECRET_KEY is missing.');
  if (!TEST_KEY.test(key)) throw new Error('Refusing to start: BRSS_STRIPE_SECRET_KEY is not a Stripe TEST key. Live payments need the owner’s approval first.');
  return key;
}

const LIVE_KEY = /^(sk|rk)_live_/;

export function isLiveKey(key: string | undefined): boolean {
  return !!key && LIVE_KEY.test(key);
}

export function assertLiveKey(key: string | undefined): string {
  if (!key || !LIVE_KEY.test(key)) throw new Error('Refusing to start: BRSS_STRIPE_LIVE_SECRET_KEY is not a Stripe LIVE key.');
  return key;
}

type StripeMode = 'test' | 'live';
const clients: Partial<Record<StripeMode, Stripe>> = {};

function clientFor(mode: StripeMode): Stripe {
  // STRIPE_API_HOST points at stripe-mock in tests ("localhost:12111").
  const host = process.env.STRIPE_API_HOST;
  const [hostname, port] = (host ?? '').split(':');
  const key = mode === 'live' ? assertLiveKey(process.env.BRSS_STRIPE_LIVE_SECRET_KEY) : assertTestKey(process.env.BRSS_STRIPE_SECRET_KEY);
  return new Stripe(key, host ? { host: hostname, port: Number(port), protocol: 'http', maxNetworkRetries: 1 } : { maxNetworkRetries: 2, timeout: 20_000 });
}

/** Tests pass a fake; `undefined` goes back to the real client. */
export function setStripeForTests(fake: Stripe | undefined, mode: StripeMode = 'test'): void {
  clients[mode] = fake;
}

const idOf = (value: string | { id: string } | null | undefined): string | null => (typeof value === 'string' ? value : (value?.id ?? null));
const brandName = (brand: string) => (brand === 'amex' ? 'American Express' : brand.charAt(0).toUpperCase() + brand.slice(1));

export function describeCard(method: Stripe.PaymentMethod | null | undefined): CardOnFile | null {
  if (!method || method.type !== 'card' || !method.card) return null;
  return { methodRef: method.id, brand: brandName(method.card.brand), last4: method.card.last4, expMonth: method.card.exp_month, expYear: method.card.exp_year };
}

/** What the bank said about the security code and the billing address, in Salesforce's words. */
function failedCheck(checks: Stripe.PaymentMethod.Card.Checks | null | undefined): string | null {
  if (checks?.cvc_check === 'fail') return 'Your card’s security code (CVC) is incorrect. Nothing was charged. Please check the card details and try again.';
  if (checks?.address_postal_code_check === 'fail') return 'Your card’s bank says the billing zip or postcode does not match the card. Nothing was charged. Please check the billing address and try again.';
  if (checks?.address_line1_check === 'fail') return 'Your card’s bank says the billing address does not match the card. Nothing was charged. Please check the billing address and try again.';
  return null;
}

function outcomeOf(intent: Stripe.PaymentIntent): ChargeOutcome {
  const method = typeof intent.payment_method === 'object' ? intent.payment_method : null;
  if (intent.status === 'succeeded') return { status: 'succeeded', ref: intent.id, amountCents: intent.amount_received, card: describeCard(method) };
  if (intent.status === 'processing') return { status: 'processing', ref: intent.id };
  // A saved card whose bank wants the customer to confirm cannot be charged without them.
  if (intent.status === 'requires_action') return { status: 'failed', ref: intent.id, reason: 'The card’s bank wants the customer to confirm this payment. Take it with “New card” while they are there.' };
  return { status: 'failed', ref: intent.id, reason: intent.last_payment_error?.message ?? 'The card was not charged.' };
}

async function refused<T>(fn: () => Promise<T>, onRefusal: (error: Stripe.errors.StripeError) => T): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    // A refused card is an answer, not a fault. Anything else (network, a bad key) is thrown: the
    // attempt stays "created" and is looked up again later with the same key.
    if (error instanceof Stripe.errors.StripeCardError || error instanceof Stripe.errors.StripeInvalidRequestError) return onRefusal(error);
    throw error;
  }
}

function makeProcessor(mode: StripeMode): CardProcessor {
  const stripe = () => (clients[mode] ??= clientFor(mode));
  return {
    name: 'stripe',

    async createCustomer({ customerId, name, email }) {
      const customer = await stripe().customers.create({ name, email: email ?? undefined, metadata: { brssCustomerId: customerId } }, { idempotencyKey: `brss-customer:${customerId}` });
      return customer.id;
    },

    async startCheckout(input) {
      const session = await stripe().checkout.sessions.create(
        {
          mode: 'payment',
          customer: input.customerRef,
          allowed_payment_method_types: ['card'],
          line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: input.amountCents, product_data: { name: input.description } } }],
          payment_intent_data: { description: input.description, metadata: { brssAttemptId: input.attemptId }, ...(input.saveCard ? { setup_future_usage: 'off_session' as const } : {}) },
          metadata: { brssAttemptId: input.attemptId },
          expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60,
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
        },
        { idempotencyKey: `brss-checkout:${input.attemptId}` },
      );
      if (!session.url) throw new Error('Stripe returned no page to send the customer to.');
      return { ref: session.id, url: session.url };
    },

    async startCardSetup(input) {
      const session = await stripe().checkout.sessions.create({ mode: 'setup', customer: input.customerRef, currency: 'usd', allowed_payment_method_types: ['card'], metadata: { brssAttemptId: input.attemptId }, expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60, success_url: input.successUrl, cancel_url: input.cancelUrl }, { idempotencyKey: `brss-setup:${input.attemptId}` });
      if (!session.url) throw new Error('Stripe returned no page to send the customer to.');
      return { ref: session.id, url: session.url };
    },

    async startTypedCard({ customerRef }) {
      const intent = await stripe().setupIntents.create({ customer: customerRef, usage: 'off_session', allowed_payment_method_types: ['card'], metadata: { source: 'brss-website' } });
      if (!intent.client_secret) throw new Error('Stripe returned no secret for the card form.');
      return { ref: intent.id, clientSecret: intent.client_secret };
    },

    async readTypedCard({ ref, customerRef }) {
      const missing = { ok: false as const, reason: 'That card could not be found. Please enter it again.' };
      const intent = await refused(
        async () => stripe().setupIntents.retrieve(ref, { expand: ['payment_method'] }),
        () => null,
      );
      // Never a card somebody else typed: the reference comes from the browser.
      if (!intent || idOf(intent.customer) !== customerRef) return missing;
      const method = typeof intent.payment_method === 'object' ? intent.payment_method : null;
      const card = describeCard(method);
      if (intent.status !== 'succeeded' || !method || !card) return { ok: false, reason: intent.last_setup_error?.message ?? 'The card was not accepted.' };
      const problem = failedCheck(method.card?.checks);
      if (!problem) return { ok: true, card };
      await this.forget(method.id);
      return { ok: false, reason: problem };
    },

    async readCheckout(ref): Promise<CheckoutState> {
      const session = await stripe().checkout.sessions.retrieve(ref, { expand: ['payment_intent.payment_method', 'setup_intent.payment_method'] });
      if (session.status === 'expired') return { state: 'expired' };
      if (session.status !== 'complete') return { state: 'open', url: session.url };
      if (session.mode === 'setup') {
        const intent = typeof session.setup_intent === 'object' ? session.setup_intent : null;
        const method = intent?.status === 'succeeded' && typeof intent.payment_method === 'object' ? intent.payment_method : null;
        return { state: 'saved', card: describeCard(method) };
      }
      const intent = typeof session.payment_intent === 'object' ? session.payment_intent : null;
      if (!intent) return { state: 'complete', outcome: { status: 'failed', ref: idOf(session.payment_intent), reason: 'Stripe has no payment for this page.' } };
      return { state: 'complete', outcome: outcomeOf(intent) };
    },

    async expireCheckout(ref) {
      return refused(
        async () => (await stripe().checkout.sessions.expire(ref)).status === 'expired',
        () => false,
      );
    },

    async chargeSaved(input) {
      return refused(
        async () =>
          outcomeOf(
            await stripe().paymentIntents.create(
              {
                amount: input.amountCents,
                currency: 'usd',
                customer: input.customerRef,
                payment_method: input.methodRef,
                allowed_payment_method_types: ['card'],
                description: input.description,
                metadata: { brssAttemptId: input.attemptId },
                confirm: true,
                off_session: true,
                expand: ['payment_method'],
              },
              { idempotencyKey: input.key },
            ),
          ),
        (error) => ({ status: 'failed', ref: error.payment_intent?.id ?? null, reason: error instanceof Stripe.errors.StripeCardError ? error.message : 'This card can’t be charged. Save it again or use another.' }),
      );
    },

    async find({ attemptId, customerRef, since }) {
      const created = { gte: Math.floor(since.getTime() / 1000) - CLOCK_SLACK_SECONDS };
      for await (const intent of stripe().paymentIntents.list({ customer: customerRef, created, limit: 100, expand: ['data.payment_method'] })) {
        if (intent.metadata.brssAttemptId === attemptId) return outcomeOf(intent);
      }
      return null;
    },

    async refund({ ref, cents, key }) {
      try {
        const refund = await stripe().refunds.create({ payment_intent: ref, amount: cents, metadata: { source: 'brss-console' } }, { idempotencyKey: key });
        return refund.status === 'failed' || refund.status === 'canceled' ? { ok: false, reason: 'Stripe refused the refund.' } : { ok: true };
      } catch (error) {
        if (error instanceof Stripe.errors.StripeInvalidRequestError) return { ok: false, reason: error.message };
        // The same refund was asked before for another amount, and its answer was lost.
        if (error instanceof Stripe.errors.StripeIdempotencyError) return { ok: false, reason: 'a refund of a different amount was already started for this payment. Look it up at Stripe first.' };
        throw error;
      }
    },

    async forget(methodRef) {
      await refused(
        async () => void (await stripe().paymentMethods.detach(methodRef)),
        () => undefined,
      );
    },
  };
}

/** For the console's Test mode: Stripe's test mode, pretend money. */
export const stripeProcessor: CardProcessor = makeProcessor('test');
/** For live data, real money: only through index.ts, behind the owner's switch. */
export const liveStripeProcessor: CardProcessor = makeProcessor('live');

/**
 * Checks the signature on a webhook and puts it in our words; null when Stripe did not sign it,
 * it is older than five minutes (a replay), or it comes from the other mode (a live event never
 * reaches test data, nor the other way round).
 */
export function readCardEvent(payload: string, signature: string | null, mode: StripeMode = 'test'): CardEvent | null {
  const secret = mode === 'live' ? process.env.BRSS_STRIPE_LIVE_WEBHOOK_SECRET : process.env.BRSS_STRIPE_WEBHOOK_SECRET;
  if (!secret || !signature) return null;
  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(payload, signature, secret);
  } catch {
    return null;
  }
  if (event.livemode !== (mode === 'live')) return null;
  return normalizeCardEvent(event);
}

export function normalizeCardEvent(event: Stripe.Event): CardEvent {
  const base = { id: event.id, type: event.type, attemptId: null, ref: null, cents: null, reason: null };
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
    case 'checkout.session.async_payment_failed':
    case 'checkout.session.expired':
      return { ...base, kind: 'attempt', attemptId: event.data.object.metadata?.brssAttemptId ?? null, ref: idOf(event.data.object.payment_intent) };
    case 'payment_intent.succeeded':
    case 'payment_intent.payment_failed':
    case 'payment_intent.canceled':
      return { ...base, kind: 'attempt', attemptId: event.data.object.metadata?.brssAttemptId ?? null, ref: event.data.object.id };
    case 'charge.refunded':
      return { ...base, kind: 'refunded', ref: idOf(event.data.object.payment_intent), cents: event.data.object.amount_refunded };
    case 'charge.dispute.created':
      return { ...base, kind: 'disputed', ref: idOf(event.data.object.payment_intent), cents: event.data.object.amount, reason: event.data.object.reason.replace(/_/g, ' ') };
    default:
      return { ...base, kind: 'ignored' };
  }
}
