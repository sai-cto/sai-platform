/**
 * The BRSS Stripe adapter's own safety checks, without the network: test keys only, webhook
 * events must be signed with our secret and come from test mode.
 */
import Stripe from 'stripe';
import { afterEach, describe, expect, it } from 'vitest';
import { assertTestKey, isTestKey, normalizeCardEvent, readCardEvent } from './stripe';

const SECRET = ['whsec', 'unittestsecret'].join('_');
const saved = process.env.BRSS_STRIPE_WEBHOOK_SECRET;
afterEach(() => {
  if (saved === undefined) delete process.env.BRSS_STRIPE_WEBHOOK_SECRET;
  else process.env.BRSS_STRIPE_WEBHOOK_SECRET = saved;
});

function signed(event: object, secret = SECRET) {
  const payload = JSON.stringify(event);
  return { payload, signature: Stripe.webhooks.generateTestHeaderString({ payload, secret }) };
}

const paid = (livemode = false) => ({
  id: 'evt_1',
  type: 'checkout.session.completed',
  livemode,
  data: { object: { id: 'cs_1', object: 'checkout.session', metadata: { brssAttemptId: 'a1' }, payment_intent: 'pi_1' } },
});

describe('BRSS Stripe adapter', () => {
  it('takes test keys only', () => {
    expect(isTestKey(['sk', 'test', 'abc'].join('_'))).toBe(true);
    expect(isTestKey(['rk', 'test', 'abc'].join('_'))).toBe(true);
    expect(isTestKey(['sk', 'live', 'abc'].join('_'))).toBe(false);
    expect(isTestKey(undefined)).toBe(false);
    expect(() => assertTestKey(['sk', 'live', 'abc'].join('_'))).toThrow();
    expect(() => assertTestKey(undefined)).toThrow();
  });

  it('reads a webhook event only when it is signed with our secret and from test mode', () => {
    process.env.BRSS_STRIPE_WEBHOOK_SECRET = SECRET;
    const ok = signed(paid());
    expect(readCardEvent(ok.payload, ok.signature)).toMatchObject({ kind: 'attempt', attemptId: 'a1', ref: 'pi_1' });
    expect(readCardEvent(ok.payload, null)).toBeNull();
    const forged = signed(paid(), ['whsec', 'someoneelse'].join('_'));
    expect(readCardEvent(forged.payload, forged.signature)).toBeNull();
    expect(readCardEvent(ok.payload.replace('pi_1', 'pi_2'), ok.signature)).toBeNull(); // changed on the way
    const live = signed(paid(true));
    expect(readCardEvent(live.payload, live.signature)).toBeNull();
    delete process.env.BRSS_STRIPE_WEBHOOK_SECRET;
    expect(readCardEvent(ok.payload, ok.signature)).toBeNull(); // no secret set: nothing is trusted
  });

  it('turns refunds and disputes into what the app needs, and ignores the rest', () => {
    const refund = normalizeCardEvent({ id: 'evt_2', type: 'charge.refunded', data: { object: { payment_intent: 'pi_1', amount_refunded: 500 } } } as never);
    expect(refund).toMatchObject({ kind: 'refunded', ref: 'pi_1', cents: 500 });
    const dispute = normalizeCardEvent({ id: 'evt_3', type: 'charge.dispute.created', data: { object: { payment_intent: 'pi_1', amount: 900, reason: 'product_not_received' } } } as never);
    expect(dispute).toMatchObject({ kind: 'disputed', cents: 900, reason: 'product not received' });
    expect(normalizeCardEvent({ id: 'evt_4', type: 'customer.created', data: { object: {} } } as never).kind).toBe('ignored');
  });
});
