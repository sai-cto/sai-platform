/** Moving leases from AppFolio to the console: one of them bills a lease, never both, and no payment gets lost between them. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withScope } from '@/core/db/scope';
import { ForbiddenError } from '@/core/errors';
import { createRecord } from '@/core/records/records';
import { monthOf, nextMonth } from '@/modules/sare/billing-rules';
import { ledgerEntryEntity } from '@/modules/sare/entities';
import { P } from '@/modules/sare/permissions';
import { recordReceivedPayment, reverseReceivedPayment } from '@/modules/sare/portal/office-payments';
import { moneyFor, payNow } from '@/modules/sare/portal/payments';
import { addDays } from '@/modules/sare/rules';
import { sareLeases, sareLedgerEntries } from '@/modules/sare/schema';
import { billingPreview, lateFeesFor, monthlyCharges, postLines } from '@/modules/sare/services/billing';
import { addLeaseCharge, postUtilityBill, utilityPreview } from '@/modules/sare/services/billing-adjustments';
import { today } from '@/modules/sare/services/portfolio';
import { latePayments, settleLatePayment, switchAllLeases, switchBack, switchLease } from '@/modules/sare/services/switchover';
import { settingsDefaults } from '@/modules/sare/settings';
import { USERS, asOwner, ctxFor } from './helpers';
import { cleanUp, household, office, portalSettings, resident, type Household } from './sare-portal-helpers';

const THIS = monthOf(today());
const NEXT = nextMonth(THIS);
const FAR = '2099-05-31';

/** A lease as the importer leaves it: an AppFolio key, and AppFolio's charge for this month. */
async function imported(options: { charged?: boolean } = {}): Promise<Household> {
  const home = await household([{ role: 'resident' }], { billed: false, endDate: FAR });
  await asOwner((sql) => sql`update sare_leases set af_key = ${`lease:${home.leaseId}`} where id = ${home.leaseId}`);
  if (options.charged !== false) await appFolioLine(home, 'charge', `${THIS}-01`);
  return home;
}
async function appFolioLine(home: Household, kind: 'charge' | 'payment', day: string, cents = home.rentCents): Promise<string> {
  const line = await withScope(await office(), P.billingWrite, (s) =>
    createRecord(s, ledgerEntryEntity, { leaseId: home.leaseId, unitId: home.unitId, personId: home.people[0].id, day, kind, account: kind === 'charge' ? 'Residential Rent Revenue' : null, amountCents: cents, paidCents: kind === 'charge' ? 0 : null }));
  await asOwner((sql) => sql`update sare_ledger_entries set af_key = ${`${kind}:${line.id}`} where id = ${line.id}`);
  return line.id;
}
const read = async <T>(fn: (s: Parameters<Parameters<typeof withScope>[2]>[0]) => Promise<T>) => withScope(await office(), P.moneyRead, fn);
const planned = async (home: Household, month: string) => {
  const p = await read((s) => billingPreview(s, month, today(), settingsDefaults));
  return { charges: p.charges.filter((l) => l.leaseId === home.leaseId), skipped: p.skipped.filter((x) => x.leaseId === home.leaseId).map((x) => x.reason) };
};
const line = async (id: string) => (await read((s) => s.db.select().from(sareLedgerEntries).where(eq(sareLedgerEntries.id, id))))[0];

beforeAll(() => portalSettings());
afterAll(cleanUp);

describe('sare switchover: who bills a lease', () => {
  it('never bills a lease AppFolio runs, and says so', async () => {
    const home = await imported({ charged: false });
    expect(await planned(home, THIS)).toEqual({ charges: [], skipped: ['AppFolio bills it'] });
    expect(await planned(home, NEXT)).toEqual({ charges: [], skipped: ['AppFolio bills it'] });
  });

  it('bills it from the month it was switched, and not before', async () => {
    const home = await imported({ charged: false });
    await switchLease(await office(), home.leaseId, NEXT);
    expect((await planned(home, THIS)).skipped).toEqual(['AppFolio bills it']);
    expect((await planned(home, NEXT)).charges.map((l) => l.amountCents)).toEqual([home.rentCents]);
  });

  it('refuses a month AppFolio has already charged, so it cannot be charged twice', async () => {
    const home = await imported();
    await expect(switchLease(await office(), home.leaseId, THIS)).rejects.toThrow('already charged');
    await switchLease(await office(), home.leaseId, NEXT);
    await expect(switchLease(await office(), home.leaseId, NEXT)).rejects.toThrow('already runs');
  });

  it('refuses a month that is over, far off, or not a month', async () => {
    const home = await imported();
    for (const month of ['2020-01', '2099-01', 'soon']) await expect(switchLease(await office(), home.leaseId, month)).rejects.toThrow(/month/i);
  });

  it('switches every lease at once, and names those AppFolio charged already', async () => {
    const free = await imported({ charged: false });
    const charged = await imported();
    const { switched, left } = await switchAllLeases(await office(), THIS);
    expect(switched).toBeGreaterThanOrEqual(1);
    expect(left.length).toBeGreaterThanOrEqual(1);
    const rows = await read((s) => s.db.select({ id: sareLeases.id, from: sareLeases.billedHereFrom }).from(sareLeases).where(s.where(sareLeases)));
    expect(rows.find((r) => r.id === free.leaseId)?.from).toBe(THIS);
    expect(rows.find((r) => r.id === charged.leaseId)?.from).toBeNull();
  });

  it('goes back to AppFolio only while nothing was charged here', async () => {
    const home = await imported({ charged: false });
    await switchLease(await office(), home.leaseId, THIS);
    await switchBack(await office(), home.leaseId);
    expect((await planned(home, THIS)).skipped).toEqual(['AppFolio bills it']);
    await switchLease(await office(), home.leaseId, THIS);
    await addLeaseCharge(await office(), home.leaseId, { account: 'Cleaning', description: 'Cleaning', amount: '50' });
    await expect(switchBack(await office(), home.leaseId)).rejects.toThrow('cannot go back');
  });

  it('needs a manager', async () => {
    const home = await imported();
    await expect(switchLease(await ctxFor(USERS.sareStaff, 'sare'), home.leaseId, NEXT)).rejects.toThrow(ForbiddenError);
  });
});

