import { describe, expect, it } from 'vitest';
import { payoutProblems, placeOf, type ItemFacts, type PaymentFacts, type PayoutFacts } from './payout-rules';

const payout = (changes: Partial<PayoutFacts> = {}): PayoutFacts => ({ amountCents: 179500, status: 'paid', automatic: true, arrivesOn: '2027-01-06', failureReason: null, bankSeenOn: null, bankAmountCents: null, ...changes });
const payment = (changes: Partial<PaymentFacts> = {}): PaymentFacts => ({ number: 'R-000001', amountCents: 180000, feeCents: 0, refundedCents: 0, status: 'succeeded', ...changes });
const item = (changes: Partial<ItemFacts> = {}): ItemFacts => ({ kind: 'payment', grossCents: 180000, netCents: 179500, payment: payment(), wentBack: false, ...changes });

describe('payoutProblems', () => {
  it('has nothing to say when the lines match the portal and add up', () => {
    expect(payoutProblems(payout(), [item()])).toEqual([]);
    expect(payoutProblems(payout({ amountCents: 179300 }), [item(), item({ kind: 'fee', grossCents: -200, netCents: -200, payment: null })])).toEqual([]);
  });
  it('notices lines that do not add up, and payouts nobody can check', () => {
    expect(payoutProblems(payout({ amountCents: 100 }), [item()])[0]).toContain('add up to $1,795.00, not $1.00');
    expect(payoutProblems(payout({ automatic: false }), [])[0]).toContain('by hand');
  });
  it('notices a payment that is not ours, has another amount, or is not shown as received', () => {
    expect(payoutProblems(payout(), [item({ payment: null })])[0]).toContain('not one of the portal’s');
    expect(payoutProblems(payout(), [item({ payment: payment({ feeCents: 100 }) })])[0]).toContain('the portal $1,801.00');
    expect(payoutProblems(payout(), [item({ payment: payment({ status: 'processing' }) })])[0]).toContain('does not show the payment as received');
  });
  it('notices money that went back at Stripe without the lease knowing', () => {
    const back = (kind: 'refund' | 'return', p: PaymentFacts) => payoutProblems(payout({ amountCents: -180000 }), [item({ kind, grossCents: -180000, netCents: -180000, payment: p })]);
    expect(back('refund', payment())[0]).toContain('refunded at Stripe, not here');
    expect(back('refund', payment({ refundedCents: 180000, status: 'refunded' }))).toEqual([]);
    expect(back('return', payment())[0]).toContain('still shows it as paid');
    expect(back('return', payment({ status: 'returned' }))).toEqual([]);
  });
  it('lets a failed payment that went out again pass, even in another payout, but not one that stayed', () => {
    const failed = payment({ status: 'failed' });
    expect(payoutProblems(payout(), [item({ payment: failed, wentBack: true })])).toEqual([]);
    expect(payoutProblems(payout({ amountCents: -180000 }), [item({ kind: 'return', grossCents: -180000, netCents: -180000, payment: failed, wentBack: true })])).toEqual([]);
    expect(payoutProblems(payout(), [item({ payment: failed })])[0]).toContain('does not show the payment as received');
  });
  it('compares with the bank, and explains a failed payout', () => {
    expect(payoutProblems(payout({ bankAmountCents: 179000 }), [item()])[0]).toContain('The bank shows $1,790.00');
    expect(payoutProblems(payout({ status: 'failed', failureReason: 'Account closed' }), [item()])[0]).toContain('Account closed');
  });
});

describe('placeOf', () => {
  const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;
  it('says when to look for it, and when it is late', () => {
    expect(placeOf(payout(), '2027-01-05', days)).toBe('on_the_way');
    expect(placeOf(payout(), '2027-01-06', days)).toBe('check');
    expect(placeOf(payout(), '2027-01-10', days)).toBe('late');
    expect(placeOf(payout({ bankSeenOn: '2027-01-07' }), '2027-01-10', days)).toBe('seen');
    expect(placeOf(payout({ status: 'failed' }), '2027-01-10', days)).toBe('failed');
  });
});
