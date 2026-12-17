/**
 * The launch review's fixes (docs/DECISIONS.md REV-1…REV-5): the deposit an invoice credits, card
 * payments that are held or get no answer, the crew on the move days, and the estimate builder
 * used twice or for labor only. Fake data; Authorize.net is the stand-in in anet-fake.ts.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { payments } from '@/core/db/schema';
import { withScope } from '@/core/db/scope';
import { buildLinkContext } from '@/core/links/links';
import { systemContext } from '@/core/tenancy/system';
import { paymentEntity } from '@/core/records/core-entities';
import { updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { estimateEntity, jobEntity } from '@/modules/hhmc/entities';
import { P } from '@/modules/hhmc/permissions';
import { hhmcEstimates, hhmcInvoices, hhmcJobs, hhmcNotes } from '@/modules/hhmc/schema';
import { addJobDay, bookJob, jobDaysOf, setActualTime } from '@/modules/hhmc/services/booking';
import { applyBuilder } from '@/modules/hhmc/services/builder';
import { chargeBalance, checkPaymentByLink, checkPendingInScope, checkPendingPayment, hasPendingPaymentByLink, payByLink, paySavedCardByLink, quoteByLink, refundJobPayment, savedCardForLink } from '@/modules/hhmc/services/card-payments';
import { customerLinkFor } from '@/modules/hhmc/services/estimates';
import { balanceOf, createInvoice, invoiceLinkFor, sendInvoice } from '@/modules/hhmc/services/invoices';
import { createJob, updateJob } from '@/modules/hhmc/services/jobs';
import { addQuoteLine, quoteSummary } from '@/modules/hhmc/services/quote';
import { FAKE_KEYS, installFakeAnet } from './anet-fake';
import { dayFromNow, gm, newJob, payDeposit, signedJob, tag } from './hhmc-helpers';
import { linkTokenOf } from './link-token';

const ENV_NAMES = ['PAYMENT_PROVIDER', 'AUTHORIZENET_LIVE_ENABLED', ...Object.keys(FAKE_KEYS)];
const saved: Record<string, string | undefined> = {};
let anet: ReturnType<typeof installFakeAnet>;

beforeAll(() => {
  for (const name of ENV_NAMES) saved[name] = process.env[name];
  delete process.env.AUTHORIZENET_LIVE_ENABLED;
  Object.assign(process.env, FAKE_KEYS, { PAYMENT_PROVIDER: 'authorizenet' });
  anet = installFakeAnet();
});
afterEach(() => anet.up());
afterAll(() => {
  anet.uninstall();
  for (const name of ENV_NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

const BILLING = { firstName: 'Parity', lastName: 'Tester', address: '1 Main St', city: 'Ithaca', state: 'NY', zip: '14850' };
const later = () => new Date(Date.now() + 11 * 60_000);
const read = <T>(ctx: BusinessContext, fn: Parameters<typeof withScope<T>>[2]) => withScope(ctx, P.jobsRead, fn);
const estimateNow = (ctx: BusinessContext, id: string) => read(ctx, async (s) => (await s.db.select().from(hhmcEstimates).where(and(s.where(hhmcEstimates), eq(hhmcEstimates.id, id))))[0]);
const invoiceNow = (ctx: BusinessContext, id: string) => read(ctx, async (s) => (await s.db.select().from(hhmcInvoices).where(and(s.where(hhmcInvoices), eq(hhmcInvoices.id, id))))[0]);
const jobNow = (ctx: BusinessContext, id: string) => read(ctx, async (s) => (await s.db.select().from(hhmcJobs).where(and(s.where(hhmcJobs), eq(hhmcJobs.id, id))))[0]);
const paymentsOf = (ctx: BusinessContext, id: string) => read(ctx, (s) => s.db.select().from(payments).where(and(s.where(payments), eq(payments.subjectId, id))).orderBy(payments.createdAt));
const notesOf = (ctx: BusinessContext, id: string) => read(ctx, async (s) => (await s.db.select().from(hhmcNotes).where(and(s.where(hhmcNotes), eq(hhmcNotes.jobId, id)))).map((n) => n.body).join('\n'));
const charges = () => anet.all().filter((t) => t.type === 'charge').length;

async function pay(customer: BusinessContext) {
  const quote = await quoteByLink(customer, 'credit');
  return payByLink(customer, { opaque: anet.token('visa'), funding: 'credit', billing: BILLING, attemptKey: `a${tag()}`, expectedTotalCents: quote.totalCents, ip: null });
}
async function toPay(ctx: BusinessContext) {
  const { job, estimate } = await signedJob(ctx);
  return { job, estimate, customer: await buildLinkContext(await linkTokenOf(await customerLinkFor(ctx, estimate.id))) };
}
async function invoiced(ctx: BusinessContext, jobId: string) {
  await bookJob(ctx, jobId);
  const [day] = await read(ctx, (s) => jobDaysOf(s, jobId));
  await setActualTime(ctx, jobId, day.id, '4');
  return createInvoice(ctx, jobId);
}
async function openInvoice(ctx: BusinessContext) {
  const { job, customer } = await toPay(ctx);
  expect((await pay(customer)).status).toBe('succeeded');
  const { id } = await invoiced(ctx, job.id);
  await sendInvoice(ctx, id);
  return { job, invoice: await invoiceNow(ctx, id), customer: await buildLinkContext(await linkTokenOf(await invoiceLinkFor(ctx, id))) };
}

describe('the deposit an invoice credits (REV-1)', () => {
  it('an ordinary deposit: exactly what was paid', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDeposit(ctx, estimate.id);
    expect((await invoiceNow(ctx, (await invoiced(ctx, job.id)).id)).depositReceivedCents).toBe(estimate.depositCents);
  });

  it('a deposit refunded in part before the invoice: only what was kept', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDeposit(ctx, estimate.id);
    await bookJob(ctx, job.id);
    const [payment] = await paymentsOf(ctx, estimate.id);
    expect((await refundJobPayment(ctx, payment.id, { amount: '10.00', reason: 'Goodwill' })).ok).toBe(true);
    const [day] = await read(ctx, (s) => jobDaysOf(s, job.id));
    await setActualTime(ctx, job.id, day.id, '4');
    const invoice = await createInvoice(ctx, job.id);
    expect((await invoiceNow(ctx, invoice.id)).depositReceivedCents).toBe(estimate.depositCents - 1000);
  });

  it('an imported deposit of another amount is credited as paid, and refunding it lowers the estimate and the invoice', async () => {
    const ctx = await gm();
    const { job, estimate } = await signedJob(ctx);
    await payDeposit(ctx, estimate.id);
    const [payment] = await paymentsOf(ctx, estimate.id);
    // As the importer writes it: its own amount, and no payment id on the estimate.
    const paid = estimate.depositCents + 2500;
    await withScope(ctx, P.estimatesWrite, async (s) => {
      await updateRecord(s, paymentEntity, payment.id, { amountCents: paid });
      await updateRecord(s, estimateEntity, estimate.id, { depositPaymentId: null, depositPaidCents: paid });
    });
    const invoice = await invoiced(ctx, job.id);
    expect((await invoiceNow(ctx, invoice.id)).depositReceivedCents).toBe(paid);
    await refundJobPayment(ctx, payment.id, { amount: '25.00', reason: 'Overpaid' });
    expect((await invoiceNow(ctx, invoice.id)).depositReceivedCents).toBe(estimate.depositCents);
    expect((await estimateNow(ctx, estimate.id)).depositPaidCents).toBe(estimate.depositCents);
  });
});

describe('card payments that are held or get no answer (REV-2)', () => {
  it('held for review: kept as pending, staff are told, no second charge; approved later, it counts once', async () => {
    const ctx = await gm();
    const { job, estimate, customer } = await toPay(ctx);
    anet.holdNext();
    expect(await pay(customer)).toMatchObject({ status: 'processing', message: expect.stringMatching(/do not pay again/i) });
    const [row] = await paymentsOf(ctx, estimate.id);
    expect(row).toMatchObject({ status: 'pending', provider: 'authorizenet', paidAt: null });
    expect(await hasPendingPaymentByLink(customer)).toBe(true);
    expect(await notesOf(ctx, job.id)).toMatch(/Do not charge the customer again/);

    const before = charges();
    expect((await pay(customer)).status).toBe('processing');
    expect(charges()).toBe(before);

    anet.txn(row.providerRef!)!.status = 'capturedPendingSettlement';
    expect((await checkPaymentByLink(customer))?.status).toBe('succeeded');
    expect((await estimateNow(ctx, estimate.id)).depositPaidCents).toBe(estimate.depositCents);
    expect((await paymentsOf(ctx, estimate.id)).map((p) => p.status)).toEqual(['succeeded']);
    expect((await jobNow(ctx, job.id)).bookingStatus).toBe('needs_scheduling');
    expect(await checkPaymentByLink(customer)).toBeNull();
  });

  it.each(['declined', 'voided'])('held, then %s: no money is recorded and the customer can pay again', async (status) => {
    const ctx = await gm();
    const { estimate, customer } = await toPay(ctx);
    anet.holdNext();
    await pay(customer);
    const [row] = await paymentsOf(ctx, estimate.id);
    anet.txn(row.providerRef!)!.status = status;
    expect(await checkPendingPayment(ctx, row.id)).toMatch(/not charged/);
    expect((await estimateNow(ctx, estimate.id)).depositPaidCents).toBe(0);
    expect((await pay(customer)).status).toBe('succeeded');
    expect((await paymentsOf(ctx, estimate.id)).map((p) => p.status)).toEqual(['failed', 'succeeded']);
  });

  it('charged, but neither the answer nor the lookup came back: found on the next try, charged once', async () => {
    const ctx = await gm();
    const { estimate, customer } = await toPay(ctx);
    const before = charges();
    anet.loseNextAnswer();
    anet.outage('getUnsettledTransactionListRequest');
    expect(await pay(customer)).toMatchObject({ status: 'processing' });
    expect(await pay(customer)).toMatchObject({ status: 'processing' });
    anet.up();
    expect(await pay(customer)).toMatchObject({ status: 'succeeded' });
    expect(charges()).toBe(before + 1);
    expect(await paymentsOf(ctx, estimate.id)).toHaveLength(1);
  });

  it('never reached Authorize.net: blocked for ten minutes, then cleared so the customer can pay', async () => {
    const ctx = await gm();
    const { estimate, customer } = await toPay(ctx);
    anet.outage('createTransactionRequest');
    expect((await pay(customer)).status).toBe('processing');
    anet.up();
    expect((await checkPaymentByLink(customer))?.status).toBe('processing');
    expect(await checkPaymentByLink(customer, later())).toBeNull();
    expect((await paymentsOf(ctx, estimate.id))[0]).toMatchObject({ status: 'failed', failureReason: expect.stringMatching(/no record/) });
    expect((await pay(customer)).status).toBe('succeeded');
  });

  it('charged without an answer and settled overnight: still found, never closed as "not charged"', async () => {
    const ctx = await gm();
    const { estimate, customer } = await toPay(ctx);
    anet.loseNextAnswer();
    anet.outage('getUnsettledTransactionListRequest');
    await pay(customer);
    anet.up();
    const [row] = await paymentsOf(ctx, estimate.id);
    anet.settle(new Date());
    // Settled transactions are no longer in the unsettled list; a refused list is not an answer.
    anet.outage('getSettledBatchListRequest');
    expect((await checkPaymentByLink(customer, later()))?.status).toBe('processing');
    anet.up();
    expect(await checkPendingPayment(ctx, row.id, later())).toMatch(/went through/);
    expect((await estimateNow(ctx, estimate.id)).depositPaidCents).toBe(estimate.depositCents);
  });

  it('no invoice while the deposit payment is being checked: it would bill the deposit again', async () => {
    const ctx = await gm();
    const { job, estimate, customer } = await toPay(ctx);
    anet.holdNext();
    await pay(customer);
    await payDeposit(ctx, estimate.id).catch(() => undefined);
    await withScope(ctx, P.jobsWrite, (s) => updateRecord(s, jobEntity, job.id, { stage: 'booked' }));
    await expect(createInvoice(ctx, job.id)).rejects.toThrow(/still being checked/);
  });

  it('the scheduler: a pending payment it cannot read does not stop the others', async () => {
    const ctx = await gm();
    const bad = await toPay(ctx);
    anet.holdNext();
    await pay(bad.customer);
    const good = await toPay(ctx);
    anet.holdNext();
    await pay(good.customer);
    const [badRow] = await paymentsOf(ctx, bad.estimate.id);
    const [goodRow] = await paymentsOf(ctx, good.estimate.id);
    // The first one now points at a transaction that is not ours.
    await withScope(ctx, P.estimatesWrite, (s) => updateRecord(s, paymentEntity, badRow.id, { providerRef: anet.foreignCharge(10) }));
    anet.txn(goodRow.providerRef!)!.status = 'capturedPendingSettlement';
    const system = await systemContext('hhmc', 'live');
    expect(await withScope(system, 'business.overview.read', (s) => checkPendingInScope(s))).toMatch(/settled 1, failed 1/);
    expect((await estimateNow(ctx, good.estimate.id)).depositPaidCents).toBe(good.estimate.depositCents);
    expect((await paymentsOf(ctx, bad.estimate.id))[0].status).toBe('pending');
    await withScope(ctx, P.estimatesWrite, (s) => updateRecord(s, paymentEntity, badRow.id, { status: 'failed' }));
  });

  it('a saved card held on an invoice: not a decline, not charged twice by anyone; the scheduler settles it', async () => {
    const ctx = await gm();
    const { invoice, customer } = await openInvoice(ctx);
    const quote = (await savedCardForLink(customer))!;
    anet.holdNext();
    const held = await chargeBalance(ctx, invoice.id, { attemptKey: `b${tag()}`, expectedTotalCents: quote.totalCents });
    expect(held).toMatchObject({ ok: false, message: expect.stringMatching(/Do not charge the customer again/) });
    const before = charges();
    expect((await chargeBalance(ctx, invoice.id, { attemptKey: `b${tag()}`, expectedTotalCents: quote.totalCents })).ok).toBe(false);
    expect((await paySavedCardByLink(customer, { attemptKey: `s${tag()}`, expectedTotalCents: quote.totalCents })).status).toBe('processing');
    expect(charges()).toBe(before);

    const [row] = await paymentsOf(ctx, invoice.id);
    anet.txn(row.providerRef!)!.status = 'capturedPendingSettlement';
    // As the scheduler runs it (only this task: the others would touch what other tests rely on).
    const system = await systemContext('hhmc', 'live');
    expect(await withScope(system, 'business.overview.read', (s) => checkPendingInScope(s))).toMatch(/settled [1-9]/);
    const paid = await invoiceNow(ctx, invoice.id);
    expect(paid.status).toBe('paid');
    expect(balanceOf(paid)).toBe(0);
  });

  it('the webhook settles a pending payment too, and the page then finds nothing pending', async () => {
    const { handleAuthorizeNetWebhook } = await import('@/core/payments/webhook');
    const ctx = await gm();
    const { estimate, customer } = await toPay(ctx);
    anet.holdNext();
    await pay(customer);
    const [row] = await paymentsOf(ctx, estimate.id);
    anet.txn(row.providerRef!)!.status = 'capturedPendingSettlement';
    const n = anet.notification('net.authorize.payment.fraud.approved', row.providerRef!);
    expect(await handleAuthorizeNetWebhook(n.body, n.signature)).toMatchObject({ status: 200, body: 'payment succeeded' });
    expect((await estimateNow(ctx, estimate.id)).depositPaidCents).toBe(estimate.depositCents);
    expect(await hasPendingPaymentByLink(customer)).toBe(false);
  });
});

const build = (over: Record<string, unknown> = {}) => ({ crewSize: 3, hoursMode: 'split', loadHours: '2', driveHours: '1', unloadHours: '2', truckSize: '16', truckCount: 1, truckDays: '1', valuation: true, ...over });
const names = async (ctx: BusinessContext, jobId: string) => (await read(ctx, (s) => quoteSummary(s, jobId))).lines.map((l) => l.name);
const crews = async (ctx: BusinessContext, jobId: string) => (await read(ctx, (s) => jobDaysOf(s, jobId))).map((d) => d.crewSize);

describe('crew and the estimate builder (REV-4, REV-5)', () => {
  it('the crew chosen in the builder reaches the move days; a day with its own crew keeps it', async () => {
    const ctx = await gm();
    const job = await newJob(ctx);
    await addJobDay(ctx, job.id, { dayDate: dayFromNow(810), startTime: '08:00', hours: '4', crewSize: '2', trucks: '1' });
    await addJobDay(ctx, job.id, { dayDate: dayFromNow(811), startTime: '08:00', hours: '4', crewSize: '5', trucks: '1' });
    await applyBuilder(ctx, job.id, build());
    expect(await crews(ctx, job.id)).toEqual([3, 3, 5]);
    expect((await names(ctx, job.id)).filter((n) => /Day 2$/.test(n))).toContain('3 Men – Day 2');
  });

  it('used twice: labor, truck and coverage are replaced, hand-added lines stay', async () => {
    const ctx = await gm();
    const job = await newJob(ctx);
    await applyBuilder(ctx, job.id, build());
    await addQuoteLine(ctx, job.id, { section: 'transportation_labor', name: 'Piano handling', unit: 'each', qty: '1', rate: '100' });
    const first = await names(ctx, job.id);
    await applyBuilder(ctx, job.id, build({ crewSize: 4 }));
    const second = await names(ctx, job.id);
    expect(second).toHaveLength(first.length);
    expect(second.filter((n) => /^\d Men/.test(n)).sort()).toEqual(['4 Men – Drive', '4 Men – Load', '4 Men – Unload']);
    expect(second).toContain('Piano handling');
  });

  it('labor only (0 trucks): no truck fee from the start, from the builder, or after trucks are set to 0', async () => {
    const ctx = await gm();
    const withTruck = await newJob(ctx);
    const isTruck = (n: string) => /truck/i.test(n);
    expect((await names(ctx, withTruck.id)).some(isTruck)).toBe(true);
    const details = { originAddress: '1 Test St, Ithaca, NY', destinationAddress: '2 Test St, Ithaca, NY', serviceType: 'local' as const, crewSize: 4, trucks: 0 };
    await updateJob(ctx, withTruck.id, { ...details, moveDate: withTruck.moveDate });
    expect((await names(ctx, withTruck.id)).some(isTruck)).toBe(false);
    expect(await crews(ctx, withTruck.id)).toEqual([4]);
    // A truck after all: its fee comes back, once.
    await updateJob(ctx, withTruck.id, { ...details, trucks: 1, moveDate: withTruck.moveDate });
    expect((await names(ctx, withTruck.id)).filter(isTruck)).toEqual(["16' Truck Local"]);

    const job = await createJob(ctx, { ...details, customerId: withTruck.customerId, moveDate: dayFromNow(820) });
    expect((await names(ctx, job.id)).some(isTruck)).toBe(false);
    await applyBuilder(ctx, job.id, build({ truckCount: 0 }));
    expect((await names(ctx, job.id)).some(isTruck)).toBe(false);
    expect(await jobNow(ctx, job.id)).toMatchObject({ trucks: 0, ownTruck: false });
  });
});
