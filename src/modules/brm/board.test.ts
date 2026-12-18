import { describe, expect, test } from 'vitest';
import { byArea, doorsOf, fillMessage, placeOf, readPackage, type Package } from './board';

const ZONE = 'America/New_York';
const TODAY = '2026-12-18';
const pack = (over: Partial<Package> = {}) => ({ status: 'expected', orderId: 'o1', canceledInShopify: false, orderedAt: new Date('2026-12-17T15:00:00Z'), dueOn: null, building: 'Mews Hall', room: '312', recipient: 'Sam Example', ...over }) as Package;
const read = (over: Partial<Package> = {}) => readPackage(pack(over), TODAY, ZONE);

describe('what a package needs next', () => {
  test('just ordered: nothing to do but wait', () => expect(read()).toMatchObject({ closed: false, stale: false, slow: false, needsPlace: false, deliverNow: false }));
  test('still not here after some days, then too old to chase', () => {
    expect(read({ orderedAt: new Date('2026-12-12T15:00:00Z') })).toMatchObject({ slow: true, stale: false });
    expect(read({ orderedAt: new Date('2026-11-12T15:00:00Z'), room: null })).toMatchObject({ slow: false, stale: true, needsPlace: false });
  });
  test('here and promised for today goes out now; tomorrow’s waits; yesterday’s is late', () => {
    expect(read({ status: 'here', dueOn: TODAY })).toMatchObject({ deliverNow: true, late: false });
    expect(read({ status: 'here', dueOn: '2026-12-19' }).deliverNow).toBe(false);
    expect(read({ status: 'here', dueOn: '2026-12-17' })).toMatchObject({ deliverNow: true, late: true });
  });
  test('held packages and refunded ones never go out by themselves', () => {
    expect(read({ status: 'here', orderId: null, building: null })).toMatchObject({ held: true, deliverNow: false, needsPlace: false });
    expect(read({ status: 'here', dueOn: TODAY, canceledInShopify: true })).toMatchObject({ deliverNow: false, refundedButHere: true });
    expect(read({ canceledInShopify: true }).closed).toBe(true);
  });
});

describe('the route', () => {
  const route = [pack({ building: 'Hans Bethe House', room: '10' }), pack({ room: '312' }), pack({ room: '20' }), pack({ room: '312' }), pack({ room: '312', recipient: 'Alex Example' })];
  test('two packages for one person are one door; a roommate is another', () => expect(doorsOf(route).map((d) => [d.building, d.room, d.packages.length])).toEqual([['Mews Hall', '20', 1], ['Mews Hall', '312', 1], ['Mews Hall', '312', 2], ['Hans Bethe House', '10', 1]]));
  test('grouped by part of campus, then building', () => expect(byArea(doorsOf(route)).map((a) => [a.area, a.buildings.map((b) => b.building)])).toEqual([['North Campus', ['Mews Hall']], ['West Campus', ['Hans Bethe House']]]));
});

test('places and messages read naturally', () => {
  expect([placeOf({ building: 'Mews Hall', room: '312' }), placeOf({ building: 'Mews Hall', room: null }), placeOf({ building: null, room: null })]).toEqual(['Mews Hall 312', 'Mews Hall, room missing', 'No dorm yet']);
  expect(fillMessage('Hi {name}, at {place} {day}.', pack({ dueOn: '2026-12-19' }), TODAY)).toBe('Hi Sam, at Mews Hall 312 tomorrow.');
  expect(fillMessage('Hi {name}, at {place} {day}.', pack({ recipient: null, building: null }), TODAY)).toBe('Hi there, at your dorm today.');
});
