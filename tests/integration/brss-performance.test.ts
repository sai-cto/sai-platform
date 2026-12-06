/**
 * BRSS Performance: the date ranges, the service groups, and that every number adds up and moves
 * by exactly what is recorded.
 */
import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '@/core/errors';
import { bucketFor, bucketKeys, parseRange, presetRange, serviceOf, yearEarlier } from '@/modules/brss/rules';
import { getCatalog } from '@/modules/brss/services/catalog';
import { today } from '@/modules/brss/services/common';
import { createOrder, recordPayment } from '@/modules/brss/services/orders';
import { performance, type Performance } from '@/modules/brss/services/performance';
import { USERS, ctxFor } from './helpers';

const admin = () => ctxFor(USERS.brssAdmin, 'brss');

describe('BRSS performance: date ranges', () => {
  it('presets follow the calendar: weeks Monday to Sunday, whole months and years', () => {
    // Sunday 6 December 2026.
    expect(presetRange('this_week', '2026-12-06')).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(presetRange('this_week', '2026-11-30')).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(presetRange('this_month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(presetRange('last_month', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(presetRange('this_year', '2026-12-06')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(presetRange('last_12_months', '2026-03-05')).toEqual({ from: '2025-04-01', to: '2026-03-31' });
    expect(presetRange('all', '2026-03-05')).toEqual({ from: null, to: null });
  });

  it('reads ?range= or ?from=&to=, and falls back to this month', () => {
    expect(parseRange({ range: 'all' }, '2026-12-06')).toEqual({ range: { from: null, to: null }, preset: 'all' });
    expect(parseRange({ from: '2026-05-01', to: '2026-05-31' }, '2026-12-06')).toEqual({ range: { from: '2026-05-01', to: '2026-05-31' }, preset: null });
    expect(parseRange({ from: '2026-06-01', to: '2026-05-01' }, '2026-12-06').range).toEqual({ from: '2026-05-01', to: '2026-06-01' });
    expect(parseRange({ from: 'yesterday' }, '2026-12-06')).toEqual({ range: { from: '2026-12-01', to: '2026-12-31' }, preset: 'this_month' });
  });

  it('compares with the same dates a year earlier (29 February becomes the 28th)', () => {
    expect(yearEarlier({ from: '2024-02-01', to: '2024-02-29' })).toEqual({ from: '2023-02-01', to: '2023-02-28' });
    expect(yearEarlier({ from: null, to: null })).toBeNull();
  });

  it('draws days for a month, months for a year, years for all time, with no gaps', () => {
    expect(bucketFor({ from: '2026-12-01', to: '2026-12-31' }, null, '2026-12-06')).toBe('day');
    expect(bucketFor({ from: '2026-01-01', to: '2026-12-31' }, null, '2026-12-06')).toBe('month');
    expect(bucketFor({ from: null, to: null }, '2016-03-29', '2026-12-06')).toBe('year');
    expect(bucketKeys('day', '2026-11-29', '2026-12-02')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    expect(bucketKeys('month', '2025-11-01', '2026-02-28')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(bucketKeys('year', '2016-03-29', '2018-01-01')).toEqual(['2016', '2017', '2018']);
  });

  it('puts every kind of charge line in one service', () => {
    expect(serviceOf('storage')).toBe('storage');
    expect(serviceOf('insurance')).toBe('storage');
    expect(serviceOf('ship_home')).toBe('shipping');
    expect(serviceOf('prearrival')).toBe('shipping');
    expect(serviceOf('supplies_delivery')).toBe('supplies');
    expect(serviceOf('packing')).toBe('packing');
    expect(serviceOf('peak_fee')).toBe('fees');
    expect(serviceOf('manual')).toBe('fees');
  });
});

/** The figures must agree with each other: lines = subtotal, subtotal + tax - discounts + tips = total, periods = headline. */
function expectConsistent(p: Performance) {
  const lines = Object.values(p.services).reduce((a, s) => a + s.cents, 0);
  expect(lines).toBe(p.orders.subtotalCents);
  expect(p.orders.subtotalCents + p.orders.taxCents - p.orders.discountCents + p.orders.tipCents).toBe(p.orders.totalCents);
  expect(p.series.reduce((a, s) => a + s.collectedCents, 0)).toBe(p.collected.netCents);
  expect(p.series.reduce((a, s) => a + Object.values(s.services).reduce((x, y) => x + y, 0), 0)).toBe(lines);
  expect(p.orderTypes.reduce((a, t) => Math.max(a, t.count), 0)).toBeLessThanOrEqual(p.orders.count);
  // The charts split the same totals: card brands = collected, sources = orders, visit columns = visit counts.
  expect(p.cardBrands.reduce((a, b) => a + b.cents, 0)).toBe(p.collected.netCents);
  expect(p.cardBrands.reduce((a, b) => a + b.count, 0)).toBe(p.collected.payments);
  expect(p.referrers.reduce((a, r) => a + r.orders, 0)).toBe(p.orders.count);
  expect(p.referrers.reduce((a, r) => a + r.totalCents, 0)).toBe(p.orders.totalCents);
  for (const t of Object.keys(p.visits) as (keyof typeof p.visits)[]) expect(p.series.reduce((a, s) => a + s.visits[t], 0)).toBe(p.visits[t]);
  if (p.lastYear) expect(p.series.reduce((a, s) => a + (s.lastYearCents ?? 0), 0)).toBe(p.lastYear.netCents);
  else expect(p.series.every((s) => s.lastYearCents === null)).toBe(true);
}

describe('BRSS performance: the numbers', () => {
  it('adds up, for every preset', async () => {
    const ctx = await admin();
    for (const preset of ['this_week', 'this_month', 'this_year', 'last_12_months', 'all'] as const) expectConsistent(await performance(ctx, presetRange(preset, today())));
  });

  it('moves by exactly the order placed and the payment recorded', async () => {
    const ctx = await admin();
    const week = presetRange('this_week', today());
    const before = await performance(ctx, week);
    const box = (await getCatalog(ctx)).products.find((p) => p.name === 'Large Box (Supplies)');
    if (!box) throw new Error('No demo product Large Box (Supplies)');
    const t = Date.now().toString(36);
    const order = await createOrder(ctx, { firstName: 'Perf', lastName: `Test${t}`, email: `perf.${t}@example.com`, phone: '607-555-0143', types: ['supplies'], supplies: [{ productId: box.id, quantity: 4 }] });
    const { payment } = await recordPayment(ctx, order.id, { method: 'cash', key: `perf-${t}` });
    const after = await performance(ctx, week);

    expect(after.orders.count).toBe(before.orders.count + 1);
    expect(after.orders.totalCents - before.orders.totalCents).toBe(payment.amountCents);
    expect(after.collected.netCents - before.collected.netCents).toBe(payment.amountCents);
    expect(after.services.supplies.cents - before.services.supplies.cents).toBe(after.orders.subtotalCents - before.orders.subtotalCents);
    expect(after.orderTypes.find((x) => x.type === 'supplies')!.count).toBe((before.orderTypes.find((x) => x.type === 'supplies')?.count ?? 0) + 1);
    expectConsistent(after);
  });

  it('is for managers only: the crew cannot open it', async () => {
    await expect(performance(await ctxFor(USERS.brssStaff, 'brss'), presetRange('this_month', today()))).rejects.toBeInstanceOf(ForbiddenError);
  });
});
