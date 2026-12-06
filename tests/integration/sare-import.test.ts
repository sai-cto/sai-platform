/** The Real Estate importer's converters (pure functions; no database, no real data). */
import { describe, expect, it } from 'vitest';
import { assertLocalDatabase, cents, day, firstEmail, firstPhone, int, leaseYearOf, nameKey, propertyName, splitName, stableId, when } from '../../scripts/sare-import/lib';

describe('sare import: converters', () => {
  it('reads money with commas, and brackets as negative', () => {
    expect(cents('1,234.50')).toBe(123450);
    expect(cents('(50.00)')).toBe(-5000);
    expect(cents('-12.01')).toBe(-1201);
    expect(cents('')).toBeNull();
    expect(cents('n/a')).toBeNull();
  });

  it('reads whole numbers and rejects text', () => {
    expect(int('1,000')).toBe(1000);
    expect(int('')).toBeNull();
    expect(int('abc')).toBeNull();
  });

  it('reads US dates and drops the 1970 placeholder', () => {
    expect(day('06/15/2026')).toBe('2026-06-15');
    expect(day('12/04/2020 at 06:46 PM')).toBe('2020-12-04');
    expect(day('01/01/1970')).toBeNull();
    expect(day('')).toBeNull();
  });

  it('reads a time as Ithaca time, in winter and in summer', () => {
    expect(when('12/07/2026 at 06:20 PM')?.toISOString()).toBe('2026-12-07T23:20:00.000Z');
    expect(when('07/01/2026 at 09:00 AM')?.toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(when('12/07/2026 at 12:05 AM')?.toISOString()).toBe('2026-12-07T05:05:00.000Z');
    expect(when('')).toBeNull();
  });

  it('puts a lease in its June-to-May year from its start, or its end', () => {
    expect(leaseYearOf('2026-06-15', '2027-05-31')).toBe('2026-27');
    expect(leaseYearOf('2026-02-01', '2026-05-31')).toBe('2025-26');
    expect(leaseYearOf(null, '2027-05-31')).toBe('2026-27');
    expect(leaseYearOf(null, null)).toBeNull();
  });

  it('splits "Last, First M." and keeps a business name whole', () => {
    expect(splitName('Lee, Ana M.')).toEqual({ first: 'Ana M.', last: 'Lee' });
    expect(splitName('Example Food Court')).toEqual({ first: '', last: 'Example Food Court' });
  });

  it('matches a name whatever its order or initials', () => {
    expect(nameKey('Lee, Ana M.')).toBe(nameKey('Ana M. Lee'));
    expect(nameKey('Lee, Ana')).toBe(nameKey('Lee, Ana M.'));
    expect(nameKey('Lee, Ana')).not.toBe(nameKey('Lee, Anna'));
  });

  it('takes the first email and phone from a cell that lists several', () => {
    expect(firstEmail('Ana@Example.com, other@example.com')).toBe('ana@example.com');
    expect(firstEmail('')).toBeNull();
    expect(firstPhone('Mobile: (607) 555-0100, Home: (607) 555-0101')).toBe('(607) 555-0100');
    expect(firstPhone('none')).toBeNull();
  });

  it('strips the address AppFolio appends to a property name', () => {
    expect(propertyName('-> Example Residences - New Building - 409 College Ave Ithaca, NY 14850')).toBe('Example Residences - New Building');
    expect(propertyName('409 College Ave Ithaca, NY 14850')).toBe('409 College Ave');
  });

  it('gives the same row id for the same key, and a different one per mode', () => {
    const a = stableId('b1', 'live', 'unit:N201');
    expect(a).toBe(stableId('b1', 'live', 'unit:N201'));
    expect(a).not.toBe(stableId('b1', 'sandbox', 'unit:N201'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('sare import: only ever a database on this machine', () => {
  it('accepts the local development database', () => {
    expect(() => assertLocalDatabase('postgres://app:pw@127.0.0.1:5433/sai')).not.toThrow();
  });

  it('refuses a hosted database', () => {
    expect(() => assertLocalDatabase('postgres://app:pw@db.example.com:5432/sai')).toThrow(/only runs against a database on this machine/);
  });

  it('refuses a host smuggled in the query string', () => {
    expect(() => assertLocalDatabase('postgres://app:pw@localhost/sai?host=db.example.com')).toThrow(/not allowed/);
  });

  it('refuses the automated-test database', () => {
    expect(() => assertLocalDatabase('postgres://app:pw@localhost:5433/sai_test')).toThrow(/automated-test/);
  });
});
