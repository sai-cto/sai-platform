/**
 * A stand-in for Stripe, for tests: it remembers customers, PaymentIntents and refunds in memory
 * and behaves like Stripe's test cards. It never holds a card number: a "card" here is only what
 * Stripe itself would tell us about one (brand, last four, expiry, credit or debit).
 */
import type Stripe from 'stripe';
import { setStripeClient, type StripeLike } from '@/core/payments/stripe-gateway';

export type FakeCard = 'credit' | 'debit' | 'declined' | 'needs_3ds' | 'insufficient';

const CARDS: Record<FakeCard, { brand: string; last4: string; funding: string }> = {
  credit: { brand: 'visa', last4: '4242', funding: 'credit' },
  debit: { brand: 'visa', last4: '5556', funding: 'debit' },
  declined: { brand: 'visa', last4: '0002', funding: 'credit' },
  needs_3ds: { brand: 'visa', last4: '3184', funding: 'credit' },
  insufficient: { brand: 'visa', last4: '9995', funding: 'credit' },
};

type Intent = Stripe.PaymentIntent & { _card: FakeCard };

export function installFakeStripe() {
  let n = 0;
  const id = (prefix: string) => `${prefix}_fake${String((n += 1)).padStart(8, '0')}`;
  const tokens = new Map<string, FakeCard>();
  const methods = new Map<string, FakeCard>();
  const intents = new Map<string, Intent>();
  const byKey = new Map<string, () => Intent>();
  const refunds = new Map<string, { id: string; amount: number; status: string; metadata: Record<string, string>; reason: string | null }[]>();
  const calls: { op: string; params: unknown; options?: unknown }[] = [];

  const billing = { name: 'Parity Tester', email: null, phone: null, tax_id: null, address: { line1: '1 Test St', line2: null, city: 'Ithaca', state: 'NY', postal_code: '14850', country: 'US' } };
  const methodOf = (pm: string, card: FakeCard) =>
    ({ id: pm, object: 'payment_method', type: 'card', billing_details: billing, card: { ...CARDS[card], exp_month: 12, exp_year: 2034 } }) as unknown as Stripe.PaymentMethod;

  function cardError(code: string, declineCode: string | undefined, message: string, intent: Intent) {
    intent.status = 'requires_payment_method';
    intent.last_payment_error = { code, decline_code: declineCode, message, type: 'card_error' } as Stripe.PaymentIntent.LastPaymentError;
    return Object.assign(new Error(message), { type: 'StripeCardError', code, decline_code: declineCode, payment_intent: intent });
  }

  const fake: StripeLike = {
    confirmationTokens: {
      retrieve: async (tokenId) => {
        const card = tokens.get(tokenId);
        if (!card) throw new Error('No such confirmation token');
        return { id: tokenId, payment_method_preview: { type: 'card', billing_details: billing, card: { ...CARDS[card], exp_month: 12, exp_year: 2034 } } } as unknown as Stripe.ConfirmationToken;
      },
    },
    customers: {
      create: async (params, options) => {
        calls.push({ op: 'customers.create', params, options });
        return { id: id('cus') };
      },
    },
    paymentIntents: {
      create: async (params, options) => {
        calls.push({ op: 'paymentIntents.create', params, options });
        const key = options?.idempotencyKey ?? id('nokey');
        const replay = byKey.get(key);
        if (replay) return replay();
        const card = params.confirmation_token ? tokens.get(params.confirmation_token) : methods.get(params.payment_method ?? '');
        if (!card) throw Object.assign(new Error('No such payment method'), { type: 'StripeInvalidRequestError' });
        const pm = params.payment_method ?? id('pm');
        methods.set(pm, card);
        const intent = {
          id: id('pi'),
          object: 'payment_intent',
          amount: params.amount,
          currency: 'usd',
          status: 'succeeded',
          client_secret: null,
          customer: params.customer ?? null,
          metadata: (params.metadata ?? {}) as Record<string, string>,
          payment_method: methodOf(pm, card),
          last_payment_error: null,
          latest_charge: null,
          livemode: false,
          _card: card,
        } as unknown as Intent;
        intents.set(intent.id, intent);
        const answer = (): Intent => {
          if (card === 'declined') throw cardError('card_declined', 'generic_decline', 'Your card was declined.', intent);
          if (card === 'insufficient') throw cardError('card_declined', 'insufficient_funds', 'Your card has insufficient funds.', intent);
          if (card === 'needs_3ds' && params.off_session) throw cardError('authentication_required', 'authentication_required', 'Authentication required.', intent);
          return intent;
        };
        if (card === 'needs_3ds' && !params.off_session) {
          intent.status = 'requires_action';
          intent.client_secret = `${intent.id}_secret_fake`;
        }
        byKey.set(key, answer);
        return answer();
      },
      retrieve: async (intentId) => {
        const intent = intents.get(intentId);
        if (!intent) throw new Error('No such payment intent');
        return intent;
      },
    },
    paymentMethods: {
      retrieve: async (pm) => {
        const card = methods.get(pm);
        if (!card) throw new Error('No such payment method');
        return methodOf(pm, card);
      },
    },
    refunds: {
      create: async (params, options) => {
        calls.push({ op: 'refunds.create', params, options });
        const refund = { id: id('re'), amount: params.amount ?? 0, status: 'succeeded', metadata: (params.metadata ?? {}) as Record<string, string>, reason: null };
        const list = refunds.get(params.payment_intent ?? '') ?? [];
        refunds.set(params.payment_intent ?? '', [...list, refund]);
        return refund;
      },
    },
    charges: {
      retrieve: async (chargeId) => {
        const intentId = chargeId.replace(/^ch_/, 'pi_');
        const intent = intents.get(intentId);
        return { id: chargeId, payment_intent: intentId, metadata: intent?.metadata ?? {}, refunds: { data: refunds.get(intentId) ?? [] } } as unknown as Stripe.Charge;
      },
    },
    webhooks: {
      constructEvent: (payload, header) => {
        if (header !== 'valid-signature') throw new Error('No signatures found matching the expected signature for payload');
        return JSON.parse(payload) as Stripe.Event;
      },
    },
  };
  setStripeClient(fake);

  return {
    calls,
    intents,
    /** What the browser gets from Stripe's form after the customer types a card. */
    token(card: FakeCard): string {
      const tokenId = `ctoken_fake${String((n += 1)).padStart(8, '0')}`;
      tokens.set(tokenId, card);
      return tokenId;
    },
    /** The customer passes (or fails) the bank's 3-D Secure step. */
    finish3ds(intentId: string, approved: boolean) {
      const intent = intents.get(intentId)!;
      intent.client_secret = null;
      if (approved) intent.status = 'succeeded';
      else {
        intent.status = 'requires_payment_method';
        intent.last_payment_error = { code: 'payment_intent_authentication_failure', message: 'Authentication failed.', type: 'card_error' } as Stripe.PaymentIntent.LastPaymentError;
      }
    },
    /** A refund made in the Stripe dashboard (not through us). */
    dashboardRefund(intentId: string, amount: number) {
      const refund = { id: id('re'), amount, status: 'succeeded', metadata: {}, reason: 'requested_by_customer' };
      refunds.set(intentId, [...(refunds.get(intentId) ?? []), refund]);
      return refund;
    },
    /** A webhook delivery as Stripe would POST it. */
    event(type: string, object: Record<string, unknown>, eventId = id('evt')) {
      return JSON.stringify({ id: eventId, type, livemode: false, data: { object } });
    },
    uninstall() {
      setStripeClient(undefined);
    },
  };
}