describe('sare switchover: money on a lease AppFolio still runs', () => {
  it('is not taken or charged here', async () => {
    const home = await imported();
    const ctx = await office();
    await expect(addLeaseCharge(ctx, home.leaseId, { account: 'Cleaning', description: 'Cleaning', amount: '50' })).rejects.toThrow('AppFolio still runs');
    await expect(recordReceivedPayment(ctx, home.leaseId, { personId: home.people[0].id, amount: '50', type: 'Check', reference: '', day: today() })).rejects.toThrow('AppFolio still runs');
    const r = await resident(home.people[0].email);
    expect((await moneyFor(r, r.leases[0])).open).toBe(false);
    await expect(payNow(r, { leaseId: home.leaseId, amountCents: 5000, methodId: crypto.randomUUID(), key: crypto.randomUUID() })).rejects.toThrow('aren’t open for this lease');
  });

  it('keeps its part of a utility bill, but leaves it for AppFolio to charge', async () => {
    const home = await imported();
    const bill = { month: THIS, description: `Water ${home.unitId}`, total: '1000', split: 'apartment', day: '' };
    const all = await read((s) => utilityPreview(s, bill));
    const mine = all.find((l) => l.leaseId === home.leaseId)!;
    expect(mine.inAppFolio).toBe(true);
    expect(all.reduce((a, l) => a + l.amountCents, 0)).toBe(100000);
    const posted = await postUtilityBill(await office(), bill);
    expect(posted.posted).toBe(all.filter((l) => !l.inAppFolio).length);
    expect(await read((s) => s.db.select().from(sareLedgerEntries).where(eq(sareLedgerEntries.billingKey, mine.key)))).toEqual([]);
    await asOwner((sql) => sql`delete from sare_ledger_entries where description like ${`${bill.description}%`}`);
  });
});

describe('sare switchover: a payment that still reaches AppFolio', () => {
  async function paidThere(): Promise<{ home: Household; payment: string; rent: string }> {
    const home = await imported({ charged: false });
    await switchLease(await office(), home.leaseId, THIS);
    const ctx = await office();
    // Only this household: the other leases in test mode belong to other tests.
    await withScope(ctx, P.billingWrite, async (s) => postLines(s, (await monthlyCharges(s, THIS, settingsDefaults)).charges.filter((l) => l.leaseId === home.leaseId)));
    const [rent] = await read((s) => s.db.select().from(sareLedgerEntries).where(eq(sareLedgerEntries.leaseId, home.leaseId)));
    return { home, rent: rent.id, payment: await appFolioLine(home, 'payment', today()) };
  }

  it('waits for a manager, and no late fee is charged meanwhile', async () => {
    const { home, payment } = await paidThere();
    expect((await read((s) => latePayments(s))).map((p) => p.id)).toContain(payment);
    const fees = await read((s) => lateFeesFor(s, THIS, addDays(`${THIS}-01`, 10), settingsDefaults));
    expect(fees.some((f) => f.leaseId === home.leaseId)).toBe(false);
  });

  it('pays the rent charged here once a manager says so, and cannot be reversed as if it came in here', async () => {
    const { payment, rent, home } = await paidThere();
    await settleLatePayment(await office(), payment, true);
    expect((await line(rent)).paidCents).toBe(home.rentCents);
    expect((await read((s) => latePayments(s))).map((p) => p.id)).not.toContain(payment);
    await expect(settleLatePayment(await office(), payment, true)).rejects.toThrow('no longer waiting');
    await expect(reverseReceivedPayment(await office(), payment)).rejects.toThrow('Only a check or cash');
  });

  it('changes nothing here when it paid an older AppFolio charge', async () => {
    const { payment, rent } = await paidThere();
    await settleLatePayment(await office(), payment, false);
    expect((await line(rent)).paidCents).toBe(0);
    expect((await read((s) => latePayments(s))).map((p) => p.id)).not.toContain(payment);
  });
});
