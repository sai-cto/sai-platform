import { describe, expect, test } from 'vitest';
import { addUp, changeText, monthsOf, periodsFor, type SaleOrder } from './sales';
import type { OrderLine } from './types';

const line = (kind: OrderLine['kind'], title: string, netCents: number, quantity = 1): OrderLine => ({ kind, title, variant: null, netCents, quantity, productId: null });
const order = (at: string, lines: OrderLine[], extra: Partial<SaleOrder> = {}): SaleOrder => ({ placedAt: new Date(at), financialStatus: 'paid', canceledAt: null, refundedCents: 0, lines, ...extra });
const ZONE = 'America/New_York';

describe('periods', () => {
  test('the calendar year so far, next to the same days last year', () => {
    expect(periodsFor('year', '2026-12-16')).toEqual({ current: { from: '2026-01-01', to: '2026-12-16' }, previous: { from: '2025-01-01', to: '2025-12-16' } });
  });
  test('the school year starts in July', () => {
    expect(periodsFor('school', '2026-12-16').current.from).toBe('2026-07-01');
    expect(periodsFor('school', '2027-03-01')).toEqual({ current: { from: '2026-07-01', to: '2027-03-01' }, previous: { from: '2025-07-01', to: '2026-03-01' } });
  });
  test('months run over the new year', () => {
    expect(monthsOf({ from: '2026-11-01', to: '2027-02-03' })).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });
});

test('adds up what was sold, by product type, and leaves out what was not', () => {
  const totals = addUp(
    [
      order('2026-11-13T15:00:00Z', [line('dedication', 'Dedications', 50000), line('merch', 'Hoodie', 0)]),
      order('2026-12-01T03:30:00Z', [line('dedication', 'Dedications', 30000, 2)], { financialStatus: 'partially_refunded', refundedCents: 5000 }),
      order('2026-11-20T15:00:00Z', [line('ad', 'Ads', 35000)], { financialStatus: 'refunded', refundedCents: 35000 }),
      order('2026-11-21T15:00:00Z', [line('ad', 'Ads', 35000)], { canceledAt: new Date() }),
      order('2026-11-22T15:00:00Z', [line('ad', 'Ads', 35000)], { financialStatus: 'pending' }),
      order('2025-11-13T15:00:00Z', [line('ad', 'Ads', 35000)]),
    ],
    { from: '2026-11-01', to: '2026-11-30' },
    ZONE,
  );
  expect(totals).toMatchObject({ orders: 2, refundsCents: 5000, total: { units: 4, cents: 80000 } });
  expect(totals.byKind.get('dedication')).toEqual({ units: 3, cents: 80000 });
  expect(totals.byKind.has('ad')).toBe(false);
  // 10:30 pm on Nov 30 in Ithaca is still November.
  expect([...totals.byMonth]).toEqual([['2026-11', 80000]]);
});

test('change in words, and nothing to compare with', () => {
  expect([changeText(120, 100), changeText(95, 100), changeText(100, 100), changeText(5, 0)]).toEqual(['+20%', '−5%', '+0%', null]);
});
