import { describe, expect, it } from 'vitest';
import { ledgerLineLocked } from './entities';
import { mergeSettings, settingsDefaults } from './settings';
import { coveredDays, isBillable, isDay, isPostableMonth, lateCutoff, lateFeeCents, lateFeeDue, monthOf, monthRange, monthsBetween, nextMonth, prorate, rentLines, splitTotal, withoutOverlaps } from './billing-rules';

describe('billing months', () => {
  it('knows the first and last day of a month, and how many days it has', () => {
    expect(monthRange('2027-02')).toEqual({ from: '2027-02-01', to: '2027-02-28', days: 28 });
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29', days: 29 });
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31', days: 31 });
  });

  it('reads the month of a day and steps to the next one', () => {
    expect(monthOf('2026-12-06')).toBe('2026-12');
    expect(nextMonth('2026-12')).toBe('2027-01');
    expect(nextMonth('2027-05')).toBe('2027-06');
  });

  it('refuses something that is not a month', () => {
    expect(() => monthRange('2026-13')).toThrow();
    expect(() => monthRange('December')).toThrow();
  });
});

describe('days of a month a lease covers', () => {
  const month = '2027-06';
  it('a lease covering the whole month covers every day', () => {
    expect(coveredDays({ startDate: '2027-06-01', endDate: '2028-05-31' }, month)).toBe(30);
  });

  it('a lease starting mid-month covers from its first day', () => {
    expect(coveredDays({ startDate: '2027-06-15', endDate: '2028-05-31' }, month)).toBe(16);
  });

  it('a lease ending mid-month covers up to its last day', () => {
    expect(coveredDays({ startDate: '2026-06-01', endDate: '2027-06-10' }, month)).toBe(10);
  });

  it('a lease outside the month covers nothing', () => {
    expect(coveredDays({ startDate: '2027-07-01', endDate: '2028-05-31' }, month)).toBe(0);
    expect(coveredDays({ startDate: '2026-06-01', endDate: '2027-05-31' }, month)).toBe(0);
  });

  it('a lease with no end date (some commercial tenants) runs on', () => {
    expect(coveredDays({ startDate: '2020-01-01', endDate: null }, month)).toBe(30);
  });

  it('a lease with no start date covers nothing (it cannot be billed until it has one)', () => {
    expect(coveredDays({ startDate: null, endDate: '2028-05-31' }, month)).toBe(0);
  });
});

describe('proration', () => {
  it('charges the full rent for a full month', () => {
    expect(prorate(329500, 30, 30)).toBe(329500);
  });

  it('charges by the day for part of a month, to the cent', () => {
    // AppFolio's "Prorated June rent" for a 15 June move-in: 16 of 30 days.
    expect(prorate(329500, 16, 30)).toBe(175733);
  });
});

describe('who rent is charged to', () => {
  const lease = { id: 'L', rentCents: 300000 };
  const primary = { personId: 'A', isPrimary: true, role: 'resident', rentShareCents: null };
  const roommate = { personId: 'B', isPrimary: false, role: 'resident', rentShareCents: null };
  const cosigner = { personId: 'C', isPrimary: false, role: 'cosigner', rentShareCents: null };

  it('charges the resident who holds the rent, as AppFolio does', () => {
    expect(rentLines(lease, [primary, roommate, cosigner], 300000)).toEqual([{ personId: 'A', amountCents: 300000 }]);
  });

  it('splits it by each roommate’s share once the shares add up to the rent', () => {
    const shared = [{ ...primary, rentShareCents: 175000 }, { ...roommate, rentShareCents: 125000 }, cosigner];
    expect(rentLines(lease, shared, 300000)).toEqual([
      { personId: 'A', amountCents: 175000 },
      { personId: 'B', amountCents: 125000 },
    ]);
  });

  it('splits a prorated month in the same proportion, without losing a cent', () => {
    const shared = [{ ...primary, rentShareCents: 200000 }, { ...roommate, rentShareCents: 100000 }];
    const lines = rentLines(lease, shared, 100001);
    expect(lines.reduce((sum, l) => sum + l.amountCents, 0)).toBe(100001);
    expect(lines.map((l) => l.personId)).toEqual(['A', 'B']);
  });

  it('ignores shares that do not add up to the rent, and charges the rent holder', () => {
    const wrong = [{ ...primary, rentShareCents: 100000 }, { ...roommate, rentShareCents: 100000 }];
    expect(rentLines(lease, wrong, 300000)).toEqual([{ personId: 'A', amountCents: 300000 }]);
  });

  it('with nobody holding the rent, charges the lease without a person', () => {
    expect(rentLines(lease, [roommate, cosigner], 300000)).toEqual([{ personId: null, amountCents: 300000 }]);
  });
});

