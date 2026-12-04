/**
 * The launch review of Dec 3, 2026 (docs/LAUNCH-REVIEW.md): each finding reproduced, and the fix
 * proved. Fake data and the Authorize.net stand-in only (anet-fake.ts); nothing leaves the test.
 *
 * #1 A paid deposit never shows a held date unless the move is booked; a failed booking goes to
 *    "Paid, needs scheduling" (last truck raced by two customers, a sold-out day, a delayed webhook).
 * #2 The invoice follows the hours by day and by rate; a day with no hours blocks it until decided.
 * #3 A labor-only day holds no truck; a day that needs one has one or is a visible exception.
 * #4 The payment check retries a failed day, backfills a missed one, and says when it is stale.
 * #5 No Live estimate on the placeholder Terms & Conditions.
 * #6 An estimate made but not emailed is Prepared, with delivery kept apart from its status.
 * #7 A refund whose answer was lost is "pending verification" and checked before another.
 *    Public quote form: "How did you hear about us?" and the note are optional.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appointments, paymentReconciliations, payments, refunds } from '@/core/db/schema';
import { txOf, withScope } from '@/core/db/scope';
import { buildLinkContext } from '@/core/links/links';
import { daysToReconcile, reconcileDay, reconcileHealth } from '@/core/payments/reconcile';
import { handleAuthorizeNetWebhook } from '@/core/payments/webhook';
import type { BusinessContext } from '@/core/tenancy/context';
import { hhmcJobDays, hhmcJobs, hhmcNotes, hhmcTemplates } from '@/modules/hhmc/schema';
import { addJobDay, addTruck, bookJob, jobDaysOf, markSoldOut, rescheduleJob, setDayTime, setTimeDecision, timeEntriesOf, trucksOf } from '@/modules/hhmc/services/booking';
import { depositMessage, payByLink, quoteByLink, reconcilePaymentsInScope, refundJobPayment, retryReconciliation, verifyRefund } from '@/modules/hhmc/services/card-payments';
import { bookingOutcomeByLink, customerLinkFor, payDepositAndConfirmByLink, placeholderTermsProblem, sendEstimate, signEstimateByLink } from '@/modules/hhmc/services/estimates';
import { addQuoteLine } from '@/modules/hhmc/services/quote';
import { addDays } from '@/modules/hhmc/rules';
import { createInvoice, invoiceLines, invoiceLinesFromTime } from '@/modules/hhmc/services/invoices';
import { todayFor } from '@/modules/hhmc/services/today';
import { leadFromWebsiteQuote } from '@/modules/hhmc/services/website-intake';
import { lineTotalCents } from '@/modules/hhmc/services/pricing';
import { FAKE_KEYS, installFakeAnet } from './anet-fake';
import { arrange } from './helpers';
import { bookedJob, dayFromNow, gm, newJob, payDeposit, signedJob, tag } from './hhmc-helpers';

const read = <T,>(ctx: BusinessContext, fn: Parameters<typeof withScope<T>>[2]) => withScope(ctx, 'hhmc.jobs.read', fn);
const jobNow = (ctx: BusinessContext, id: string) => read(ctx, async (s) => (await s.db.select().from(hhmcJobs).where(and(s.where(hhmcJobs), eq(hhmcJobs.id, id))))[0]);
const paymentsOf = (ctx: BusinessContext, subjectId: string) => read(ctx, (s) => s.db.select().from(payments).where(and(s.where(payments), eq(payments.subjectId, subjectId))));
const notesOf = (ctx: BusinessContext, jobId: string) => read(ctx, async (s) => (await s.db.select().from(hhmcNotes).where(and(s.where(hhmcNotes), eq(hhmcNotes.jobId, jobId)))).map((n) => n.body).join('\n'));
const linkOf = async (ctx: BusinessContext, estimateId: string) => buildLinkContext((await customerLinkFor(ctx, estimateId)).split('/l/')[1]);
const appointmentsOf = (ctx: BusinessContext, jobId: string) =>
  read(ctx, async (s) => {
    const days = await jobDaysOf(s, jobId);
    const rows = await s.db.select().from(appointments).where(and(s.where(appointments), eq(appointments.subjectType, 'hhmc.job_day')));
    return rows.filter((a) => days.some((d) => d.id === a.subjectId) && a.status !== 'canceled');
  });
/** Live fleet size (the seed has three trucks; tests may add more). */
const fleet = (ctx: BusinessContext) => read(ctx, async (s) => (await trucksOf(s)).length);
/** A date far out, unused by other tests: a random start per run, then every test its own day (no repeats). */
let far = 4000 + Math.floor(Math.random() * 100) * 10;
const freshDate = () => dayFromNow((far += 3));

