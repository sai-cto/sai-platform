import { describe, expect, test } from 'vitest';
import { areaOf, byRoom, readDorm, readPlace, readRoom } from './dorms';

describe('reading a residence hall', () => {
  test.each([
    ['Mews Hall', 'Mews Hall'],
    ['mews', 'Mews Hall'],
    ['Toni Morrison Hall, Cornell University', 'Toni Morrison Hall'],
    ['Low Rise 6', 'Low Rise 6'],
    ['lowrise 7 room 7211', 'Low Rise 7'],
    ['Boldt Tower', 'Boldt Tower'],
    ['Boldt Hall', 'Boldt Hall'],
    ['Carl Becker House', 'Carl Becker House'],
    ['RBG', 'Ruth Bader Ginsburg Hall'],
    ['112 Edgemoor', '112 Edgemoor'],
  ])('%s is %s', (typed, dorm) => expect(readDorm(typed)).toBe(dorm));

  test('an ordinary address, a street with a hall-like name and two halls are nobody’s guess', () => {
    expect(readDorm('123 Example Street')).toBeNull();
    expect(readDorm('210 Cascadilla Ave')).toBeNull();
    expect(readDorm('Mews Hall or Donlon')).toBeNull();
    expect(readDorm('')).toBeNull();
  });

  test('knows the part of campus', () => {
    expect(areaOf('Mews Hall')).toBe('North Campus');
    expect(areaOf('flora rose house')).toBe('West Campus');
    expect(areaOf('12 Example Road')).toBe('Other address');
  });
});

describe('reading a room', () => {
  test.each([['312', '312'], ['Rm 312', '312'], ['room #b12', 'B12'], ['#4', '4'], ['7211A', '7211A'], ['Apt. 2', '2']])('%s is %s', (typed, room) => expect(readRoom(typed)).toBe(room));
  test('a street number is not a room', () => {
    expect(readRoom('1 Example Place')).toBeNull();
    expect(readRoom('')).toBeNull();
  });
  test('sorts as a person walks', () => expect([{ room: '10' }, { room: '2' }, { room: null }].sort(byRoom).map((r) => r.room)).toEqual([null, '2', '10']));
});

describe('reading a whole address', () => {
  test.each([
    [['Mews Hall 312', null], { building: 'Mews Hall', room: '312' }],
    [['1 Example Place', 'Mews Hall Rm 312'], { building: 'Mews Hall', room: '312' }],
    [['Mews Hall', '312'], { building: 'Mews Hall', room: '312' }],
    [['Low Rise 6, 6211', ''], { building: 'Low Rise 6', room: '6211' }],
    [['Mews Hall', null], { building: 'Mews Hall', room: null }],
    [['123 Example Street', 'Apt 4'], { building: null, room: '4' }],
    [['123 Example Street', '4'], { building: null, room: null }],
  ])('%j', (lines, place) => expect(readPlace(lines)).toEqual(place));
});

test('the ways students write halls without their usual name', () => {
  expect(readPlace(['8111 Low Rise 8'])).toEqual({ building: 'Holland International Living Center', room: '8111' });
  expect(readPlace(['HILC/Low Rise 8', '8222'])).toEqual({ building: 'Holland International Living Center', room: '8222' });
  expect(readPlace(['9111 LOW RISE 9, ITHACA NY 14853', '9111 LOW RISE 9'])).toMatchObject({ building: 'Low Rise 9' });
  expect(readPlace(['148 Cradit Farm Dr., Court Residence Hall', 'Rm 111'])).toEqual({ building: 'Court-Kay-Bauer Hall', room: '111' });
  expect(readDorm('TWHS H01A-1')).toBe('Townhouse Community');
});
