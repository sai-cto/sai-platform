import { describe, expect, test } from 'vitest';
import type { ShopLine } from '../_shared/shop/types';
import { bedsIn, deliveryLikelyDone, isBed, isPickupSeason, nextVisitFor, pickupOverdue, readVariant, refundUntil, roughTermEnds, stockLeft, termKeyOf } from './rules';

const line = (over: Partial<ShopLine> = {}): ShopLine => ({ lineId: '1', title: 'Cornell Bigger Bed', variant: `Full Year '26 - '27 / Mid Size (46" X 80" X 10") / Sheets ($0.00)`, quantity: 1, currentQuantity: 1, netCents: 34500, properties: [], ...over });
const order = (lines: ShopLine[], over = {}) => ({ financialStatus: 'paid', canceledAt: null, refundedCents: 0, lines, ...over });
const NO_DATES = { deliverFrom: null, deliverBy: null, pickupFrom: null, pickupBy: null };

describe('reading what was rented', () => {
  test('term, size and sheets come from the variant', () => {
    expect(readVariant('Cornell Bigger Bed', line().variant)).toEqual({ termKey: 'full-year-26-27', termLabel: `Full Year '26 - '27`, size: 'mid', sheets: true });
    expect(readVariant('Cornell Bigger Bed', `Spring '27 / Full XL (54" X 80" X 10") / No sheets`)).toMatchObject({ termKey: 'spring-27', size: 'full', sheets: false });
  });
  test('"Full Year" is never read as a full size bed', () => expect(readVariant('Cornell Bigger Bed', `Full Year '26 - '27`)).toMatchObject({ size: null, sheets: null }));
  test('the same term typed differently is one term', () => expect(termKeyOf(`Full  Year '26-'27`)).toBe(termKeyOf(`Full Year '26 - '27`)));
  test('fees and insurance are not beds', () => {
    expect(isBed(line())).toBe(true);
    expect(isBed(line({ title: 'Damage Insurance', variant: null }))).toBe(false);
    expect(isBed(line({ title: 'Bed Cleaning Fee', variant: null }))).toBe(false);
    expect(isBed(line({ title: 'Custom item', variant: null }))).toBe(false);
  });
  test('six beds on one line are six beds to deliver', () => expect(bedsIn(order([line({ quantity: 6, currentQuantity: 6 })]))).toHaveLength(6));
  test('a refunded unit, a cancelled order and a refunded order bring no bed', () => {
    expect(bedsIn(order([line({ quantity: 2, currentQuantity: 1 })], { refundedCents: 17250 }))).toHaveLength(1);
    expect(bedsIn(order([line()], { canceledAt: new Date() }))).toHaveLength(0);
    expect(bedsIn(order([line()], { financialStatus: 'refunded' }))).toHaveLength(0);
    expect(bedsIn(order([line()], { financialStatus: 'partially_refunded' }))).toHaveLength(1);
  });
});

test('a small price correction entered as "refund 1 item" does not take the bed away', () => {
  const corrected = [line({ currentQuantity: 0, netCents: 27500 })];
  expect(bedsIn(order(corrected, { financialStatus: 'partially_refunded', refundedCents: 5000 }))).toHaveLength(1);
  expect(bedsIn(order(corrected, { financialStatus: 'partially_refunded', refundedCents: 22500 }))).toHaveLength(0);
});

describe('terms', () => {
  test('a term’s name says roughly when it is over', () => {
    expect(roughTermEnds(`Full Year '26 - '27`)).toEqual({ delivered: '2026-09-30', pickedUp: '2027-06-30' });
    expect(roughTermEnds(`Fall '26`)).toEqual({ delivered: '2026-09-30', pickedUp: '2027-01-31' });
    expect(roughTermEnds('Spring 2027')).toEqual({ delivered: '2027-03-01', pickedUp: '2027-06-30' });
    expect(roughTermEnds('Custom')).toBeNull();
  });
  test('an old order in a finished delivery season was very likely delivered', () => {
    const old = { placedOn: '2026-08-10', termLabel: `Full Year '26 - '27` };
    expect(deliveryLikelyDone(old, undefined, '2026-12-18')).toBe(true);
    expect(deliveryLikelyDone(old, undefined, '2026-08-20')).toBe(false);
    // Bought last week, after the season: still to deliver.
    expect(deliveryLikelyDone({ ...old, placedOn: '2026-12-10' }, undefined, '2026-12-18')).toBe(false);
    // Bought early for next term.
    expect(deliveryLikelyDone({ placedOn: '2026-10-01', termLabel: `Spring '27` }, undefined, '2026-12-18')).toBe(false);
    expect(deliveryLikelyDone({ placedOn: '2026-08-10', termLabel: null }, undefined, '2026-12-18')).toBe(false);
  });
  test('the manager’s own dates win over the rough ones', () => {
    const rental = { placedOn: '2026-08-10', termLabel: `Full Year '26 - '27` };
    expect(deliveryLikelyDone(rental, { ...NO_DATES, deliverBy: '2027-01-10' }, '2026-12-18')).toBe(false);
    expect(pickupOverdue(rental, { ...NO_DATES, pickupBy: '2026-12-01' }, '2026-12-18')).toBe(true);
    expect(pickupOverdue(rental, undefined, '2026-12-18')).toBe(false);
  });
  test('pickups come up three weeks before the season opens', () => {
    expect(isPickupSeason({ ...NO_DATES, pickupFrom: '2027-05-11' }, '2027-04-20')).toBe(true);
    expect(isPickupSeason({ ...NO_DATES, pickupFrom: '2027-05-11' }, '2027-04-19')).toBe(false);
    expect(isPickupSeason(undefined, '2027-05-20')).toBe(false);
  });
});

test('the refund window counts from the delivery', () => {
  expect(refundUntil('2026-12-01', 30, '2026-12-18')).toBe('2026-12-31');
  expect(refundUntil('2026-11-01', 30, '2026-12-18')).toBeNull();
  expect(refundUntil(null, 30, '2026-12-18')).toBeNull();
});

test('each stage waits for one kind of visit', () => expect([nextVisitFor('to_deliver'), nextVisitFor('with_student'), nextVisitFor('returned'), nextVisitFor('canceled')]).toEqual(['delivery', 'pickup', null, null]));

test('stock: what is on hand and what is left for new orders', () => expect(stockLeft({ owned: 100, outOfUse: 3, withStudents: 80, toDeliver: 20 })).toEqual({ onHand: 17, free: -3 }));