/** The customer pays the deposit on their link with the test card (no card processor). */
const customerPays = async (ctx: BusinessContext, estimateId: string) => payDepositAndConfirmByLink(await linkOf(ctx, estimateId), { attemptKey: `dep${tag()}` });

describe('#1 a paid deposit with no booked move', () => {
  it('two customers pay for the last truck: neither is confirmed by paying (BOOK-2); the manager confirms one, the other is refused and stays "Paid, needs scheduling"', async () => {
    const ctx = await gm();
    const date = freshDate();
    const trucks = await fleet(ctx);
    // Fill all but one truck on that date.
    for (let i = 0; i < trucks - 1; i++) await bookedJob(ctx, date);
    const a = await signedJob(ctx, date);
    const b = await signedJob(ctx, date);
    const [ra, rb] = await Promise.all([customerPays(ctx, a.estimate.id), customerPays(ctx, b.estimate.id)]);
    expect(ra.ok && rb.ok).toBe(true);
    expect('booked' in ra && ra.booked).toBe(false);
    expect('booked' in rb && rb.booked).toBe(false);
    for (const id of [a.job.id, b.job.id]) {
      expect(await jobNow(ctx, id)).toMatchObject({ stage: 'estimate_sent', bookingStatus: 'needs_scheduling' });
      expect((await jobNow(ctx, id)).bookingIssue).toMatch(/Confirm move/);
      expect(await appointmentsOf(ctx, id)).toHaveLength(0);
    }
    // The deposits: exactly one payment each, both kept.
    expect(await paymentsOf(ctx, a.estimate.id)).toHaveLength(1);
    expect(await paymentsOf(ctx, b.estimate.id)).toHaveLength(1);
    // Neither customer is told the date is held.
    expect((await bookingOutcomeByLink(await linkOf(ctx, a.estimate.id))).booked).toBe(false);
    expect((await bookingOutcomeByLink(await linkOf(ctx, b.estimate.id))).booked).toBe(false);
    expect(depositMessage(false, false)).toMatch(/office will confirm your move date/);
    expect(depositMessage(false, false)).not.toMatch(/booked|held|confirmed\b/);
    // The managers' queue: both, once each, with a Book/Refund action.
    const queued = (await todayFor(ctx)).exceptions.filter((e) => e.kind === 'paid_needs_scheduling' && (e.jobId === a.job.id || e.jobId === b.job.id));
    expect(queued).toHaveLength(2);
    expect(queued[0].action).toMatchObject({ type: 'book_or_refund' });
    // The manager confirms A: it takes the last truck. B is refused and stays in the queue.
    await bookJob(ctx, a.job.id);
    expect(await jobNow(ctx, a.job.id)).toMatchObject({ stage: 'booked', bookingStatus: 'confirmed', bookingIssue: null });
    expect(await bookingOutcomeByLink(await linkOf(ctx, a.estimate.id))).toMatchObject({ booked: true, days: [{ date }] });
    await expect(bookJob(ctx, b.job.id)).rejects.toThrow(/truck/i);
    expect((await jobNow(ctx, b.job.id)).stage).toBe('estimate_sent');
    // Once a truck is free (a new one added), the manager confirms B and it leaves the queue.
    await addTruck(ctx, `Rental ${tag()}`);
    await bookJob(ctx, b.job.id);
    expect(await jobNow(ctx, b.job.id)).toMatchObject({ stage: 'booked', bookingStatus: 'confirmed', bookingIssue: null });
    expect((await todayFor(ctx)).exceptions.some((e) => e.jobId === b.job.id && e.kind === 'paid_needs_scheduling')).toBe(false);
  });

  it('a sold-out day: the deposit is kept, the move is not booked, the customer is not told the date is held; Refund clears it', async () => {
    const ctx = await gm();
    const date = freshDate();
    await markSoldOut(ctx, date, 'Test: sold out');
    const { job, estimate } = await signedJob(ctx, date);
    const result = await customerPays(ctx, estimate.id);
    expect(result.ok && 'booked' in result && result.booked).toBe(false);
    expect(await jobNow(ctx, job.id)).toMatchObject({ stage: 'estimate_sent', bookingStatus: 'needs_scheduling' });
    expect((await jobNow(ctx, job.id)).bookingIssue).toMatch(/Confirm move/);
    expect((await bookingOutcomeByLink(await linkOf(ctx, estimate.id))).booked).toBe(false);
    expect(await notesOf(ctx, job.id)).toMatch(/Deposit paid by card/);
    // The manager cannot confirm it on a sold-out day.
    await expect(bookJob(ctx, job.id)).rejects.toThrow(/sold out|unavailable|blocked|not available/i);
    // Refund the deposit from the queue: it leaves the queue.
    const [payment] = await paymentsOf(ctx, estimate.id);
    const refund = await refundJobPayment(ctx, payment.id, { amount: (payment.amountCents / 100).toFixed(2), reason: 'Date sold out, customer chose a refund' });
    expect(refund.ok).toBe(true);
    expect((await todayFor(ctx)).exceptions.some((e) => e.jobId === job.id && e.kind === 'paid_needs_scheduling')).toBe(false);
  });

  it('a day that needs a truck is never confirmed automatically without one (the customer would be told a date is held that is not)', async () => {
    const ctx = await gm();
    const date = freshDate();
    const trucks = await fleet(ctx);
    for (let i = 0; i < trucks; i++) await bookedJob(ctx, date);
    const { job, estimate } = await signedJob(ctx, date);
    await customerPays(ctx, estimate.id);
    expect(await jobNow(ctx, job.id)).toMatchObject({ stage: 'estimate_sent', bookingStatus: 'needs_scheduling' });
    expect(await appointmentsOf(ctx, job.id)).toHaveLength(0);
    // A manager may still choose to book it without a truck: then it is a visible exception.
    await bookJob(ctx, job.id, new Date(), { allowNoTruck: true });
    const ex = (await todayFor(ctx, new Date(`${date}T08:00:00Z`))).exceptions.filter((e) => e.jobId === job.id);
    expect(ex.map((e) => e.kind)).toContain('no_truck');
  });
});

