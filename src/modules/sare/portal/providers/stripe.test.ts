import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeMethod, finishedSetup, readEvent as read, setStripeForTests, stripeKey, stripeProvider as provider } from './stripe';
import type { ChargeInput } from './types';

const SECRET = 'a-made-up-signing-secret';
const stripeProvider = provider('sandbox');
const readEvent = (payload: string, header: string | null) => read(payload, header)?.event ?? null;
const signed = (body: object, secret = SECRET, timestamp = Math.floor(Date.now() / 1000)) => {
  const payload = JSON.stringify(body);
  return { payload, header: Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp }) };
};
const event = (type: string, object: object, more: object = {}) => ({ id: 'evt_1', object: 'event', type, livemode: false, data: { object }, ...more });
const paid = event('payment_intent.succeeded', { id: 'pi_1', amount_received: 185000, metadata: { paymentId: 'p1' } });

const input: ChargeInput = { paymentId: 'p1', key: 'rent:p1', totalCents: 185000, method: { ref: 'pm_1', kind: 'bank' }, customerRef: 'cus_1', description: 'Rent', present: true, returnUrl: 'https://portal.example.com/resident' };
const withIntents = (paymentIntents: object) => setStripeForTests({ paymentIntents } as unknown as Stripe);

beforeEach(() => vi.stubEnv('STRIPE_RENT_WEBHOOK_SECRET', SECRET));
afterEach(() => {
  setStripeForTests(undefined);
  vi.unstubAllEnvs();
});

describe('keys', () => {
  const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;
  const key = (kind: string) => ['sk', kind, 'x'].join('_');
  it('takes only a test key for test data, and only a live key for real residents', () => {
    expect(stripeKey('sandbox', env({ STRIPE_RENT_SECRET_KEY: key('test') }))).toBe(key('test'));
    expect(stripeKey('live', env({ STRIPE_RENT_LIVE_SECRET_KEY: key('live') }))).toBe(key('live'));
    expect(() => stripeKey('sandbox', env({ STRIPE_RENT_SECRET_KEY: key('live') }))).toThrow('not a Stripe TEST key');
    expect(() => stripeKey('live', env({ STRIPE_RENT_LIVE_SECRET_KEY: key('test') }))).toThrow('not a Stripe LIVE key');
    expect(() => stripeKey('live', env({ STRIPE_RENT_SECRET_KEY: key('test') }))).toThrow('not connected');
  });
});

describe('webhook events', () => {
  it('reads an event signed with our secret', () => {
    const { payload, header } = signed(paid);
    expect(readEvent(payload, header)).toMatchObject({ id: 'evt_1', kind: 'succeeded', ref: 'pi_1', paymentId: 'p1', totalCents: 185000 });
  });

  it('refuses a missing, forged or replayed signature, and a body changed after signing', () => {
    const { payload, header } = signed(paid);
    expect(readEvent(payload, null)).toBeNull();
    expect(readEvent(payload, signed(paid, 'another-secret').header)).toBeNull();
    expect(readEvent(payload, signed(paid, SECRET, Math.floor(Date.now() / 1000) - 3600).header)).toBeNull();
    expect(readEvent(payload.replace('185000', '1'), header)).toBeNull();
  });

  it('keeps live and test events apart, each with its own secret', () => {
    vi.stubEnv('STRIPE_RENT_LIVE_WEBHOOK_SECRET', 'another-made-up-secret');
    const live = signed({ ...paid, livemode: true }, 'another-made-up-secret');
    expect(read(live.payload, live.header)?.environment).toBe('live');
    const test = signed(paid);
    expect(read(test.payload, test.header)?.environment).toBe('sandbox');
    const mixed = signed(paid, 'another-made-up-secret');
    expect(read(mixed.payload, mixed.header)).toBeNull();
  });

  it('refuses everything while no secret is set, and live events signed with the test secret', () => {
    const live = signed({ ...paid, livemode: true });
    expect(readEvent(live.payload, live.header)).toBeNull();
    vi.stubEnv('STRIPE_RENT_WEBHOOK_SECRET', '');
    const { payload, header } = signed(paid);
    expect(readEvent(payload, header)).toBeNull();
  });

  it('puts failures, returned bank payments and everything else in our words', () => {
    const readIt = (e: object) => {
      const { payload, header } = signed(e);
      return readEvent(payload, header);
    };
    expect(readIt(event('payment_intent.payment_failed', { id: 'pi_1', amount: 185000, metadata: {}, last_payment_error: { message: 'No such account' } }))).toMatchObject({ kind: 'failed', reason: 'No such account', paymentId: null });
    expect(readIt(event('charge.dispute.funds_withdrawn', { payment_intent: 'pi_1', amount: 185000, reason: 'insufficient_funds' }))).toMatchObject({ kind: 'returned', ref: 'pi_1', reason: 'insufficient funds' });
    expect(readIt(event('customer.created', { id: 'cus_1' }))).toMatchObject({ kind: 'ignored' });
  });
});

