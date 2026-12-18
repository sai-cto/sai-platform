import { describe, expect, test } from 'vitest';
import type { ShopLine } from '../_shared/shop/types';
import { carrierOf, isTrackingNumber, readCarrier, dueDay, extraOwed, isPackage, minutesToCutoff, packagesIn, sameTracking, spell, trackingKey } from './rules';

const ZONE = 'America/New_York';
const CUTOFFS = { weekday: '19:00', weekend: '16:00' };
const props = (over: Record<string, string> = {}) => Object.entries({ 'Package size': 'Large — Large', Carrier: 'UPS', 'Tracking number': '1Z 999 AA1 01 2345 6784', 'Dorm / building': 'Mary Donlon', 'Room number': '555', 'Waiver agreed': 'Yes', ...over }).map(([key, value]) => ({ key, value }));
const line = (over: Partial<ShopLine> = {}): ShopLine => ({ lineId: '1', title: 'Same Day Package Delivery', variant: 'Large', quantity: 1, currentQuantity: 1, netCents: 1400, properties: props(), ...over });
const order = (lines: ShopLine[], over = {}) => ({ financialStatus: 'paid', canceledAt: null, refundedCents: 0, lines, ...over });

describe('tracking numbers', () => {
  test('spaces, dashes and the USPS routing prefix are not part of the number', () => {
    expect(trackingKey(' 1z 999-aa1 0123456784 ')).toBe('1Z999AA10123456784');
    expect(trackingKey('420148509400111899223100001234')).toBe('9400111899223100001234');
    expect(trackingKey('  ')).toBeNull();
  });
  test('a FedEx barcode matches the number printed at its end; short endings never match', () => {
    expect(sameTracking('9622001900000000000000999900001111', '999900001111')).toBe(true);
    expect(sameTracking('TBA000000000001', '316052')).toBe(false);
    expect(sameTracking(null, null)).toBe(false);
  });
  test('the carrier is named only when the number says so', () => {
    expect(['1Z999AA10123456784', 'TBA000000000001', '9400111899223100001234', '999900001111', 'ABC'].map(carrierOf)).toEqual(['UPS', 'Amazon', 'USPS', 'FedEx', null]);
  });
});

describe('reading an order', () => {
  test('the product page’s answers become one package', () => {
    expect(packagesIn(order([line()]))).toEqual([{ lineKey: '1', service: 'same_day', paidSize: 'large', priceCents: 1400, carrier: 'UPS', tracking: '1Z 999 AA1 01 2345 6784', trackingKey: '1Z999AA10123456784', building: 'Mary Donlon Hall', room: '555', placeText: 'Mary Donlon' }]);
  });
  test('a hall nobody knows keeps the customer’s own words', () => expect(packagesIn(order([line({ properties: props({ 'Dorm / building': 'The Example Annex' }) })]))[0].building).toBe('The Example Annex'));
  test('two units: two numbers are shared out, one number goes to the first', () => {
    const two = { quantity: 2, currentQuantity: 2, netCents: 2800 };
    expect(packagesIn(order([line({ ...two, properties: props({ 'Tracking number': 'TBA000000000001, TBA333851316053' }) })])).map((p) => p.trackingKey)).toEqual(['TBA000000000001', 'TBA333851316053']);
    expect(packagesIn(order([line(two)])).map((p) => p.trackingKey)).toEqual(['1Z999AA10123456784', null]);
  });
  test('"not yet" is not a tracking number', () => expect(packagesIn(order([line({ properties: props({ 'Tracking number': 'not yet' }) })]))[0]).toMatchObject({ tracking: 'not yet', trackingKey: null }));
  test('a CSV has no answers: the size still comes from the variant', () => expect(packagesIn(order([line({ properties: [] })]))[0]).toMatchObject({ paidSize: 'large', tracking: null, building: null, room: null }));
  test('full service, and what is not a package', () => {
    expect(packagesIn(order([line({ title: 'Full Service Same-Day Package Delivery', variant: null })]))[0]).toMatchObject({ service: 'full_service', paidSize: 'large' });
    expect(isPackage({ title: 'Tip' })).toBe(false);
    expect(isPackage({ title: 'Oversize Item' })).toBe(true);
  });
  test('a refunded order brings nothing', () => expect(packagesIn(order([line({ currentQuantity: 0 })], { financialStatus: 'refunded', refundedCents: 1400 }))).toEqual([]));
});

describe('the same-day promise', () => {
  const at = (text: string) => new Date(text);
  test('ordered and here by 7 PM on a weekday: today', () => expect(dueDay(at('2026-12-14T15:00:00-05:00'), at('2026-12-14T18:59:00-05:00'), CUTOFFS, ZONE)).toBe('2026-12-14'));
  test('here after the cutoff: tomorrow', () => expect(dueDay(at('2026-12-14T15:00:00-05:00'), at('2026-12-14T19:01:00-05:00'), CUTOFFS, ZONE)).toBe('2026-12-15'));
  test('the later of ordering and arriving counts', () => expect(dueDay(at('2026-12-16T10:00:00-05:00'), at('2026-12-14T10:00:00-05:00'), CUTOFFS, ZONE)).toBe('2026-12-16'));
  test('weekends close at 4 PM', () => expect(dueDay(at('2026-12-19T09:00:00-05:00'), at('2026-12-19T16:30:00-05:00'), CUTOFFS, ZONE)).toBe('2026-12-20'));
  test('time left', () => {
    expect(minutesToCutoff(at('2026-12-18T16:45:00-05:00'), CUTOFFS, ZONE)).toBe(135);
    expect([spell(135), spell(60), spell(0), spell(40)]).toEqual(['2 h 15 min', '1 h', '0 min', '40 min']);
  });
});

test('a bigger package than paid for owes the difference; a smaller one owes nothing', () => {
  const prices = { small: 800, medium: 1000, large: 1400, oversized: 2000 };
  expect([extraOwed('small', 'large', prices), extraOwed('large', 'small', prices), extraOwed('small', null, prices), extraOwed(null, 'large', prices)]).toEqual([600, 0, 0, 0]);
});

test('names, rooms and order numbers are never taken for a tracking number', () => {
  const key = (text: string) => isTrackingNumber(trackingKey(text));
  expect(['jameson 7102', 'mews 3120', 'keeton 410', '#1005', '123456', 'Ana Example', ''].map(key)).toEqual([false, false, false, false, false, false, false]);
  expect(['1Z 999 AA1 01 2345 6784', '1ZABCDEF0123456784', 'TBA333000000000', '9400 1112 0255 5555 5555 55', '999900001111', 'C12345678901234'].map(key)).toEqual([true, true, true, true, true, true]);
});

test('the carrier in the customer’s own words', () => {
  expect(['Fedex Ground', 'amazon logistics', 'U.S.P.S.', 'Post Office', 'ups', 'Lasership', '', null].map(readCarrier)).toEqual(['FedEx', 'Amazon', 'USPS', 'USPS', 'UPS', null, null, null]);
});