describe('#1 with Authorize.net: the browser loses the answer and the webhook arrives later', () => {
  let anet: ReturnType<typeof installFakeAnet>;
  const saved: Record<string, string | undefined> = {};
  beforeAll(() => {
    for (const k of ['PAYMENT_PROVIDER', 'AUTHORIZENET_LIVE_ENABLED', ...Object.keys(FAKE_KEYS)]) saved[k] = process.env[k];
    process.env.PAYMENT_PROVIDER = 'authorizenet';
    delete process.env.AUTHORIZENET_LIVE_ENABLED;
    Object.assign(process.env, FAKE_KEYS);
    anet = installFakeAnet();
  });
  afterAll(() => {
    anet.uninstall();
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });
  const BILLING = { firstName: 'Parity', lastName: 'Tester', address: '1 Main St', city: 'Ithaca', state: 'NY', zip: '14850' };

  it('delayed webhook on a sold-out day: the payment is recorded once, the move goes to "Paid, needs scheduling", never "date held"', async () => {
    const ctx = await gm();
    const date = freshDate();
    await markSoldOut(ctx, date, 'Test: sold out');
    const { job, estimate } = await signedJob(ctx, date);
    const customer = await linkOf(ctx, estimate.id);
    const quote = await quoteByLink(customer, 'credit');
    // The charge goes through, but the answer and the look-up both fail: the customer sees an error.
    anet.loseNextAnswer();
    anet.outage('getUnsettledTransactionListRequest');
    await expect(payByLink(customer, { opaque: anet.token('visa'), funding: 'credit', billing: BILLING, attemptKey: `a${tag()}`, expectedTotalCents: quote.totalCents, ip: null })).rejects.toThrow(/could not get an answer/);
    anet.up();
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(0);
    // Later: Authorize.net's webhook.
    const charge = anet.all().filter((t) => t.type === 'charge').pop()!;
    const n = anet.notification('net.authorize.payment.authcapture.created', charge.transId);
    expect(await handleAuthorizeNetWebhook(n.body, n.signature)).toMatchObject({ status: 200 });
    expect(await handleAuthorizeNetWebhook(n.body, n.signature)).toMatchObject({ status: 200, body: 'duplicate' });
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(1);
    expect(await jobNow(ctx, job.id)).toMatchObject({ stage: 'estimate_sent', bookingStatus: 'needs_scheduling' });
    expect((await bookingOutcomeByLink(customer)).booked).toBe(false);
    expect((await todayFor(ctx)).exceptions.filter((e) => e.jobId === job.id && e.kind === 'paid_needs_scheduling')).toHaveLength(1);
  });

  it('delayed webhook on a free day: recorded once, not confirmed by itself; once the manager confirms, the customer page shows the booked date', async () => {
    const ctx = await gm();
    const date = freshDate();
    const { job, estimate } = await signedJob(ctx, date);
    const customer = await linkOf(ctx, estimate.id);
    const quote = await quoteByLink(customer, 'debit');
    anet.loseNextAnswer();
    anet.outage('getUnsettledTransactionListRequest');
    await expect(payByLink(customer, { opaque: anet.token('visa'), funding: 'debit', billing: BILLING, attemptKey: `a${tag()}`, expectedTotalCents: quote.totalCents, ip: null })).rejects.toThrow();
    anet.up();
    const charge = anet.all().filter((t) => t.type === 'charge').pop()!;
    const n = anet.notification('net.authorize.payment.authcapture.created', charge.transId);
    await handleAuthorizeNetWebhook(n.body, n.signature);
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(1);
    expect(await jobNow(ctx, job.id)).toMatchObject({ stage: 'estimate_sent', bookingStatus: 'needs_scheduling' });
    expect((await bookingOutcomeByLink(customer)).booked).toBe(false);
    await bookJob(ctx, job.id);
    expect(await jobNow(ctx, job.id)).toMatchObject({ stage: 'booked', bookingStatus: 'confirmed' });
    expect(await bookingOutcomeByLink(customer)).toMatchObject({ booked: true, days: [{ date }] });
  });

  it('#7 a refund whose answer is lost is "pending verification": no second refund until checked, then recorded exactly once', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    const customer = await linkOf(ctx, estimate.id);
    const quote = await quoteByLink(customer, 'debit');
    await payByLink(customer, { opaque: anet.token('visa'), funding: 'debit', billing: BILLING, attemptKey: `a${tag()}`, expectedTotalCents: quote.totalCents, ip: null });
    anet.settle(new Date());
    const [payment] = await paymentsOf(ctx, estimate.id);
    const refundCount = () => anet.all().filter((t) => t.type === 'refund' && t.refTransId === payment.providerRef).length;

    // The refund goes through at Authorize.net, but the answer is lost.
    anet.loseNextRefundAnswer();
    const first = await refundJobPayment(ctx, payment.id, { amount: '10.00', reason: 'Goodwill' });
    expect(first.ok).toBe(false);
    expect(first.message).toMatch(/Pending verification/);
    expect(first.message).not.toMatch(/Nothing was refunded/);
    expect(refundCount()).toBe(1);
    const rows = await read(ctx, (s) => s.db.select().from(refunds).where(and(s.where(refunds), eq(refunds.paymentId, payment.id))));
    expect(rows.map((r) => r.status)).toEqual(['unknown']);
    expect((await paymentsOf(ctx, estimate.id))[0].refundedCents).toBe(0);
    expect((await todayFor(ctx)).exceptions.some((e) => e.kind === 'refund_pending' && e.jobId === job.id)).toBe(true);

    // A second attempt is refused before anything reaches Authorize.net.
    await expect(refundJobPayment(ctx, payment.id, { amount: '10.00', reason: 'Goodwill again' })).rejects.toThrow(/pending verification/);
    expect(refundCount()).toBe(1);

    // Still unreachable: stays pending.
    anet.outage();
    await expect(verifyRefund(ctx, payment.id)).rejects.toThrow(/still does not answer/);
    anet.up();
    // Checked: recorded once, then a webhook for the same refund adds nothing.
    const verified = await verifyRefund(ctx, payment.id);
    expect(verified.message).toMatch(/Verified/);
    const after = await read(ctx, (s) => s.db.select().from(refunds).where(and(s.where(refunds), eq(refunds.paymentId, payment.id))));
    expect(after.map((r) => [r.status, r.amountCents])).toEqual([['succeeded', 1000]]);
    expect((await paymentsOf(ctx, estimate.id))[0].refundedCents).toBe(1000);
    const refundTx = anet.all().find((t) => t.type === 'refund' && t.refTransId === payment.providerRef)!;
    const n = anet.notification('net.authorize.payment.refund.created', refundTx.transId);
    expect(await handleAuthorizeNetWebhook(n.body, n.signature)).toMatchObject({ status: 200, body: 'refunds already recorded' });
    expect((await paymentsOf(ctx, estimate.id))[0].refundedCents).toBe(1000);
    expect((await todayFor(ctx)).exceptions.some((e) => e.kind === 'refund_pending' && e.jobId === job.id)).toBe(false);
  });

  it('QA: a partial refund of a booked move keeps it booked; refunding the rest takes it off the calendar', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    const customer = await linkOf(ctx, estimate.id);
    const quote = await quoteByLink(customer, 'credit');
    await payByLink(customer, { opaque: anet.token('visa'), funding: 'credit', billing: BILLING, attemptKey: `a${tag()}`, expectedTotalCents: quote.totalCents, ip: null });
    await bookJob(ctx, job.id);
    expect((await read(ctx, (s) => s.db.select().from(hhmcJobs).where(and(s.where(hhmcJobs), eq(hhmcJobs.id, job.id)))))[0].stage).toBe('booked');
    anet.settle(new Date());
    const [payment] = await paymentsOf(ctx, estimate.id);
    const partial = await refundJobPayment(ctx, payment.id, { amount: '10.00', reason: 'Goodwill' });
    expect(partial.ok).toBe(true);
    const stageNow = async () => (await read(ctx, (s) => s.db.select().from(hhmcJobs).where(and(s.where(hhmcJobs), eq(hhmcJobs.id, job.id)))))[0].stage;
    expect(await stageNow()).toBe('booked');
    const dayIds = (await read(ctx, (s) => jobDaysOf(s, job.id))).map((d) => d.id);
    const held = (await read(ctx, (s) => s.db.select().from(appointments).where(s.where(appointments)))).filter((a) => dayIds.includes(a.subjectId ?? '') && a.status !== 'canceled');
    expect(held.length).toBeGreaterThan(0);
    const rest = ((payment.amountCents - 1000) / 100).toFixed(2);
    expect((await refundJobPayment(ctx, payment.id, { amount: rest, reason: 'Customer cancelled' })).ok).toBe(true);
    expect(await stageNow()).toBe('estimate_sent');
  });

  it('#7 a refund that did NOT go through is cleared by the check, and can then be sent again', async () => {
    const ctx = await gm();
    const { estimate } = await signedJob(ctx);
    const customer = await linkOf(ctx, estimate.id);
    const quote = await quoteByLink(customer, 'debit');
    await payByLink(customer, { opaque: anet.token('visa'), funding: 'debit', billing: BILLING, attemptKey: `a${tag()}`, expectedTotalCents: quote.totalCents, ip: null });
    anet.settle(new Date());
    const [payment] = await paymentsOf(ctx, estimate.id);
    anet.outage('createTransactionRequest');
    expect((await refundJobPayment(ctx, payment.id, { amount: '5.00', reason: 'Goodwill' })).message).toMatch(/Pending verification/);
    anet.up();
    expect((await verifyRefund(ctx, payment.id)).message).toMatch(/shows no refund/);
    expect((await refundJobPayment(ctx, payment.id, { amount: '5.00', reason: 'Goodwill' })).ok).toBe(true);
    expect((await paymentsOf(ctx, estimate.id))[0].refundedCents).toBe(500);
  });

  it('#4 the payment check retries a failed day, backfills a missed one, flags an unreadable transaction, and says when it is stale', async () => {
    const ctx = await gm('sandbox');
    const scope = (fn: Parameters<typeof withScope<unknown>>[2]) => withScope({ ...ctx, permissions: new Set([...ctx.permissions, 'payments.read', 'payments.write', 'notifications.write']) }, 'payments.read', fn);
    const now = new Date('2031-03-10T12:00:00Z');
    // Before anything: no complete check → stale, and the first run only checks yesterday.
    expect(await scope((s) => daysToReconcile(s, now))).toEqual(['2031-03-09']);
    // Outage: the run fails.
    anet.outage();
    expect((await scope((s) => reconcileDay(s, '2031-03-09'))) as { status: string }).toMatchObject({ status: 'failed' });
    // Before the fix the next run "skipped" a failed day forever; now it is retried.
    anet.up();
    expect((await scope((s) => reconcileDay(s, '2031-03-09'))) as { status: string }).toMatchObject({ status: 'ok' });
    // Three days later (the scheduler was down): the missed days are backfilled.
    const later = new Date('2031-03-13T12:00:00Z');
    expect(await scope((s) => daysToReconcile(s, later))).toEqual(['2031-03-10', '2031-03-11', '2031-03-12']);
    const health = (await scope((s) => reconcileHealth(s, later))) as Awaited<ReturnType<typeof reconcileHealth>>;
    expect(health).toMatchObject({ lastCompleteDay: '2031-03-09', stale: true });
    await scope((s) => reconcilePaymentsInScope(s, later));
    expect(await scope((s) => daysToReconcile(s, later))).toEqual([]);
    expect(((await scope((s) => reconcileHealth(s, later))) as { stale: boolean }).stale).toBe(false);

    // An unreadable transaction keeps the day incomplete (it is not assumed to be someone else's).
    const day = '2031-03-13';
    const id = anet.foreignCharge(50);
    anet.txn(id)!.status = 'capturedPendingSettlement';
    anet.settle(new Date(`${day}T10:00:00Z`));
    anet.outage('getTransactionDetailsRequest');
    const incomplete = (await scope((s) => reconcileDay(s, day))) as { status: string; mismatches: { kind: string; transId: string | null }[] };
    expect(incomplete.status).toBe('incomplete');
    expect(incomplete.mismatches).toContainEqual(expect.objectContaining({ kind: 'unreadable', transId: id }));
    anet.up();
    // Retry from the Today page.
    expect(await retryReconciliation({ ...ctx, permissions: new Set([...ctx.permissions]) }, day)).toMatch(/ok|mismatch/);
    const row = await scope(async (s) => (await s.db.select().from(paymentReconciliations).where(and(s.where(paymentReconciliations), eq(paymentReconciliations.day, day))))[0]);
    expect((row as { status: string }).status).toBe('ok');
  });
});

