/** Matching what Stripe paid out with the portal's payments and the bank. Stripe is a fake here; nothing leaves this machine. */
import type Stripe from 'stripe';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { withScope } from '@/core/db/scope';
import { ForbiddenError } from '@/core/errors';
import { P } from '@/modules/sare/permissions';
import { addTestMethod } from '@/modules/sare/portal/methods';
import { pretendBankAnswer, refundPayment } from '@/modules/sare/portal/office-payments';
import { payNow } from '@/modules/sare/portal/payments';
import { getPayout, lastCheck, listPayouts, markSeen, notPaidOut, payoutsConnected, pretendPayout, syncPayouts, unmarkSeen } from '@/modules/sare/portal/payouts';
import { setStripeForTests } from '@/modules/sare/portal/providers/stripe';
import { sarePayouts, sareRentPayments } from '@/modules/sare/portal/schema';
import { today } from '@/modules/sare/services/portfolio';
import { USERS, asOwner, ctxFor } from './helpers';
import { cleanUp, household, office, portalSettings, resident } from './sare-portal-helpers';

const nowSeconds = () => Math.floor(Date.now() / 1000);
async function* each<T>(list: T[]) { yield* list; }

/** Somebody's cleared payment; with `stripeRef` it counts as made through Stripe. */
async function cleared(stripeRef?: string): Promise<{ id: string; cents: number }> {
  const home = await household([{ role: 'resident' }]);
  const r = await resident(home.people[0].email);
  const method = await addTestMethod(r, 'bank');
  const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: home.rentCents, methodId: method.id, key: crypto.randomUUID() });
  await pretendBankAnswer(await office(), paymentId, 'clear');
  if (stripeRef) await asOwner((sql) => sql`update sare_rent_payments set provider = 'stripe', provider_ref = ${stripeRef} where id = ${paymentId}`);
  return { id: paymentId, cents: home.rentCents };
}
const read = async <T>(fn: (s: Parameters<Parameters<typeof withScope>[2]>[0]) => Promise<T>) => withScope(await office(), P.moneyRead, fn);
const byRef = async (ref: string) => {
  const [row] = await read((s) => s.db.select().from(sarePayouts).where(and(s.where(sarePayouts), eq(sarePayouts.payoutRef, ref))));
  return row ? read((s) => getPayout(s, row.id)) : null;
};

function connect(payouts: object[], txns: Record<string, object[]>) {
  vi.stubEnv('RENT_PAYMENTS_PROVIDER', 'stripe');
  vi.stubEnv('STRIPE_RENT_SECRET_KEY', ['sk', 'test', 'x'].join('_'));
  const list = vi.fn(({ payout }: { payout: string }) => each(txns[payout] ?? []));
  const listPayouts = vi.fn<(filter: { created: { gte: number } }) => AsyncGenerator<object>>(() => each(payouts));
  setStripeForTests({ payouts: { list: listPayouts }, balanceTransactions: { list } } as unknown as Stripe);
  return { list, listPayouts };
}
const payout = (id: string, amount: number, more: object = {}) => ({ id, amount, status: 'paid', automatic: true, created: nowSeconds(), arrival_date: nowSeconds(), failure_message: null, ...more });
const txn = (id: string, type: string, amount: number, fee: number, source: object | null) => ({ id, type, amount, fee, net: amount - fee, description: null, source });

beforeAll(() => portalSettings());
afterEach(() => {
  setStripeForTests(undefined);
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await asOwner(async (sql) => {
    // The sample rows stay: other test files use them.
    await sql`delete from sare_payout_items where payout_id in (select id from sare_payouts where payout_ref not like 'sim_po_seed%')`;
    await sql`delete from sare_provider_events where event_id = 'payout-check'`;
    await sql`delete from sare_payouts where payout_ref not like 'sim_po_seed%'`;
  });
  await cleanUp();
});