describe('late fees', () => {
  it('are due once the grace days after the 1st have passed', () => {
    // Rent due the 1st may be paid until the 6th (five full days); New York allows a fee from the 7th.
    expect(lateFeeDue('2027-01-06', '2027-01', 5)).toBe(false);
    expect(lateFeeDue('2027-01-07', '2027-01', 5)).toBe(true);
  });

  it('are at most 5% of the monthly rent on an apartment, rounded down', () => {
    expect(lateFeeCents(5000, 90000, 'residential')).toBe(4500);
    expect(lateFeeCents(5000, 90010, 'residential')).toBe(4500);
    expect(lateFeeCents(5000, 200000, 'residential')).toBe(5000);
  });

  it('are at most $50 on an apartment, whatever the setting says; a shop pays what is set', () => {
    expect(lateFeeCents(7500, 400000, 'residential')).toBe(5000);
    expect(lateFeeCents(7500, 400000, 'commercial')).toBe(7500);
  });

  it('are due for a past month any time later', () => {
    expect(lateFeeDue('2027-02-02', '2027-01', 5)).toBe(true);
  });

  it('are never due for a month that has not started', () => {
    expect(lateFeeDue('2026-12-31', '2027-01', 0)).toBe(false);
  });
});

describe('splitting a bill', () => {
  it('splits by weight, to the cent, adding up to the total', () => {
    const parts = splitTotal(10000, [1, 1, 1]);
    expect(parts).toEqual([3334, 3333, 3333]);
    expect(splitTotal(10000, [2, 1, 1])).toEqual([5000, 2500, 2500]);
  });

  it('gives nothing to a zero weight and refuses an empty split', () => {
    expect(splitTotal(1000, [0, 1])).toEqual([0, 1000]);
    expect(() => splitTotal(1000, [0, 0])).toThrow();
    expect(() => splitTotal(1000, [])).toThrow();
  });
});

describe('posting limits', () => {
  it('counts whole months between two months', () => {
    expect(monthsBetween('2026-12', '2027-01')).toBe(1);
    expect(monthsBetween('2027-01', '2026-01')).toBe(-12);
  });

  it('allows next month and up to a year back, nothing further', () => {
    expect(isPostableMonth('2027-01', '2026-12')).toBe(true);
    expect(isPostableMonth('2025-12', '2026-12')).toBe(true);
    expect(isPostableMonth('2027-02', '2026-12')).toBe(false);
    expect(isPostableMonth('2025-11', '2026-12')).toBe(false);
    expect(isPostableMonth('1990-01', '2026-12')).toBe(false);
  });

  it('accepts only real calendar days', () => {
    expect(isDay('2028-02-29')).toBe(true);
    expect(isDay('2027-02-29')).toBe(false);
    expect(isDay('2027-99-99')).toBe(false);
    expect(isDay('2027-1-1')).toBe(false);
  });
});