describe('#2 the invoice from the hours actually worked', () => {
  const hourly = (rateCents: number, qtyHundredths = 400) => ({ section: 'transportation_labor' as const, name: 'Labor', unit: 'hour', qtyHundredths, rateCents, discountType: null, discountValue: null, totalCents: 0, description: null });
  const day = (id: string, date: string, entries: { minutes: number; rateCents: number | null }[], decision: 'bill_estimate' | 'no_time' | null = null) =>
    ({ id, dayDate: date, durationMinutes: 240, actualTime: entries, actualMinutes: entries.length ? entries.reduce((t, e) => t + e.minutes, 0) : null, timeDecision: decision }) as unknown as Parameters<typeof invoiceLinesFromTime>[1][number];
  const labor = (lines: ReturnType<typeof invoiceLinesFromTime>['lines']) => lines.filter((l) => l.section === 'transportation_labor').reduce((t, l) => t + lineTotalCents(l), 0);

  it('2 hours at $100 plus 3 hours at $200 is $800 of labor, each line dated with its day (before: 5 h × $100 = $500)', () => {
    const r = invoiceLinesFromTime([hourly(10_000)], [day('d1', '2031-05-01', [{ minutes: 120, rateCents: 10_000 }]), day('d2', '2031-05-02', [{ minutes: 180, rateCents: 20_000 }])], 15, null);
    expect(labor(r.lines)).toBe(80_000);
    expect(r.lines.map((l) => l.serviceDate)).toEqual(['2031-05-01', '2031-05-02']);
    // The same two rates on ONE day (the crew grew at noon).
    const same = invoiceLinesFromTime([hourly(10_000)], [day('d1', '2031-05-01', [{ minutes: 120, rateCents: 10_000 }, { minutes: 180, rateCents: 20_000 }])], 15, null);
    expect(labor(same.lines)).toBe(80_000);
  });

  it('a day with no hours blocks the invoice (before: day two blank gave $200, no error) until a manager decides', () => {
    const days = [day('d1', '2031-05-01', [{ minutes: 120, rateCents: null }]), day('d2', '2031-05-02', [])];
    const blocked = invoiceLinesFromTime([hourly(10_000)], days, 15, null);
    expect(blocked.missing.map((d) => d.dayDate)).toEqual(['2031-05-02']);
    expect(blocked.lines).toEqual([]);
    expect(labor(invoiceLinesFromTime([hourly(10_000)], days, 15, null, 'no_time').lines)).toBe(20_000);
    // Bill as estimated: the day's planned 4 hours at the estimate's rate.
    expect(labor(invoiceLinesFromTime([hourly(10_000)], days, 15, null, 'bill_estimate').lines)).toBe(60_000);
  });

  it('end to end: per-rate hours, a blank day refused, decided, and the draft keeps both dates and rates', async () => {
    const ctx = await gm();
    const date = freshDate();
    const job = await newJob(ctx, date);
    await addQuoteLine(ctx, job.id, { section: 'transportation_labor', name: '2 Men', unit: 'hour', qty: '5', rate: '100' });
    await addJobDay(ctx, job.id, { dayDate: addDays(date, 1), startTime: '08:00', hours: '4', crewSize: '2', trucks: '1' });
    const estimate = await sendEstimate(ctx, job.id);
    await signEstimateByLink(await linkOf(ctx, estimate.id), { consent: true, initials: { valuation: 'PT', terms: 'PT', booklets: 'PT' }, signatureName: 'Parity Tester', ip: null, userAgent: null });
    await payDeposit(ctx, estimate.id);
    await bookJob(ctx, job.id);
    const days = await read(ctx, (s) => jobDaysOf(s, job.id));
    expect(days).toHaveLength(2);
    await setDayTime(ctx, job.id, days[0].id, [{ hours: '2', rate: '100' }, { hours: '3', rate: '200' }]);
    await expect(createInvoice(ctx, job.id)).rejects.toThrow(/No hours are entered for/);
    // The Today list asks for the hours once the move days are past.
    expect((await todayFor(ctx, new Date(Date.parse(days[1].dayDate) + 2 * 86_400_000))).exceptions.some((e) => e.kind === 'missing_hours' && e.jobId === job.id)).toBe(true);
    await setTimeDecision(ctx, job.id, days[1].id, 'no_time');
    const invoice = await createInvoice(ctx, job.id);
    const lines = await read(ctx, (s) => invoiceLines(s, invoice.id));
    const laborLines = lines.filter((l) => l.section === 'transportation_labor' && l.unit === 'hour');
    expect(laborLines.map((l) => [l.qtyHundredths, l.rateCents, l.serviceDate])).toEqual([
      [200, 10_000, days[0].dayDate],
      [300, 20_000, days[0].dayDate],
    ]);
    expect(laborLines.reduce((t, l) => t + lineTotalCents(l), 0)).toBe(80_000);
    expect(timeEntriesOf((await read(ctx, (s) => jobDaysOf(s, job.id)))[0])).toHaveLength(2);
  });

  it('QA: from the work request, no invoice before the move (it would mark the move done weeks early)', async () => {
    const ctx = await gm();
    const date = freshDate();
    const job = await newJob(ctx, date);
    await addQuoteLine(ctx, job.id, { section: 'transportation_labor', name: '2 Men', unit: 'hour', qty: '3', rate: '100' });
    const estimate = await sendEstimate(ctx, job.id);
    await signEstimateByLink(await linkOf(ctx, estimate.id), { consent: true, initials: { valuation: 'PT', terms: 'PT', booklets: 'PT' }, signatureName: 'Parity Tester', ip: null, userAgent: null });
    await payDeposit(ctx, estimate.id);
    await bookJob(ctx, job.id);
    const before = new Date(Date.parse(date) - 5 * 86_400_000);
    await expect(createInvoice(ctx, job.id, { missingTime: 'bill_estimate', notBeforeMove: true }, before)).rejects.toThrow(/The move is not done yet/);
    const after = new Date(Date.parse(date) + 86_400_000);
    const invoice = await createInvoice(ctx, job.id, { missingTime: 'bill_estimate', notBeforeMove: true }, after);
    expect(invoice.id).toBeTruthy();
  });
});

