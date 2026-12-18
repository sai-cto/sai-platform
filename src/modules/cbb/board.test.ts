import { describe, expect, test } from 'vitest';
import { countBeds, groupOf, loadList, matches, readBed, type BedFacts, type Rental, type Term, type Visit } from './board';

const TODAY = '2026-12-18';
const rental = (over: Partial<Rental> = {}) => ({ stage: 'to_deliver', canceledInShopify: false, placedOn: '2026-12-10', building: 'Mews Hall', room: '312', size: 'full', sheets: true, orderNumber: '1042', studentName: 'Sam Example', email: 'sam@example.com', phone: '(607) 555-0142', condition: null, conditionOutcome: null, ...over }) as Rental;
const term = (over: Partial<Term> = {}) => ({ label: `Full Year '26 - '27`, deliverFrom: null, deliverBy: null, pickupFrom: null, pickupBy: null, ...over }) as Term;
const visit = (day: string) => ({ day, kind: 'delivery', status: 'scheduled' }) as Visit;
const bed = (over: Partial<BedFacts> = {}) => readBed({ rental: rental(), term: term(), visit: null, missed: 0, risk: null, shipTo: null, ...over }, TODAY);

describe('what a bed needs next', () => {
  test('a new order waits to be scheduled', () => expect(bed()).toMatchObject({ group: 'to_deliver', waitsFor: 'delivery', toSchedule: true, needsAddress: false, likelyDelivered: false }));
  test('without a building or room it needs an address', () => expect([bed({ rental: rental({ building: null }) }).needsAddress, bed({ rental: rental({ room: null }) }).needsAddress]).toEqual([true, true]));
  test('an old order is asked about once, not listed as work', () => expect(bed({ rental: rental({ placedOn: '2026-08-05', building: null }) })).toMatchObject({ likelyDelivered: true, toSchedule: false, needsAddress: false }));
  test('a planned visit is not "to schedule", and is late once its day has passed', () => {
    expect(bed({ visit: visit('2026-12-20') })).toMatchObject({ toSchedule: false, late: false });
    expect(bed({ visit: visit('2026-12-17') }).late).toBe(true);
  });
  test('with the student: nothing to do until pickups come up', () => {
    const out = rental({ stage: 'with_student' });
    expect(bed({ rental: out })).toMatchObject({ waitsFor: 'pickup', toSchedule: false, overdue: false });
    expect(bed({ rental: out, term: term({ pickupFrom: '2026-12-20' }) }).toSchedule).toBe(true);
    expect(bed({ rental: out, term: term({ pickupFrom: '2026-12-01', pickupBy: '2026-12-15' }) })).toMatchObject({ overdue: true, toSchedule: true });
  });
  test('refunded before delivery is cancelled; refunded while out must be picked up', () => {
    expect(bed({ rental: rental({ canceledInShopify: true }) })).toMatchObject({ group: 'canceled', toSchedule: false, waitsFor: null });
    expect(bed({ rental: rental({ canceledInShopify: true, stage: 'with_student' }) })).toMatchObject({ group: 'with_student', refundedButOut: true, toSchedule: true });
  });
  test('a damaged bed is out of use until somebody deals with it', () => {
    const back = rental({ stage: 'returned', condition: 'damaged' });
    expect(bed({ rental: back }).outOfUse).toBe(true);
    expect(bed({ rental: { ...back, conditionOutcome: 'back_in_use' } }).outOfUse).toBe(false);
    expect(groupOf(back)).toBe('returned');
  });
});

test('search finds order numbers, names, rooms and phone digits', () => {
  expect(['#1042', 'sam ex', 'mews hall 312', '5550142'].every((q) => matches(bed(), q))).toBe(true);
  expect(matches(bed(), 'donlon')).toBe(false);
});

test('counts and the load list', () => {
  const beds = [bed(), bed({ rental: rental({ size: 'mid', sheets: null }) }), bed({ rental: rental({ canceledInShopify: true }) })];
  expect(countBeds(beds)).toMatchObject({ open: 2, 'to-deliver': 2, canceled: 1, 'with-student': 0 });
  expect(loadList(beds.slice(0, 2))).toEqual([{ size: 'Full XL', count: 1 }, { size: 'Mid', count: 1 }, { size: 'sheet sets', count: 1 }]);
});