describe('charging', () => {
  it('sends the payment once per key, for the exact total', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'pi_1', status: 'processing' });
    withIntents({ create });
    expect(await stripeProvider.charge(input)).toEqual({ status: 'processing', ref: 'pi_1' });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ amount: 185000, currency: 'usd', confirm: true, return_url: input.returnUrl, metadata: { paymentId: 'p1' } }), { idempotencyKey: 'rent:p1' });
  });

  it('charges autopay without the resident there', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'pi_1', status: 'succeeded' });
    withIntents({ create });
    await stripeProvider.charge({ ...input, present: false });
    expect(create.mock.calls[0][0]).toMatchObject({ off_session: true });
    expect(create.mock.calls[0][0]).not.toHaveProperty('return_url');
  });

  it('passes on the bank’s own confirmation page', async () => {
    withIntents({ create: vi.fn().mockResolvedValue({ id: 'pi_1', status: 'requires_action', next_action: { redirect_to_url: { url: 'https://bank.example.com' } } }) });
    expect(await stripeProvider.charge(input)).toEqual({ status: 'needs_action', ref: 'pi_1', url: 'https://bank.example.com' });
  });

  it('finds an earlier charge by our own id', async () => {
    const list = vi.fn(() => (async function* () { yield { id: 'pi_0', metadata: {} }; yield { id: 'pi_1', metadata: { paymentId: 'p1' } }; })());
    withIntents({ list });
    const since = new Date('2026-12-01T12:00:00Z');
    expect(await stripeProvider.find({ paymentId: 'p1', customerRef: 'cus_1', since })).toBe('pi_1');
    expect(await stripeProvider.find({ paymentId: 'p2', customerRef: 'cus_1', since })).toBeNull();
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ customer: 'cus_1', created: { gte: since.getTime() / 1000 - 300 } }));
  });

  it('a declined card is an answer; a network fault is thrown, so the payment is tried again', async () => {
    withIntents({ create: vi.fn().mockRejectedValue(new Stripe.errors.StripeCardError({ message: 'Your card was declined.', type: 'card_error' } as never)) });
    expect(await stripeProvider.charge(input)).toMatchObject({ status: 'failed', reason: 'Your card was declined.' });
    withIntents({ create: vi.fn().mockRejectedValue(new Stripe.errors.StripeConnectionError({ message: 'offline', type: 'api_error' } as never)) });
    await expect(stripeProvider.charge(input)).rejects.toThrow('offline');
  });
});

describe('real money', () => {
  it('is never charged while the switch is off, even with a live key in place', async () => {
    const create = vi.fn();
    setStripeForTests({ paymentIntents: { create } } as unknown as Stripe, 'live');
    vi.stubEnv('RENT_PAYMENTS_LIVE', '');
    expect(await provider('live').charge(input)).toMatchObject({ status: 'failed', ref: null });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('saved accounts', () => {
  const card = (funding: string) => describeMethod({ id: 'pm_1', type: 'card', card: { brand: 'visa', last4: '4242', funding, exp_month: 1, exp_year: 2030 } } as never);

  it('treats only a certain credit card as one that may carry a fee', () => {
    expect(card('credit').kind).toBe('credit');
    for (const funding of ['debit', 'prepaid', 'unknown']) expect(card(funding).kind).toBe('debit');
  });

  it('keeps the bank’s name and last four digits, and nothing more', () => {
    expect(describeMethod({ id: 'pm_2', type: 'us_bank_account', us_bank_account: { bank_name: 'Example Bank', last4: '6789' } } as never)).toEqual({ methodRef: 'pm_2', kind: 'bank', label: 'Example Bank', last4: '6789', expMonth: null, expYear: null });
    expect(() => describeMethod({ id: 'pm_3', type: 'link' } as never)).toThrow('can’t be used');
  });

  it('takes an account from the setup page only when the setup finished', async () => {
    const retrieve = vi.fn().mockResolvedValue({ customer: 'cus_1', setup_intent: { status: 'requires_action', payment_method: { id: 'pm_1' } } });
    setStripeForTests({ checkout: { sessions: { retrieve } } } as unknown as Stripe);
    expect(await finishedSetup('sandbox', 'cs_test_1')).toEqual({ customerRef: 'cus_1', method: null });
    expect(await finishedSetup('sandbox', 'cs_live_1')).toEqual({ customerRef: null, method: null });
  });
});