describe('#3 trucks', () => {
  it('a labor-only day holds no truck: with one van left, a zero-truck move leaves it free for the next job', async () => {
    const ctx = await gm();
    const date = freshDate();
    const trucks = await fleet(ctx);
    for (let i = 0; i < trucks - 1; i++) await bookedJob(ctx, date);
    // Labor only (customer's own truck): zero trucks.
    const { job: labor, estimate } = await signedJob(ctx, date);
    const [d] = await read(ctx, (s) => jobDaysOf(s, labor.id));
    await arrange('hhmc', 'live', (s) => txOf(s).update(hhmcJobDays).set({ trucks: 0 }).where(eq(hhmcJobDays.id, d.id)));
    await payDeposit(ctx, estimate.id);
    await bookJob(ctx, labor.id);
    const appts = await appointmentsOf(ctx, labor.id);
    expect(appts).toHaveLength(1);
    expect(appts[0].resourceId).toBeNull();
    // Before the fix the labor-only job took the last truck and this booking failed.
    await expect(bookedJob(ctx, date)).resolves.toBeTruthy();
  });

  it('a failed reschedule keeps the original booking', async () => {
    const ctx = await gm();
    const date = freshDate();
    const { job } = await bookedJob(ctx, date);
    const before = await appointmentsOf(ctx, job.id);
    const target = freshDate();
    await markSoldOut(ctx, target, 'Test');
    await expect(rescheduleJob(ctx, job.id, { date: target })).rejects.toThrow();
    const after = await appointmentsOf(ctx, job.id);
    expect(after.map((a) => [a.id, a.resourceId])).toEqual(before.map((a) => [a.id, a.resourceId]));
    expect((await jobNow(ctx, job.id)).moveDate).toBe(date);
  });
});

