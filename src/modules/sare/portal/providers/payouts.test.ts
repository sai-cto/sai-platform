import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { readItem } from './payouts';

const txn = (type: string, amount: number, source: object | string | null) => readItem({ id: 'txn_1', type, amount, fee: 0, net: amount, description: null, source } as unknown as Stripe.BalanceTransaction);
const about = (object: string) => ({ object, payment_intent: 'pi_1' });

describe('reading a line of a payout', () => {
  it('names what it is and which payment it is about', () => {
    expect(txn('charge', 100, about('charge'))).toMatchObject({ kind: 'payment', paymentRef: 'pi_1' });
    expect(txn('payment', 100, { object: 'charge', payment_intent: { id: 'pi_2' } })).toMatchObject({ kind: 'payment', paymentRef: 'pi_2' });
    expect(txn('payment_refund', -100, about('refund'))).toMatchObject({ kind: 'refund', paymentRef: 'pi_1' });
    expect(txn('payment_failure_refund', -100, about('refund')).kind).toBe('return');
    expect(txn('stripe_fee', -2, null)).toMatchObject({ kind: 'fee', paymentRef: null });
  });
  it('takes a dispute as money taken back, and a won one as something else', () => {
    expect(txn('adjustment', -100, about('dispute')).kind).toBe('return');
    expect(txn('adjustment', 100, about('dispute')).kind).toBe('other');
    expect(txn('refund_failure', 100, about('refund')).kind).toBe('other');
  });
});
