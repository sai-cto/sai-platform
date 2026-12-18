/**
 * Real Estate monthly billing, in test mode on the demo building (fake data): five apartments let
 * this lease year, this month's rent already charged (one resident has not paid it), and a parking
 * charge on two leases from this month. Test mode keeps live mode's numbers (sare.test.ts) as they are.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { withScope } from '@/core/db/scope';
import { ForbiddenError, ValidationError } from '@/core/errors';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import { ACCOUNTS, coveredDays, lateCutoff, monthOf, nextMonth } from '@/modules/sare/billing-rules';
import { leaseEntity, leasePartyEntity, ledgerEntryEntity } from '@/modules/sare/entities';
import { P } from '@/modules/sare/permissions';
import { billingPreview, lateFeesFor, postLateFees, postMonthlyCharges, runMonthlyBillingInScope } from '@/modules/sare/services/billing';
import { addLeaseCharge, addRecurringCharge, endRecurringCharge, postUtilityBill, utilityPreview, voidLedgerLine } from '@/modules/sare/services/billing-adjustments';
import { leaseLedger } from '@/modules/sare/services/money';
import { loadPortfolio, today } from '@/modules/sare/services/portfolio';
import { sareLeaseParties, sareLeases, sareLedgerEntries } from '@/modules/sare/schema';
import { addDays } from '@/modules/sare/rules';
import { settingsDefaults } from '@/modules/sare/settings';
import { USERS, asOwner, ctxFor } from './helpers';

const admin = () => ctxFor(USERS.sareAdmin, 'sare', 'sandbox');
// Staff cannot open test mode at all; these checks write nothing, so they run in live mode.
const staff = () => ctxFor(USERS.sareStaff, 'sare');
const THIS_MONTH = monthOf(today());
const NEXT_MONTH = nextMonth(THIS_MONTH);
const read = async <T>(fn: (s: Parameters<Parameters<typeof withScope>[2]>[0]) => Promise<T>) => withScope(await admin(), P.moneyRead, fn);
const preview = (month: string, day = today()) => read((s) => billingPreview(s, month, day, settingsDefaults));
const unitNamed = async (name: string) => (await read((s) => loadPortfolio(s))).units.find((u) => u.unit.name === name)!;

describe('sare billing: rent and recurring charges for a month', () => {
  it('skips rent already charged that month (by AppFolio or an earlier run) and lists what is left', async () => {
    const p = await preview(THIS_MONTH);
    expect(p.charges.filter((l) => l.kind === 'rent')).toEqual([]);
    expect(p.skipped.filter((x) => x.reason === 'already billed')).toHaveLength(5);
    const parking = p.charges.filter((l) => l.kind === 'recurring');
    expect(parking).toHaveLength(2);
    expect(parking.every((l) => l.amountCents === 7500 && l.day === `${THIS_MONTH}-01`)).toBe(true);
  });

  it('posts them once: running the month again posts nothing', async () => {
    const first = await postMonthlyCharges(await admin(), THIS_MONTH);
    expect(first).toEqual({ posted: 2, totalCents: 15000 });
    expect(await postMonthlyCharges(await admin(), THIS_MONTH)).toEqual({ posted: 0, totalCents: 0 });
    expect((await preview(THIS_MONTH)).charges).toEqual([]);
  });

  it('charges a month nobody has billed: each lease covering it, its full rent, to the rent holder', async () => {
    const leases = await read((s) => s.db.select().from(sareLeases).where(s.where(sareLeases)));
    const covering = leases.filter((l) => l.status !== 'past' && coveredDays(l, NEXT_MONTH) > 0);
    const rent = (await preview(NEXT_MONTH)).charges.filter((l) => l.kind === 'rent');
    expect(rent.map((l) => l.leaseId).sort()).toEqual(covering.map((l) => l.id).sort());
    for (const line of rent) {
      const lease = covering.find((l) => l.id === line.leaseId)!;
      expect(line.amountCents).toBe(lease.rentCents);
      expect(line.personId).not.toBeNull();
      expect(line.account).toBe('Residential Rent Revenue');
    }
  });

  it('splits a lease’s rent between roommates once their shares add up to the rent', async () => {
    const ctx = await admin();
    const a202 = await unitNamed('A202');
    const lease = a202.active!;
    const parties = await withScope(ctx, P.moneyRead, (s) => s.db.select().from(sareLeaseParties).where(and(s.where(sareLeaseParties), eq(sareLeaseParties.leaseId, lease.id), eq(sareLeaseParties.role, 'resident'))));
    expect(parties).toHaveLength(2);
    const shares = [lease.rentCents - 150000, 150000];
    await withScope(ctx, P.recordsWrite, async (s) => {
      for (const [i, party] of parties.entries()) await updateRecord(s, leasePartyEntity, party.id, { rentShareCents: shares[i] });
    });
    try {
      const month = coveredDays(lease, NEXT_MONTH) > 0 ? NEXT_MONTH : THIS_MONTH;
      const lines = (await preview(month)).charges.filter((l) => l.kind === 'rent' && l.leaseId === lease.id);
      if (month === NEXT_MONTH) {
        expect(lines.map((l) => l.amountCents).sort()).toEqual([...shares].sort());
        expect(new Set(lines.map((l) => l.personId)).size).toBe(2);
      }
    } finally {
      await withScope(ctx, P.recordsWrite, async (s) => {
        for (const party of parties) await updateRecord(s, leasePartyEntity, party.id, { rentShareCents: null });
      });
    }
  });

  it('a recurring charge is only billed while its lease covers the month, and ends when stopped', async () => {
    const ctx = await admin();
    const lease = (await unitNamed('A101')).active!;
    const added = await addRecurringCharge(ctx, lease.id, { account: 'Parking', description: 'Second parking space', amount: '40.00', fromMonth: NEXT_MONTH });
    const mine = (month: string) => preview(month).then((p) => p.charges.filter((l) => l.description.startsWith('Second parking space')));
    expect(await mine(THIS_MONTH)).toEqual([]);
    expect(await mine(NEXT_MONTH)).toHaveLength(coveredDays(lease, NEXT_MONTH) > 0 ? 1 : 0);
    await endRecurringCharge(ctx, added.id);
    expect(await mine(NEXT_MONTH)).toEqual([]);
  });
});

describe('sare billing: leases that cannot be billed', () => {
  it('a lease people live under with no start date is listed as not charged, not silently left out', async () => {
    const ctx = await admin();
    const shop = (await read((s) => loadPortfolio(s))).units.find((u) => u.property.kind === 'commercial' && !u.active)!;
    const lease = await withScope(ctx, P.recordsWrite, (s) => createRecord(s, leaseEntity, { unitId: shop.unit.id, status: 'current', rentCents: 250000, depositCents: 0 }));
    try {
      const skipped = (await preview(NEXT_MONTH)).skipped.find((x) => x.leaseId === lease.id);
      expect(skipped?.reason).toBe('no start date');
    } finally {
      await withScope(ctx, P.recordsWrite, (s) => archiveRecord(s, leaseEntity, lease.id));
    }
  });
});

describe('sare billing: late fees', () => {
  it('none within the grace days', async () => {
    expect((await preview(THIS_MONTH, `${THIS_MONTH}-06`)).lateFees).toEqual([]);
  });

  it('roommates who are charged separately and both owe get one fee for the lease, not one each', async () => {
    const ctx = await admin();
    const lease = (await unitNamed('A202')).active!;
    const parties = await read((s) => s.db.select().from(sareLeaseParties).where(and(s.where(sareLeaseParties), eq(sareLeaseParties.leaseId, lease.id), eq(sareLeaseParties.role, 'resident'))));
    const lines = await withScope(ctx, P.billingWrite, async (s) => {
      const made = [];
      for (const p of parties) made.push(await createRecord(s, ledgerEntryEntity, { leaseId: lease.id, unitId: lease.unitId, personId: p.personId, day: `${THIS_MONTH}-01`, kind: 'charge', account: 'Residential Rent Revenue', description: 'Share', amountCents: 50000, paidCents: 0, billingKey: `manual:${crypto.randomUUID()}` }));
      return made;
    });
    const fees = async () => (await preview(THIS_MONTH, `${THIS_MONTH}-07`)).lateFees.filter((l) => l.leaseId === lease.id);
    try {
      expect(await fees()).toHaveLength(1);
      expect((await fees())[0]).toMatchObject({ amountCents: 5000, personId: parties.find((p) => p.isPrimary)!.personId });
      // Only one of them owes: the fee is theirs.
      const other = parties.find((p) => !p.isPrimary)!;
      await voidLedgerLine(ctx, lines[parties.findIndex((p) => p.isPrimary)].id);
      expect((await fees())[0].personId).toBe(other.personId);
      // A fee posted (or waived) the old way, per person, counts as the lease's fee.
      const old = await withScope(ctx, P.billingWrite, (s) => createRecord(s, ledgerEntryEntity, { leaseId: lease.id, unitId: lease.unitId, personId: other.personId, day: `${THIS_MONTH}-07`, kind: 'charge', account: 'Late Fee', amountCents: 5000, paidCents: 0, billingKey: `late:${lease.id}:${THIS_MONTH}:${other.personId}` }));
      await voidLedgerLine(ctx, old.id);
      expect(await fees()).toEqual([]);
    } finally {
      await voidLedgerLine(ctx, lines[parties.findIndex((p) => !p.isPrimary)].id);
    }
  });

  it('after the grace days: one $50 fee for the lease whose rent is unpaid, posted once', async () => {
    const p = await preview(THIS_MONTH, `${THIS_MONTH}-10`);
    expect(p.lateFees).toHaveLength(1);
    expect(p.lateFees[0]).toMatchObject({ kind: 'late_fee', amountCents: 5000, account: 'Late Fee', unitName: 'A102' });
    const ctx = await admin();
    expect(await postLateFees(ctx, THIS_MONTH, `${THIS_MONTH}-10`)).toEqual({ posted: 1, totalCents: 5000 });
    expect(await postLateFees(ctx, THIS_MONTH, `${THIS_MONTH}-10`)).toEqual({ posted: 0, totalCents: 0 });
  });
});

describe('sare billing: utility bills', () => {
  const bill = { month: THIS_MONTH, description: 'Water (test bill)', total: '100.00', split: 'apartment' };

  it('splits a bill across the apartments occupied that month, adding up to the bill', async () => {
    const lines = await read((s) => utilityPreview(s, bill));
    expect(lines).toHaveLength(5);
    expect(lines.reduce((a, l) => a + l.amountCents, 0)).toBe(10000);
    expect(lines.every((l) => l.account === 'Utility Reimbursement Fee')).toBe(true);
  });

  it('by resident, the apartment with two residents pays twice as much', async () => {
    const lines = await read((s) => utilityPreview(s, { ...bill, split: 'resident' }));
    const a202 = lines.find((l) => l.unitName === 'A202')!;
    const other = lines.find((l) => l.unitName === 'A101')!;
    expect(Math.abs(a202.amountCents - 2 * other.amountCents)).toBeLessThanOrEqual(2);
  });

  it('posts the bill once', async () => {
    const ctx = await admin();
    expect(await postUtilityBill(ctx, bill)).toEqual({ posted: 5, totalCents: 10000 });
    expect(await postUtilityBill(ctx, bill)).toEqual({ posted: 0, totalCents: 0 });
  });

  it('a voided bill is not posted again, but the corrected bill is', async () => {
    const ctx = await admin();
    const typo = { ...bill, description: 'Gas (test bill)', total: '60.00' };
    expect((await postUtilityBill(ctx, typo)).posted).toBe(5);
    const posted = await read((s) => utilityPreview(s, typo));
    const lines = await read((s) => s.db.select().from(sareLedgerEntries).where(and(s.where(sareLedgerEntries), inArray(sareLedgerEntries.billingKey, posted.map((l) => l.key)))));
    for (const line of lines) await voidLedgerLine(ctx, line.id);
    expect(await postUtilityBill(ctx, typo)).toEqual({ posted: 0, totalCents: 0 });
    expect(await postUtilityBill(ctx, { ...typo, total: '1,060.00' })).toEqual({ posted: 5, totalCents: 106000 });
  });

  it('refuses a bill with no amount or an unknown split', async () => {
    const ctx = await admin();
    await expect(postUtilityBill(ctx, { ...bill, total: '0' })).rejects.toBeInstanceOf(ValidationError);
    await expect(postUtilityBill(ctx, { ...bill, split: 'square-feet' })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('sare billing: a charge or credit on one lease, and voiding', () => {
  it('a credit lowers what the lease owes; voiding it puts it back', async () => {
    const ctx = await admin();
    const lease = (await unitNamed('A102')).active!;
    const owed = async () => (await read((s) => leaseLedger(s, lease.id))).owedTodayCents;
    const before = await owed();
    const credit = await addLeaseCharge(ctx, lease.id, { account: 'Residential Rent Revenue', description: 'Goodwill credit', amount: '25.00', day: today(), credit: 'on' });
    expect(credit.amountCents).toBe(-2500);
    expect(await owed()).toBe(before - 2500);
    await voidLedgerLine(ctx, credit.id);
    expect(await owed()).toBe(before);
  });

  it('only lines posted here can be voided, never an imported one: not from the lease, not from the Data tab', async () => {
    const ctx = await admin();
    const lease = (await unitNamed('A101')).active!;
    // A line as the AppFolio import writes it: no billing key.
    const imported = await withScope(ctx, P.billingWrite, (s) =>
      createRecord(s, ledgerEntryEntity, { leaseId: lease.id, unitId: lease.unitId, day: today(), kind: 'charge', account: 'Cleaning', description: 'Imported cleaning', amountCents: 1000, paidCents: 0 }),
    );
    await expect(voidLedgerLine(ctx, imported.id)).rejects.toBeInstanceOf(ValidationError);
    await expect(withScope(ctx, P.billingWrite, (s) => archiveRecord(s, ledgerEntryEntity, imported.id))).rejects.toBeInstanceOf(ValidationError);
  });

  it('a part-paid charge posted here cannot be voided either', async () => {
    const ctx = await admin();
    const lease = (await unitNamed('A101')).active!;
    const charge = await addLeaseCharge(ctx, lease.id, { account: 'Key Fee', description: 'Replacement key', amount: '40', day: today() });
    await withScope(ctx, P.billingWrite, (s) => updateRecord(s, ledgerEntryEntity, charge.id, { paidCents: 1000 }));
    await expect(voidLedgerLine(ctx, charge.id)).rejects.toBeInstanceOf(ValidationError);
  });

  it('a rent credit does not count as the month’s rent: the rent is still charged', async () => {
    const ctx = await admin();
    const lease = (await unitNamed('A101')).active!;
    if (coveredDays(lease, NEXT_MONTH) === 0) return;
    const credit = await addLeaseCharge(ctx, lease.id, { account: 'Residential Rent Revenue', description: 'Early credit', amount: '100', day: `${NEXT_MONTH}-03`, credit: 'on' });
    try {
      expect((await preview(NEXT_MONTH)).charges.some((l) => l.kind === 'rent' && l.leaseId === lease.id)).toBe(true);
    } finally {
      await voidLedgerLine(ctx, credit.id);
    }
  });

  it('refuses an impossible date and a recurring charge on the rent or late-fee account', async () => {
    const ctx = await admin();
    const lease = (await unitNamed('A101')).active!;
    await expect(addLeaseCharge(ctx, lease.id, { account: 'Key Fee', description: 'Keys', amount: '75', day: '2027-02-30' })).rejects.toBeInstanceOf(ValidationError);
    await expect(addLeaseCharge(ctx, lease.id, { account: 'Key Fee', description: 'Keys', amount: '75', day: '1990-01-01' })).rejects.toBeInstanceOf(ValidationError);
    await expect(addRecurringCharge(ctx, lease.id, { account: 'late fee', description: 'Monthly late fee', amount: '50', fromMonth: NEXT_MONTH })).rejects.toBeInstanceOf(ValidationError);
    await expect(addRecurringCharge(ctx, lease.id, { account: 'Residential Rent Revenue', description: 'Rent', amount: '50', fromMonth: NEXT_MONTH })).rejects.toBeInstanceOf(ValidationError);
  });

  it('refuses a charge with no amount, no description or an unknown account', async () => {
    const ctx = await admin();
    const lease = (await unitNamed('A101')).active!;
    await expect(addLeaseCharge(ctx, lease.id, { account: 'Key Fee', description: 'Keys', amount: '' })).rejects.toBeInstanceOf(ValidationError);
    await expect(addLeaseCharge(ctx, lease.id, { account: 'Key Fee', description: '', amount: '75' })).rejects.toBeInstanceOf(ValidationError);
    await expect(addLeaseCharge(ctx, lease.id, { account: 'Anything', description: 'Keys', amount: '75' })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('sare billing: who may bill', () => {
  it('staff (no money by default) can neither see nor post billing', async () => {
    const ctx = await staff();
    await expect(withScope(ctx, P.moneyRead, (s) => billingPreview(s, THIS_MONTH, today(), settingsDefaults))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(postMonthlyCharges(ctx, NEXT_MONTH)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(postLateFees(ctx, THIS_MONTH)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('sare billing: the scheduled run', () => {
  it('posts nothing for late fees while automatic late fees are off', async () => {
    const ctx = await admin();
    const note = await withScope(ctx, P.moneyRead, (s) => runMonthlyBillingInScope(s, new Date(`${THIS_MONTH}-20T15:00:00Z`), { ...settingsDefaults, autoLateFees: false }));
    expect(note).toMatch(/late fees off/);
  });
});

describe('sare billing: which leases are billed', () => {
  // An empty shop, found once: a lease added in a test makes it look let.
  let shop: string | null = null;
  const shopId = async () => (shop ??= (await read((s) => loadPortfolio(s))).units.find((u) => u.property.kind === 'commercial' && !u.active)!.unit.id);
  type LeaseValues = { status: 'current' | 'future'; startDate: string; endDate?: string | null; signing?: 'signed' | null };
  const newLease = async (values: LeaseValues) => {
    const unitId = await shopId();
    return withScope(await admin(), P.recordsWrite, (s) => createRecord(s, leaseEntity, { unitId, rentCents: 100000, depositCents: 0, ...values }));
  };
  const drop = async (...ids: string[]) => withScope(await admin(), P.recordsWrite, async (s) => { for (const id of ids) await archiveRecord(s, leaseEntity, id); });

  it('a future lease is billed only once it is signed', async () => {
    const lease = await newLease({ status: 'future', startDate: `${NEXT_MONTH}-01`, signing: null });
    try {
      const p = await preview(NEXT_MONTH);
      expect(p.charges.some((l) => l.leaseId === lease.id)).toBe(false);
      expect(p.skipped.find((x) => x.leaseId === lease.id)?.reason).toBe('not signed');
      await withScope(await admin(), P.recordsWrite, (s) => updateRecord(s, leaseEntity, lease.id, { signing: 'signed' }));
      expect((await preview(NEXT_MONTH)).charges.filter((l) => l.leaseId === lease.id)).toHaveLength(1);
    } finally {
      await drop(lease.id);
    }
  });

  it('two leases overlapping on one unit: only one is billed, the other is listed to fix', async () => {
    const stale = await newLease({ status: 'current', startDate: `${THIS_MONTH}-01`, endDate: null });
    const fresh = await newLease({ status: 'current', startDate: `${NEXT_MONTH}-01`, endDate: null });
    try {
      const p = await preview(NEXT_MONTH);
      expect(p.charges.filter((l) => l.leaseId === fresh.id)).toHaveLength(1);
      expect(p.charges.some((l) => l.leaseId === stale.id)).toBe(false);
      expect(p.skipped.find((x) => x.leaseId === stale.id)?.reason).toBe('overlaps another lease');
    } finally {
      await drop(stale.id, fresh.id);
    }
  });

  it('a lease starting mid-month is not late until the grace days after its own start', async () => {
    const start = `${THIS_MONTH}-20`;
    const lease = await newLease({ status: 'current', startDate: start, endDate: null });
    const ctx = await admin();
    const lateOn = (day: string) => read((s) => billingPreview(s, THIS_MONTH, day, { ...settingsDefaults, lateFeesOnCommercial: true })).then((p) => p.lateFees.filter((l) => l.leaseId === lease.id));
    try {
      await postMonthlyCharges(ctx, THIS_MONTH);
      expect(await lateOn(`${THIS_MONTH}-10`)).toEqual([]);
      expect(await lateOn(addDays(start, 5))).toEqual([]);
      expect(await lateOn(addDays(start, 6))).toHaveLength(1);
    } finally {
      await drop(lease.id);
    }
  });

  it('rent of a lease that started in a month’s last days is found by the next month’s run, and nothing older', async () => {
    const start = `${THIS_MONTH}-28`;
    const lease = await newLease({ status: 'current', startDate: start, endDate: null });
    const charge = (day: string) => withScope(ctx, P.billingWrite, (s) => createRecord(s, ledgerEntryEntity, { leaseId: lease.id, unitId: lease.unitId, day, kind: 'charge', account: ACCOUNTS.commercialRent, amountCents: 10000, paidCents: 0 }));
    const ctx = await admin();
    const lateLines = (settings = { ...settingsDefaults, lateFeesOnCommercial: true }) => read((s) => lateFeesFor(s, THIS_MONTH, addDays(start, 6), settings, lateCutoff(addDays(`${NEXT_MONTH}-01`, -1), 5))).then((all) => all.filter((l) => l.leaseId === lease.id));
    try {
      const old = await charge(`${THIS_MONTH}-01`);
      expect(await lateLines()).toEqual([]);
      const fresh = await charge(start);
      expect(await lateLines()).toHaveLength(1);
      await asOwner((sql) => sql`delete from sare_ledger_entries where id = any(${[old.id, fresh.id]})`);
    } finally {
      await drop(lease.id);
    }
  });
});

describe('sare billing: limits on posting', () => {
  it('refuses a month far in the past or future, and late fees for a month not started', async () => {
    const ctx = await admin();
    await expect(postMonthlyCharges(ctx, '2099-01')).rejects.toBeInstanceOf(ValidationError);
    await expect(postMonthlyCharges(ctx, '1990-01')).rejects.toBeInstanceOf(ValidationError);
    await expect(postMonthlyCharges(ctx, nextMonth(NEXT_MONTH))).rejects.toBeInstanceOf(ValidationError);
    await expect(postLateFees(ctx, NEXT_MONTH)).rejects.toBeInstanceOf(ValidationError);
  });
});