describe('#5 and #6 the estimate', () => {
  it('#6 made with automatic emails off: Prepared (delivery not_sent), not Sent; on the Today list', async () => {
    const ctx = await gm();
    const job = await newJob(ctx);
    const estimate = await sendEstimate(ctx, job.id);
    expect(estimate.deliveryStatus).toBe('not_sent');
    expect(estimate.status).toBe('sent');
    expect((await todayFor(ctx)).exceptions.some((e) => e.kind === 'estimate_prepared' && e.jobId === job.id)).toBe(true);
  });

  it('#5 a Live estimate on placeholder Terms & Conditions is refused; test mode still works', async () => {
    expect(placeholderTermsProblem({ termsTitle: 'Terms & Conditions – Local (PLACEHOLDER – manager to replace)', termsBody: 'x', valuation: 'v' })).toMatch(/placeholder/);
    expect(placeholderTermsProblem({ termsTitle: 'Terms', termsBody: 'PLACEHOLDER – manager to replace.', valuation: 'v' })).toMatch(/placeholder/);
    expect(placeholderTermsProblem({ termsTitle: 'Terms', termsBody: 'Real terms', valuation: 'PLACEHOLDER – manager to replace.' })).toMatch(/valuation/);
    expect(placeholderTermsProblem({ termsTitle: 'Terms', termsBody: '', valuation: 'v' })).toMatch(/placeholder/);
    expect(placeholderTermsProblem({ termsTitle: 'Terms', termsBody: 'Real terms', valuation: 'Real valuation' })).toBeNull();
    const ctx = await gm();
    const job = await newJob(ctx);
    // Put placeholder wording back for this business's Local terms, then try to issue.
    const restore = await read(ctx, async (s) => (await s.db.select().from(hhmcTemplates).where(and(s.where(hhmcTemplates), eq(hhmcTemplates.key, 'terms_local'))))[0]);
    await arrange('hhmc', 'live', (s) => txOf(s).update(hhmcTemplates).set({ body: 'PLACEHOLDER – manager to replace.' }).where(eq(hhmcTemplates.id, restore.id)));
    try {
      await expect(sendEstimate(ctx, job.id)).rejects.toThrow(/placeholder wording.*Settings › Templates/);
    } finally {
      await arrange('hhmc', 'live', (s) => txOf(s).update(hhmcTemplates).set({ body: restore.body }).where(eq(hhmcTemplates.id, restore.id)));
    }
  });
});

describe('public quote form', () => {
  it('"How did you hear about us?" and the note are optional', () => {
    const lead = leadFromWebsiteQuote({ 'first-name': 'Pat', 'last-name': 'Tester', email: 'pat@example.com', phone: '6075550100', 'move-date': '2031-06-01', 'origin-address': '1 A St', 'origin-zip': '14850', 'destination-address': '2 B St', 'destination-zip': '14850' });
    expect(lead).toMatchObject({ sourceDetail: null, customerNote: null });
  });
});
