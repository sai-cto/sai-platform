import { describe, expect, it } from 'vitest';
import { leaseYearOf, spansOverlap, statusOn, statusPatch, type LeaseState } from './lease-rules';

const lease = (changes: Partial<LeaseState> = {}): LeaseState => ({ status: 'future', signing: 'signed', startDate: '2027-06-01', endDate: '2028-05-31', moveIn: null, moveOut: null, ...changes });

describe('statusOn', () => {
  it('starts a signed lease on its first day, not before', () => {
    expect(statusOn(lease(), '2027-05-31')).toBe('future');
    expect(statusOn(lease(), '2027-06-01')).toBe('current');
  });
  it('never starts an unsigned lease, or one without a start', () => {
    expect(statusOn(lease({ signing: null }), '2027-07-01')).toBe('future');
    expect(statusOn(lease({ signing: 'out_for_signing' }), '2027-07-01')).toBe('future');
    expect(statusOn(lease({ startDate: null }), '2027-07-01')).toBe('future');
  });
  it('ends a lease the day after its last day, on notice or not', () => {
    for (const status of ['current', 'notice'] as const) {
      expect(statusOn(lease({ status }), '2028-05-31')).toBe(status);
      expect(statusOn(lease({ status }), '2028-06-01')).toBe('past');
    }
  });
  it('keeps people who left early on notice while the lease runs', () => {
    expect(statusOn(lease({ status: 'notice', moveOut: '2028-01-15' }), '2028-02-01')).toBe('notice');
  });
  it('keeps an open-ended lease going, and a past one past', () => {
    expect(statusOn(lease({ status: 'current', endDate: null }), '2040-01-01')).toBe('current');
    expect(statusOn(lease({ status: 'past' }), '2027-07-01')).toBe('past');
  });
});

describe('statusPatch', () => {
  it('fills in the move-in and move-out days only when they are missing', () => {
    expect(statusPatch(lease(), '2027-06-02')).toEqual({ status: 'current', moveIn: '2027-06-01' });
    expect(statusPatch(lease({ moveIn: '2027-06-03' }), '2027-06-04')).toEqual({ status: 'current' });
    expect(statusPatch(lease({ status: 'current' }), '2028-06-01')).toEqual({ status: 'past', moveOut: '2028-05-31' });
    expect(statusPatch(lease({ status: 'notice', moveOut: '2028-05-20' }), '2028-06-01')).toEqual({ status: 'past' });
  });
  it('changes nothing when the lease already stands right', () => {
    expect(statusPatch(lease({ status: 'current' }), '2027-07-01')).toEqual({});
  });
});

describe('spansOverlap', () => {
  const a = { startDate: '2027-06-01', endDate: '2028-05-31' };
  it('counts a shared day, and not the day after', () => {
    expect(spansOverlap(a, { startDate: '2028-05-31', endDate: null })).toBe(true);
    expect(spansOverlap(a, { startDate: '2028-06-01', endDate: '2029-05-31' })).toBe(false);
  });
  it('treats an open end or start as running on', () => {
    expect(spansOverlap({ startDate: '2020-01-01', endDate: null }, a)).toBe(true);
    expect(spansOverlap({ startDate: null, endDate: '2027-05-31' }, a)).toBe(false);
  });
});

it('names the lease year by its June', () => {
  expect(leaseYearOf('2027-06-01')).toBe(leaseYearOf('2028-05-31'));
  expect(leaseYearOf('2028-06-01')).not.toBe(leaseYearOf('2028-05-31'));
});
