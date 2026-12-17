import { describe, expect, it } from 'vitest';
import { allocate, cardRuleText, netCredits, processingFee, type FeeRules, type OpenCharge } from './money-rules';

const charge = (id: string, day: string, amountCents: number, paidCents = 0): OpenCharge => ({ id, day, amountCents, paidCents });
const RULES: FeeRules = { cardFeePercent: 2.9, cardFeeFixedCents: 30, bankFeeCents: 0 };

describe('allocate: which charges a payment pays', () => {
  it('pays the oldest charge first and spills into the next', () => {
    const result = allocate([charge('jan', '2027-01-01', 100000), charge('dec', '2026-12-01', 100000, 40000)], 90000);
    expect(result).toEqual({ parts: [{ chargeId: 'dec', amountCents: 60000 }, { chargeId: 'jan', amountCents: 30000 }], leftCents: 0 });
  });

  it('keeps what is left over as credit', () => {
    expect(allocate([charge('dec', '2026-12-01', 5000)], 8000)).toEqual({ parts: [{ chargeId: 'dec', amountCents: 5000 }], leftCents: 3000 });
    expect(allocate([], 8000)).toEqual({ parts: [], leftCents: 8000 });
  });

  it('ignores paid charges and credits', () => {
    const result = allocate([charge('paid', '2026-11-01', 5000, 5000), charge('credit', '2026-11-01', -2000), charge('open', '2026-12-01', 1000)], 1000);
    expect(result.parts).toEqual([{ chargeId: 'open', amountCents: 1000 }]);
  });
});

describe('netCredits: a credit the office posted pays the oldest open charge', () => {
  it('marks both sides as used', () => {
    expect(netCredits([charge('credit', '2026-12-03', -5000), charge('rent', '2026-12-01', 180000)])).toEqual([
      { id: 'credit', paidCents: -5000 },
      { id: 'rent', paidCents: 5000 },
    ]);
  });

  it('carries on into the next charge and leaves the unused part of a credit open', () => {
    const changes = netCredits([charge('credit', '2026-12-03', -5000), charge('a', '2026-12-01', 2000), charge('b', '2026-12-02', 1000)]);
    expect(changes).toEqual([{ id: 'credit', paidCents: -3000 }, { id: 'a', paidCents: 2000 }, { id: 'b', paidCents: 1000 }]);
  });

  it('does nothing without both a credit and an open charge', () => {
    expect(netCredits([charge('rent', '2026-12-01', 1000)])).toEqual([]);
    expect(netCredits([charge('credit', '2026-12-01', -1000)])).toEqual([]);
  });
});

describe('processingFee', () => {
  it('is free from a bank account and on a debit card (card rules forbid a debit surcharge)', () => {
    expect(processingFee('bank', 185000, RULES)).toBe(0);
    expect(processingFee('debit', 185000, RULES)).toBe(0);
  });

  it('never charges more than the card costs us, nor more than 3%', () => {
    for (const amount of [100, 4999, 185000, 983200]) {
      const fee = processingFee('credit', amount, RULES);
      expect(fee).toBeLessThanOrEqual((amount + fee) * 0.029 + 30);
      expect(fee).toBeLessThanOrEqual(amount * 0.03);
    }
  });

  it('passes on the whole cost when that is under the cap', () => {
    const fee = processingFee('credit', 100000, { ...RULES, cardFeePercent: 2 });
    expect((100000 + fee) * 0.02 + 30 - fee).toBeLessThan(1);
  });

  it('is capped at 3% of the payment, the card networks’ limit', () => {
    expect(processingFee('credit', 100000, { ...RULES, cardFeePercent: 5 })).toBe(3000);
    // The fixed 30 cents would be more than 3% of a small payment.
    expect(processingFee('credit', 500, RULES)).toBe(15);
  });

  it('charges a bank fee only when the office set one', () => {
    expect(processingFee('bank', 100000, { ...RULES, bankFeeCents: 100 })).toBe(100);
  });

  it('says what each way to pay costs', () => {
    expect(cardRuleText('bank', RULES)).toBe('No fee');
    expect(cardRuleText('credit', RULES)).toContain('3%');
  });
});