describe('which leases are billed', () => {
  const lease = (over: Partial<{ id: string; unitId: string; startDate: string | null; endDate: string | null; status: string; signing: string | null }>) => ({
    id: 'a', unitId: 'u1', startDate: '2026-06-01', endDate: '2027-05-31', status: 'current', signing: 'signed', ...over,
  });

  const TODAY = '2026-12-06';

  it('a future lease only once it is signed or on file; a pencilled name is not billed', () => {
    expect(isBillable(lease({ status: 'future', signing: null }), TODAY)).toBe(false);
    expect(isBillable(lease({ status: 'future', signing: 'out_for_signing' }), TODAY)).toBe(false);
    expect(isBillable(lease({ status: 'future', signing: 'signed' }), TODAY)).toBe(true);
    expect(isBillable(lease({ status: 'future', signing: 'on_file' }), TODAY)).toBe(true);
  });

  it('a past lease only once its end date has come; any lease only with a start date', () => {
    expect(isBillable(lease({ status: 'past', endDate: '2026-11-15' }), TODAY)).toBe(true);
    // Replaced or ended early in AppFolio: marked past, end date still months away.
    expect(isBillable(lease({ status: 'past', endDate: '2027-05-31' }), TODAY)).toBe(false);
    expect(isBillable(lease({ status: 'past', endDate: null }), TODAY)).toBe(false);
    expect(isBillable(lease({ startDate: null }), TODAY)).toBe(false);
  });

  it('when leases overlap, the one people live under now wins over an ended one', () => {
    const ended = lease({ id: 'ended', status: 'past', startDate: '2026-12-01', endDate: '2026-12-31' });
    const live = lease({ id: 'live', status: 'current', startDate: '2026-06-01', endDate: '2026-12-10' });
    expect(withoutOverlaps([ended, live], '2026-12')).toEqual({ billed: [live], overlapping: [ended] });
  });

  it('bills one of two overlapping leases on a unit: the one with more days, then the newer', () => {
    const old = lease({ id: 'old', startDate: '2025-06-01', endDate: null });
    const next = lease({ id: 'new', startDate: '2026-06-01' });
    expect(withoutOverlaps([old, next], '2026-06')).toEqual({ billed: [next], overlapping: [old] });
    const half = lease({ id: 'half', startDate: '2026-06-10' });
    expect(withoutOverlaps([half, next], '2026-06')).toEqual({ billed: [next], overlapping: [half] });
  });

  it('bills both when one lease follows another mid-month, and leases on other units', () => {
    const out = lease({ id: 'out', startDate: '2025-06-01', endDate: '2026-06-15' });
    const into = lease({ id: 'in', startDate: '2026-06-16' });
    const other = lease({ id: 'other', unitId: 'u2' });
    expect(withoutOverlaps([out, into, other], '2026-06').billed.map((l) => l.id).sort()).toEqual(['in', 'other', 'out']);
  });
});

describe('when rent is late', () => {
  it('a line is late once the grace days have passed since its own date', () => {
    expect(lateCutoff('2027-01-07', 5)).toBe('2027-01-01');
    expect(lateCutoff('2027-01-26', 5)).toBe('2027-01-20');
  });
});

describe('voiding a ledger line', () => {
  const line = { billingKey: 'manual:x', kind: 'charge', paidCents: 0 };
  it('allows a charge posted here with nothing paid', () => expect(ledgerLineLocked(line)).toBeNull());
  it('refuses an AppFolio line, a payment, and a part-paid charge', () => {
    expect(ledgerLineLocked({ ...line, billingKey: null })).toMatch(/AppFolio/);
    expect(ledgerLineLocked({ ...line, kind: 'payment' })).toMatch(/Only charges/);
    expect(ledgerLineLocked({ ...line, paidCents: 100 })).toMatch(/paid/);
  });
});

describe('billing settings', () => {
  it('a stored value that no longer fits falls back to its default; the others are kept', () => {
    expect(mergeSettings({ lateFeeDollars: 'fifty', lateFeeGraceDays: 7 })).toEqual({ ...settingsDefaults, lateFeeGraceDays: 7 });
    // Fewer than five grace days is not allowed in New York.
    expect(mergeSettings({ lateFeeGraceDays: 3 })).toEqual(settingsDefaults);
    expect(mergeSettings(null)).toEqual(settingsDefaults);
  });
});