describe('sare payouts from Stripe', () => {
  it('are read once, matched to the payments in them, and add up', async () => {
    const ref = `pi_${crypto.randomUUID()}`;
    const paid = await cleared(ref);
    const id = `po_${crypto.randomUUID()}`;
    const { list, listPayouts } = connect([payout(id, paid.cents - 500)], { [id]: [txn('txn_1', 'payment', paid.cents, 500, { object: 'charge', payment_intent: ref }), txn('txn_p', 'payout', -(paid.cents - 500), 0, null)] });
    expect(await syncPayouts(await office())).toBe(1);
    expect(await syncPayouts(await office())).toBe(0);
    expect(list).toHaveBeenCalledTimes(1);
    // Without the expanded source nothing could be matched; and the first read goes back to the start.
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ payout: id, expand: ['data.source'] }));
    expect(listPayouts.mock.calls.map(([filter]) => filter.created.gte > 0)).toEqual([false, true]);
    const row = (await byRef(id))!;
    expect(row.problems).toEqual([]);
    expect(row.feesCents).toBe(500);
    expect(row.items.map((i) => [i.kind, i.paymentId])).toEqual([['payment', paid.id]]);
  });

  it('show a bank return Stripe knows and the portal does not', async () => {
    const ref = `pi_${crypto.randomUUID()}`;
    const paid = await cleared(ref);
    const id = `po_${crypto.randomUUID()}`;
    connect([payout(id, -paid.cents)], { [id]: [txn('txn_2', 'adjustment', -paid.cents, 0, { object: 'dispute', payment_intent: ref })] });
    await syncPayouts(await office());
    expect((await byRef(id))!.problems[0]).toContain('still shows it as paid');
  });

  it('follow a payout that fails after it was sent, and lines that come late', async () => {
    const id = `po_${crypto.randomUUID()}`;
    connect([payout(id, 1000)], {});
    await syncPayouts(await office());
    expect((await byRef(id))!.problems[0]).toContain('add up to $0.00');
    connect([payout(id, 1000, { status: 'failed', failure_message: 'Account closed' })], { [id]: [txn('txn_3', 'charge', 1000, 0, null)] });
    await syncPayouts(await office());
    const row = (await byRef(id))!;
    expect(row.place).toBe('failed');
    expect(row.items).toHaveLength(1);
    await expect(markSeen(await office(), row.payout.id, { day: today(), amount: '10' })).rejects.toThrow('This payout failed');
  });

  it('go on after one that cannot be read, and tell the managers', async () => {
    const [bad, good] = [`po_${crypto.randomUUID()}`, `po_${crypto.randomUUID()}`];
    const { list } = connect([payout(bad, 1000), payout(good, 1000)], { [good]: [txn('txn_4', 'charge', 1000, 0, null)] });
    list.mockImplementationOnce(() => { throw new Error('Stripe is down'); });
    await expect(syncPayouts(await office())).rejects.toThrow('Stripe is down');
    expect(await byRef(good)).not.toBeNull();
    expect((await read(lastCheck))!.problem).toContain(bad);
    await syncPayouts(await office());
    expect((await read(lastCheck))!.problem).toBeNull();
  });

  it('do nothing until Stripe is connected, or with a key of the wrong kind', async () => {
    vi.stubEnv('STRIPE_RENT_LIVE_SECRET_KEY', ['sk', 'test', 'x'].join('_'));
    expect(payoutsConnected('sandbox')).toBe(false);
    expect(payoutsConnected('live')).toBe(false);
    await expect(syncPayouts(await office())).rejects.toThrow('not connected');
  });
});

describe('sare payouts in test mode, and the bank', () => {
  it('pay out what has cleared once, with refunds and returns taken off', async () => {
    const [kept, refunded, returned] = [await cleared(), await cleared(), await cleared()];
    await refundPayment(await office(), refunded.id, { amount: '', reason: 'Paid twice' });
    await pretendBankAnswer(await office(), returned.id, 'return');
    expect((await read(notPaidOut)).map((w) => w.payment.id)).toEqual(expect.arrayContaining([kept.id, refunded.id, returned.id]));
    await pretendPayout(await office());
    const { rows } = await read((s) => listPayouts(s, 1));
    const row = rows.find((r) => r.items.some((i) => i.paymentId === kept.id))!;
    expect(row.problems).toEqual([]);
    expect(row.payout.amountCents).toBe(row.items.reduce((sum, i) => sum + i.netCents, 0));
    expect((await read(notPaidOut)).map((w) => w.payment.id)).not.toContain(kept.id);
    await expect(pretendPayout(await office())).rejects.toThrow('Nothing has cleared');
  });

  it('take a refund and a return off a later payout than the payment', async () => {
    const [refunded, returned, later] = [await cleared(), await cleared(), await cleared()];
    await asOwner((sql) => sql`update sare_rent_payments set status = 'processing' where id = ${later.id}`);
    await pretendPayout(await office());
    await refundPayment(await office(), refunded.id, { amount: '100', reason: 'Goodwill' });
    await pretendBankAnswer(await office(), returned.id, 'return');
    await expect(pretendPayout(await office())).rejects.toThrow('Nothing has cleared');
    await asOwner((sql) => sql`update sare_rent_payments set status = 'succeeded', amount_cents = 900000 where id = ${later.id}`);
    await pretendPayout(await office());
    const [row] = (await read((s) => listPayouts(s, 1))).rows;
    expect(row.items.map((i) => [i.kind, i.grossCents]).sort()).toEqual([['payment', 900000], ['refund', -10000], ['return', -returned.cents]]);
    expect(row.problems).toEqual([]);
  });

  it('are ticked off with the bank’s own amount, which is flagged when it differs', async () => {
    await cleared();
    await pretendPayout(await office());
    const { payout: p } = (await read((s) => listPayouts(s, 1))).rows[0];
    const ctx = await office();
    await expect(markSeen(ctx, p.id, { day: '2020-01-01', amount: '10' })).rejects.toThrow('before Stripe sent it');
    expect(await markSeen(ctx, p.id, { day: today(), amount: ((p.amountCents - 100) / 100).toFixed(2) })).toContain('$1.00 less');
    expect((await read((s) => getPayout(s, p.id))).problems[0]).toContain('The bank shows');
    await unmarkSeen(ctx, p.id);
    expect(await markSeen(ctx, p.id, { day: today(), amount: (p.amountCents / 100).toFixed(2) })).toBe('Matched with the bank.');
    expect(await read((s) => getPayout(s, p.id))).toMatchObject({ place: 'seen', problems: [] });
  });

  it('are the managers’ business only', async () => {
    const staff = await ctxFor(USERS.sareStaff, 'sare');
    await expect(withScope(staff, P.moneyRead, (s) => listPayouts(s, 1))).rejects.toThrow(ForbiddenError);
    await expect(syncPayouts(staff)).rejects.toThrow(ForbiddenError);
  });

  it('never change a payment or a lease', async () => {
    const paid = await cleared();
    const before = await read((s) => s.db.select().from(sareRentPayments).where(eq(sareRentPayments.id, paid.id)));
    await pretendPayout(await office());
    expect(await read((s) => s.db.select().from(sareRentPayments).where(eq(sareRentPayments.id, paid.id)))).toEqual(before);
  });
});
