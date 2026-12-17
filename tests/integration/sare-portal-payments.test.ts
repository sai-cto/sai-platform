/** Resident portal: money. What is charged, when it reaches the ledger, and that it happens once. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withScope } from '@/core/db/scope';
import { ForbiddenError, ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import { monthOf, nextMonth } from '@/modules/sare/billing-rules';
import { leaseEntity, leasePartyEntity } from '@/modules/sare/entities';
import { P } from '@/modules/sare/permissions';
import type { Resident } from '@/modules/sare/portal/access';
import { runAutopays, saveAutopay, stopAutopay } from '@/modules/sare/portal/autopay';
import { paymentsOpen } from '@/modules/sare/portal/config';
import { addTestMethod, listMethods, removeMethod } from '@/modules/sare/portal/methods';
import { pretendBankAnswer, recordReceivedPayment, refundPayment, reverseReceivedPayment } from '@/modules/sare/portal/office-payments';
import { catchUpPayments, DoublePaymentError, getPayment, leaseHistory, moneyFor, payNow } from '@/modules/sare/portal/payments';
import { simulator } from '@/modules/sare/portal/providers/simulator';
import { sendRentRemindersInScope } from '@/modules/sare/portal/reminders';
import { sareAutopays, sareRentPayments } from '@/modules/sare/portal/schema';
import { handleProviderEvent } from '@/modules/sare/portal/webhook';
import { listNotices } from '@/modules/sare/portal/notices';
import { receiptPdf, statementPdf } from '@/modules/sare/portal/pdfs';
import { sareLeaseParties, sareLedgerEntries } from '@/modules/sare/schema';
import { addLeaseCharge, CHARGE_ACCOUNTS } from '@/modules/sare/services/billing-adjustments';
import { today } from '@/modules/sare/services/portfolio';
import { settingsDefaults } from '@/modules/sare/settings';
import { USERS, ctxFor, systemContext } from './helpers';
import { cleanUp, household, office, portalCtx, portalSettings, resident, type Household } from './sare-portal-helpers';

const RENT = 180000;
const key = () => crypto.randomUUID();
const balance = async (r: Resident) => (await moneyFor(r, r.leases[0])).balance;
const ledger = async (h: Household) =>
  withScope(await office(), P.moneyRead, (s) => s.db.select().from(sareLedgerEntries).where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.leaseId, h.leaseId))));

let home: Household;
let r: Resident;
beforeAll(() => portalSettings());
beforeEach(async () => {
  vi.restoreAllMocks();
  home = await household([{ role: 'resident' }], { rentCents: RENT });
  r = await resident(home.people[0].email);
});
afterAll(cleanUp);

describe('paying rent', () => {
  it('a bank payment counts as on its way, and reaches the ledger only when it clears', async () => {
    const bank = await addTestMethod(r, 'bank');
    expect((await balance(r)).dueCents).toBe(RENT);
    const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: RENT, methodId: bank.id, key: key() });
    expect(await getPayment(r, paymentId)).toMatchObject({ status: 'processing', feeCents: 0 });
    expect(await balance(r)).toMatchObject({ dueCents: 0, owedCents: RENT, pendingCents: RENT });
    expect((await ledger(home)).filter((l) => l.kind === 'payment')).toEqual([]);

    await pretendBankAnswer(await office(), paymentId, 'clear');
    expect(await getPayment(r, paymentId)).toMatchObject({ status: 'succeeded' });
    expect(await balance(r)).toMatchObject({ dueCents: 0, owedCents: 0, pendingCents: 0 });
    const lines = await ledger(home);
    expect(lines.find((l) => l.kind === 'charge')).toMatchObject({ paidCents: RENT });
    expect(lines.filter((l) => l.kind === 'payment')).toHaveLength(1);
    expect((await listNotices(r)).rows.map((n) => n.title)).toContain('Payment received: $1,800.00');
  });

  it('a credit card costs at most 3%, and the fee is never put on the ledger; debit costs nothing', async () => {
    const credit = await addTestMethod(r, 'credit');
    const debit = await addTestMethod(r, 'debit');
    const one = await payNow(r, { leaseId: home.leaseId, amountCents: 100000, methodId: credit.id, key: key() });
    const paid = await getPayment(r, one.paymentId);
    expect(paid.status).toBe('succeeded');
    expect(paid.feeCents).toBeGreaterThan(0);
    expect(paid.feeCents).toBeLessThanOrEqual(3000);
    const two = await payNow(r, { leaseId: home.leaseId, amountCents: 80000, methodId: debit.id, key: key() });
    expect((await getPayment(r, two.paymentId)).feeCents).toBe(0);
    expect((await ledger(home)).filter((l) => l.kind === 'payment').map((l) => l.amountCents).sort()).toEqual([100000, 80000].sort());
    expect((await balance(r)).dueCents).toBe(0);
  });

  it('a declined card charges nothing and leaves the balance open', async () => {
    const card = await addTestMethod(r, 'declined');
    const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: RENT, methodId: card.id, key: key() });
    expect((await getPayment(r, paymentId)).status).toBe('failed');
    expect((await balance(r)).dueCents).toBe(RENT);
  });

  it('a payment the bank sends back after clearing makes the rent due again', async () => {
    const bank = await addTestMethod(r, 'bank');
    const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: RENT, methodId: bank.id, key: key() });
    await pretendBankAnswer(await office(), paymentId, 'clear');
    await pretendBankAnswer(await office(), paymentId, 'return');
    expect((await getPayment(r, paymentId)).status).toBe('returned');
    expect((await balance(r)).dueCents).toBe(RENT);
    expect((await ledger(home)).filter((l) => l.kind === 'payment').reduce((a, l) => a + l.amountCents, 0)).toBe(0);
  });

  it('refuses nonsense amounts, more than the lease is worth, and any payment on live data', async () => {
    const bank = await addTestMethod(r, 'bank');
    const pay = (amountCents: number) => payNow(r, { leaseId: home.leaseId, amountCents, methodId: bank.id, key: key() });
    for (const cents of [0, -5000, 99, 10.5, Number.NaN]) await expect(pay(cents)).rejects.toThrow(ValidationError);
    await expect(pay((await balance(r)).maxCents + 1)).rejects.toThrow(ValidationError);
    expect(paymentsOpen('live', { onlinePayments: true })).toBe(false);
    const live = { ...r, ctx: { ...r.ctx, environment: 'live' as const } };
    await expect(payNow(live, { leaseId: home.leaseId, amountCents: 5000, methodId: bank.id, key: key() })).rejects.toThrow('aren’t open yet');
  });
});

describe('never twice', () => {
  it('the same form sent twice, even at the same moment, is one payment and one charge', async () => {
    const bank = await addTestMethod(r, 'bank');
    const charge = vi.spyOn(simulator, 'charge');
    const form = { leaseId: home.leaseId, amountCents: RENT, methodId: bank.id, key: key() };
    const results = await Promise.all([payNow(r, form), payNow(r, form), payNow(r, form)]);
    expect(new Set(results.map((x) => x.paymentId)).size).toBe(1);
    // The processor may be asked more than once, always with the same key, which it answers once.
    expect(new Set(charge.mock.calls.map(([c]) => c.key)).size).toBe(1);
    expect((await payNow(r, form)).paymentId).toBe(results[0].paymentId);
  });

  it('asks before the same amount again from a second tab', async () => {
    const bank = await addTestMethod(r, 'bank');
    const form = () => ({ leaseId: home.leaseId, amountCents: 50000, methodId: bank.id, key: key() });
    await payNow(r, form());
    await expect(payNow(r, form())).rejects.toThrow(DoublePaymentError);
    await expect(payNow(r, { ...form(), confirmed: true })).resolves.toBeTruthy();
  });

  it('a processor event delivered twice, or out of order, changes the ledger once', async () => {
    const bank = await addTestMethod(r, 'bank');
    const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: RENT, methodId: bank.id, key: key() });
    const payment = await getPayment(r, paymentId);
    const ctx = await portalCtx();
    const event = { id: `evt_${key()}`, rawType: 'x', kind: 'succeeded' as const, ref: payment.providerRef, paymentId, totalCents: RENT, reason: null };
    const answers = await Promise.all([handleProviderEvent(ctx, 'simulator', event), handleProviderEvent(ctx, 'simulator', event)]);
    expect(answers.sort()).toEqual(['already handled', 'succeeded']);
    expect(await handleProviderEvent(ctx, 'simulator', { ...event, id: `evt_${key()}` })).toMatch(/nothing to do/);
    expect((await ledger(home)).filter((l) => l.kind === 'payment')).toHaveLength(1);
  });

  it('refuses an event whose amount is not ours, and ignores payments it does not know', async () => {
    const bank = await addTestMethod(r, 'bank');
    const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: RENT, methodId: bank.id, key: key() });
    const { providerRef } = await getPayment(r, paymentId);
    const ctx = await portalCtx();
    const event = { id: `evt_${key()}`, rawType: 'x', kind: 'succeeded' as const, ref: providerRef, paymentId, totalCents: RENT - 1, reason: null };
    await expect(handleProviderEvent(ctx, 'simulator', event)).rejects.toThrow(/collected/);
    expect((await getPayment(r, paymentId)).status).toBe('processing');
    expect(await handleProviderEvent(ctx, 'simulator', { ...event, id: `evt_${key()}`, ref: 'other', paymentId: key() })).toBe('no payment of ours');
  });

  it('no answer from the processor: counted as on its way, then looked up and sent again', async () => {
    const card = await addTestMethod(r, 'debit');
    const charge = vi.spyOn(simulator, 'charge').mockRejectedValueOnce(new Error('network down'));
    const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: RENT, methodId: card.id, key: key() });
    expect((await getPayment(r, paymentId)).status).toBe('created');
    expect((await balance(r)).dueCents).toBe(0);
    await catchUpPayments(await systemContext('sare', 'sandbox'), new Date(Date.now() + 11 * 60_000));
    expect((await getPayment(r, paymentId)).status).toBe('succeeded');
    expect(charge.mock.calls.filter(([c]) => c.paymentId === paymentId)).toHaveLength(2);
    expect((await ledger(home)).filter((l) => l.kind === 'payment')).toHaveLength(1);
  });

  it('a lost answer to a charge that did arrive is recorded, never charged again', async () => {
    const card = await addTestMethod(r, 'debit');
    const charge = vi.spyOn(simulator, 'charge').mockRejectedValueOnce(new Error('timed out'));
    const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: RENT, methodId: card.id, key: key() });
    vi.spyOn(simulator, 'find').mockImplementation(async (x) => (x.paymentId === paymentId ? 'sim_arrived' : null));
    vi.spyOn(simulator, 'check').mockImplementation(async (ref) => ({ status: ref === 'sim_arrived' ? 'succeeded' : 'processing', ref }));
    await catchUpPayments(await systemContext('sare', 'sandbox'), new Date(Date.now() + 26 * 60 * 60_000));
    expect(await getPayment(r, paymentId)).toMatchObject({ status: 'succeeded', providerRef: 'sim_arrived' });
    expect(charge.mock.calls.filter(([c]) => c.paymentId === paymentId)).toHaveLength(1);
  });
});

describe('money paid ahead, and roommates', () => {
  it('pays the oldest charge first and uses what is left on the next charge', async () => {
    const card = await addTestMethod(r, 'debit');
    await payNow(r, { leaseId: home.leaseId, amountCents: RENT + 30000, methodId: card.id, key: key() });
    expect(await balance(r)).toMatchObject({ dueCents: 0, creditCents: 30000 });
    await addLeaseCharge(await office(), home.leaseId, { account: CHARGE_ACCOUNTS[0], day: today(), description: 'Electric', amount: '100.00' } as never);
    expect(await balance(r)).toMatchObject({ dueCents: 0, owedCents: 0, creditCents: 20000 });
  });

  it('a separate payer’s money never pays a roommate’s rent', async () => {
    const flat = await household([{ role: 'resident', share: 100000 }, { role: 'resident', share: 80000 }]);
    const [one, two] = await Promise.all(flat.people.map((p) => resident(p.email)));
    const card = await addTestMethod(one, 'debit');
    await payNow(one, { leaseId: flat.leaseId, amountCents: 120000, methodId: card.id, key: key() });
    expect(await balance(one)).toMatchObject({ dueCents: 0, creditCents: 20000 });
    expect(await balance(two)).toMatchObject({ dueCents: 80000, creditCents: 0 });
  });

  it('what a co-signer pays shows in the history of the person they signed for, and nobody else’s', async () => {
    const flat = await household([{ role: 'resident', share: 100000 }, { role: 'resident', share: 80000 }, { role: 'cosigner', signsFor: 1 }]);
    const [one, two, parent] = await Promise.all(flat.people.map((p) => resident(p.email)));
    const card = await addTestMethod(parent, 'debit');
    await payNow(parent, { leaseId: flat.leaseId, amountCents: 80000, methodId: card.id, key: key() });
    const paymentsOf = async (x: Resident) => (await leaseHistory(x, x.leases[0])).filter((l) => l.kind === 'payment').map((l) => l.mine);
    expect(await paymentsOf(parent)).toEqual([true]);
    expect(await paymentsOf(two)).toEqual([false]);
    expect(await paymentsOf(one)).toEqual([]);
    expect((await balance(two)).dueCents).toBe(0);
  });

  it('shares set after the month was billed start with the next rent', async () => {
    const flat = await household([{ role: 'resident' }, { role: 'resident' }], { rentCents: RENT });
    await withScope(await office(), P.recordsWrite, async (s) => {
      for (const party of await s.db.select().from(sareLeaseParties).where(and(s.where(sareLeaseParties), eq(sareLeaseParties.leaseId, flat.leaseId)))) await updateRecord(s, leasePartyEntity, party.id, { rentShareCents: RENT / 2 });
    });
    const two = await resident(flat.people[1].email);
    const b = await balance(two);
    expect(b.dueCents).toBe(0);
    expect(b.upcoming.some((u) => u.key === `rent:${monthOf(today())}`)).toBe(false);
  });

  it('on a shared lease a roommate’s payment lowers the balance without naming them', async () => {
    const flat = await household([{ role: 'resident' }, { role: 'resident' }]);
    const [one, two] = await Promise.all(flat.people.map((p) => resident(p.email)));
    const card = await addTestMethod(one, 'debit');
    const { paymentId } = await payNow(one, { leaseId: flat.leaseId, amountCents: 60000, methodId: card.id, key: key() });
    expect((await balance(two)).dueCents).toBe(flat.rentCents - 60000);
    const line = (await leaseHistory(two, two.leases[0])).find((l) => l.kind === 'payment')!;
    expect(line).toMatchObject({ description: 'Payment from your lease', mine: false, online: null });
    await expect(getPayment(two, paymentId)).rejects.toThrow();
  });
});

describe('the office’s side', () => {
  it('refunds part, then the rest, and never more', async () => {
    const card = await addTestMethod(r, 'credit');
    const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: RENT, methodId: card.id, key: key() });
    const ctx = await office();
    await refundPayment(ctx, paymentId, { amount: '300', reason: 'Heat was out' });
    expect((await balance(r)).dueCents).toBe(30000);
    await expect(refundPayment(ctx, paymentId, { amount: '1600', reason: 'Too much' })).rejects.toThrow('At most $1,500.00');
    const both = await Promise.allSettled([refundPayment(ctx, paymentId, { amount: '', reason: 'The rest' }), refundPayment(ctx, paymentId, { amount: '', reason: 'The rest' })]);
    expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await getPayment(r, paymentId)).toMatchObject({ status: 'refunded', refundedCents: RENT });
    expect((await balance(r)).dueCents).toBe(RENT);
  });

  it('the fee comes back with the last part of a full refund', async () => {
    const card = await addTestMethod(r, 'credit');
    const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: RENT, methodId: card.id, key: key() });
    const { feeCents } = await getPayment(r, paymentId);
    const refund = vi.spyOn(simulator, 'refund');
    const ctx = await office();
    await refundPayment(ctx, paymentId, { amount: '300', reason: 'Heat was out' });
    await refundPayment(ctx, paymentId, { amount: '', reason: 'The rest' });
    expect(refund.mock.calls.map(([x]) => x.cents)).toEqual([30000, RENT - 30000 + feeCents]);
  });

  it('when a payment is taken back, money paid ahead covers what opened again', async () => {
    const ctx = await office();
    const check = (amount: string) => recordReceivedPayment(ctx, home.leaseId, { personId: home.people[0].id, amount, type: 'Check', reference: '', day: today() });
    await check('1800');
    const first = (await ledger(home)).find((l) => l.kind === 'payment')!;
    await check('500');
    await reverseReceivedPayment(ctx, first.id);
    expect(await balance(r)).toMatchObject({ dueCents: RENT - 50000, owedCents: RENT - 50000, creditCents: 0 });
    expect((await ledger(home)).find((l) => l.kind === 'charge')!.paidCents).toBe(50000);
  });

  it('records a check, and takes it back once when it bounces', async () => {
    const ctx = await office();
    await recordReceivedPayment(ctx, home.leaseId, { personId: home.people[0].id, amount: '1,800.00', type: 'Check', reference: '1042', day: today() });
    expect((await balance(r)).dueCents).toBe(0);
    const line = (await ledger(home)).find((l) => l.kind === 'payment')!;
    await reverseReceivedPayment(ctx, line.id);
    await expect(reverseReceivedPayment(ctx, line.id)).rejects.toThrow('already reversed');
    expect((await balance(r)).dueCents).toBe(RENT);
    await expect(recordReceivedPayment(ctx, home.leaseId, { personId: key(), amount: '5', type: 'Check', reference: '', day: today() })).rejects.toThrow('someone on this lease');
  });

  it('is refused without the billing permission, and the pretend bank only exists in test mode', async () => {
    const staff = await ctxFor(USERS.sareStaff, 'sare');
    await expect(refundPayment(staff, key(), { amount: '', reason: 'no right' })).rejects.toThrow(ForbiddenError);
    await expect(pretendBankAnswer(await ctxFor(USERS.sareAdmin, 'sare'), key(), 'clear')).rejects.toThrow('Only in test mode');
  });

  it('makes a receipt and a statement', async () => {
    const card = await addTestMethod(r, 'credit');
    const { paymentId } = await payNow(r, { leaseId: home.leaseId, amountCents: RENT, methodId: card.id, key: key() });
    const head = (bytes: Uint8Array) => Buffer.from(bytes.slice(0, 5)).toString();
    expect(head(receiptPdf(r, r.leases[0], await getPayment(r, paymentId)))).toBe('%PDF-');
    expect(head(statementPdf(r, r.leases[0], await leaseHistory(r, r.leases[0]), await balance(r), today()))).toBe('%PDF-');
  });
});

describe('autopay and reminders', () => {
  const next = nextMonth(monthOf(today()));
  const on = (day: string) => new Date(`${day}T15:00:00Z`);
  const run = async (day: string) => runAutopays(await systemContext('sare', 'sandbox'), on(day));
  const payments = async () => withScope(await office(), P.moneyRead, (s) => s.db.select().from(sareRentPayments).where(and(s.where(sareRentPayments), eq(sareRentPayments.leaseId, home.leaseId))));
  const mine = async () => (await withScope(await office(), P.moneyRead, (s) => s.db.select().from(sareAutopays).where(and(s.where(sareAutopays), eq(sareAutopays.leaseId, home.leaseId)))))[0];

  it('pays what is due once a month, from the chosen day', async () => {
    const card = await addTestMethod(r, 'debit');
    await saveAutopay(r, { leaseId: home.leaseId, methodId: card.id, dayOfMonth: 3, maxCents: null });
    await run(`${next}-02`);
    expect(await payments()).toHaveLength(0);
    await run(`${next}-03`);
    await run(`${next}-03`);
    await run(`${next}-04`);
    const made = await payments();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ status: 'succeeded', source: 'autopay', amountCents: RENT });
  });

  it('one autopay that breaks is logged and does not hold up the next one', async () => {
    const card = await addTestMethod(r, 'debit');
    await saveAutopay(r, { leaseId: home.leaseId, methodId: card.id, dayOfMonth: 1, maxCents: null });
    const other = await household([{ role: 'resident' }], { rentCents: RENT });
    const second = await resident(other.people[0].email);
    const theirCard = await addTestMethod(second, 'debit');
    await saveAutopay(second, { leaseId: other.leaseId, methodId: theirCard.id, dayOfMonth: 1, maxCents: null });
    vi.spyOn(simulator, 'charge').mockRejectedValueOnce(new Error('network down'));
    await run(`${next}-01`);
    expect((await balance(second)).owedCents + (await balance(r)).owedCents).toBe(RENT);
  });

  it('takes nothing late in the month, or after the lease has ended', async () => {
    const card = await addTestMethod(r, 'debit');
    await saveAutopay(r, { leaseId: home.leaseId, methodId: card.id, dayOfMonth: 3, maxCents: null });
    await run(`${next}-11`);
    expect(await payments()).toHaveLength(0);
    await withScope(await office(), P.recordsWrite, (s) => updateRecord(s, leaseEntity, home.leaseId, { status: 'past', endDate: today() }));
    await run(`${next}-03`);
    expect(await payments()).toHaveLength(0);
  });

  it('never goes over the resident’s limit, and tells them what is left', async () => {
    const card = await addTestMethod(r, 'debit');
    await saveAutopay(r, { leaseId: home.leaseId, methodId: card.id, dayOfMonth: 1, maxCents: 100000 });
    await run(`${next}-01`);
    expect((await payments())[0].amountCents).toBe(100000);
    expect((await listNotices(r)).rows.map((n) => n.title)).toContain('$800.00 is still due after autopay');
  });

  it('pauses after a payment that failed, and stops when turned off', async () => {
    const card = await addTestMethod(r, 'declined');
    await saveAutopay(r, { leaseId: home.leaseId, methodId: card.id, dayOfMonth: 1, maxCents: null });
    await expect(removeMethod(r, card.id)).rejects.toThrow('Autopay uses this account');
    await run(`${next}-01`);
    expect((await mine()).status).toBe('paused');
    await stopAutopay(r, home.leaseId);
    expect(await mine()).toBeUndefined();
    await removeMethod(r, card.id);
    expect(await listMethods(r)).toEqual([]);
  });

  it('reminds before the 1st, once', async () => {
    const remind = async (day: string) => withScope(await systemContext('sare', 'sandbox'), P.portalWrite, (s) => sendRentRemindersInScope(s, on(day)));
    const last = new Date(`${next}-01T12:00:00Z`);
    last.setUTCDate(last.getUTCDate() - settingsDefaults.rentReminderDays);
    const day = last.toISOString().slice(0, 10);
    await remind(day);
    await remind(day);
    const titles = (await listNotices(r)).rows.map((n) => n.title).filter((t) => t.startsWith('Rent of'));
    expect(titles).toHaveLength(1);
  });
});
