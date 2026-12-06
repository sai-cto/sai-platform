import { describe, expect, it } from 'vitest';
import { addDays, agingBucket, coversLeaseYear, daysBetween, isActive, leaseYearLabel, leaseYearRange, leaseYearStart, parseLeaseYear, percent } from './rules';

describe('lease year (June to May)', () => {
  it('starts in June: December belongs to the year that began that June', () => {
    expect(leaseYearStart('2026-12-06')).toBe(2026);
  });

  it('runs to the end of May: March still belongs to the year before', () => {
    expect(leaseYearStart('2027-03-15')).toBe(2026);
    expect(leaseYearStart('2027-05-31')).toBe(2026);
    expect(leaseYearStart('2027-06-01')).toBe(2027);
  });

  it('is written "2026-27" and read back', () => {
    expect(leaseYearLabel(2026)).toBe('2026-27');
    expect(leaseYearLabel(2099)).toBe('2099-00');
    expect(parseLeaseYear('2026-27')).toBe(2026);
    expect(parseLeaseYear('next')).toBeNull();
    expect(parseLeaseYear(undefined)).toBeNull();
  });

  it('spans 1 June to 31 May', () => {
    expect(leaseYearRange(2027)).toEqual({ from: '2027-06-01', to: '2028-05-31' });
  });
});

describe('coversLeaseYear', () => {
  const lease = (status: string, startDate: string | null, endDate: string | null) => ({ status, startDate, endDate, moveIn: null });

  it('a lease that ends in May does not cover the year that starts that June', () => {
    expect(coversLeaseYear(lease('notice', '2026-06-15', '2027-05-31'), 2027)).toBe(false);
  });

  it('a two-year lease covers the second year', () => {
    expect(coversLeaseYear(lease('current', '2026-06-15', '2028-05-31'), 2027)).toBe(true);
  });

  it('a future lease starting mid-June covers that lease year', () => {
    expect(coversLeaseYear(lease('future', '2027-06-15', '2028-05-31'), 2027)).toBe(true);
  });

  it('a lease with no end date keeps running', () => {
    expect(coversLeaseYear(lease('current', '2000-09-12', null), 2027)).toBe(true);
  });

  it('a past lease never covers a year', () => {
    expect(coversLeaseYear(lease('past', '2026-06-15', '2028-05-31'), 2027)).toBe(false);
  });

  it('a lease that starts after 1 September does not cover that year', () => {
    expect(coversLeaseYear(lease('future', '2028-06-01', '2029-05-31'), 2027)).toBe(false);
  });
});

describe('aging and small helpers', () => {
  it('ages an unpaid charge by how long ago it was charged', () => {
    expect(agingBucket('2026-12-01', '2026-12-06')).toBe('current');
    expect(agingBucket('2026-11-06', '2026-12-06')).toBe('current');
    expect(agingBucket('2026-11-05', '2026-12-06')).toBe('days31to60');
    expect(agingBucket('2026-10-07', '2026-12-06')).toBe('days31to60');
    expect(agingBucket('2026-10-06', '2026-12-06')).toBe('over60');
  });

  it('counts days across a month end and adds days', () => {
    expect(daysBetween('2026-12-25', '2027-01-04')).toBe(10);
    expect(addDays('2027-05-25', 10)).toBe('2027-06-04');
  });

  it('current and notice leases are the ones people live under', () => {
    expect(isActive('current')).toBe(true);
    expect(isActive('notice')).toBe(true);
    expect(isActive('future')).toBe(false);
    expect(isActive('past')).toBe(false);
  });

  it('shows a share as a percentage, and a dash for nothing', () => {
    expect(percent(69, 72)).toBe('95.8%');
    expect(percent(0, 0)).toBe('—');
  });
});
