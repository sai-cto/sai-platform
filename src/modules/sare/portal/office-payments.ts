/** Payments from the managers' side: the list, refunds, checks and cash, and the test-mode buttons. */
import { randomUUID } from 'node:crypto';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import { authorize } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatMoney } from '@/ui/format';
import { isDay } from '../billing-rules';
import { P } from '../permissions';
import { addDays, dayInZone, TIME_ZONE } from '../rules';
import { sareLeaseParties, sareLeases, sareLedgerEntries, sarePeople, sareUnits } from '../schema';
import { requireId } from '../services/leases';
import { personNames, today } from '../services/portfolio';
import { requireRunHere } from '../services/switchover';
import { rentPaymentEntity } from './entities';
import { lockLeaseMoney, postPayment, takeBack } from './ledger';
import { notify } from './notices';
import { parseDollars, paymentById, type RentPayment } from './payments';
import { rentProvider } from './providers';
import { sareAutopays, sareRentPayments, type RentPaymentStatus } from './schema';
import { handleProviderEvent } from './webhook';

export const PAYMENT_STATUSES: RentPaymentStatus[] = ['created', 'processing', 'succeeded', 'failed', 'returned', 'refunded'];
const PAGE = 50;

export async function listOnlinePayments(s: Scope, filter: { status?: string; q?: string; page: number }) {
  authorize(s.ctx, P.moneyRead);
  const status = PAYMENT_STATUSES.find((x) => x === filter.status);
  const q = filter.q?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const where = and(
    s.where(sareRentPayments),
    status ? (status === 'processing' ? inArray(sareRentPayments.status, ['created', 'processing']) : eq(sareRentPayments.status, status)) : undefined,
    like ? or(ilike(sareRentPayments.number, like), ilike(sareUnits.name, like), ilike(sql`${sarePeople.firstName} || ' ' || ${sarePeople.lastName}`, like)) : undefined,
  );
  const base = () =>
    s.db
      .select({ payment: sareRentPayments, unitName: sareUnits.name, firstName: sarePeople.firstName, lastName: sarePeople.lastName })
      .from(sareRentPayments)
      .innerJoin(sareLeases, eq(sareLeases.id, sareRentPayments.leaseId))
      .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
      .innerJoin(sarePeople, eq(sarePeople.id, sareRentPayments.personId));
  const monthStart = `${today().slice(0, 7)}-01`;
  const [rows, all, totals, autopays] = await Promise.all([
    base().where(where).orderBy(desc(sareRentPayments.submittedAt)).limit(PAGE).offset((filter.page - 1) * PAGE),
    s.db.select({ n: sql<number>`count(*)::int` }).from(sareRentPayments).innerJoin(sareLeases, eq(sareLeases.id, sareRentPayments.leaseId)).innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId)).innerJoin(sarePeople, eq(sarePeople.id, sareRentPayments.personId)).where(where),
    s.db.select({ status: sareRentPayments.status, n: sql<number>`count(*)::int`, cents: sql<number>`sum(${sareRentPayments.amountCents} - ${sareRentPayments.refundedCents})::bigint`, monthCents: sql<number>`coalesce(sum(${sareRentPayments.amountCents} - ${sareRentPayments.refundedCents}) filter (where ${sareRentPayments.submittedAt} >= (${monthStart}::timestamp at time zone ${TIME_ZONE})), 0)::bigint` }).from(sareRentPayments).where(s.where(sareRentPayments)).groupBy(sareRentPayments.status),
    s.db.$count(sareAutopays, and(s.where(sareAutopays), eq(sareAutopays.status, 'active'))),
  ]);
  return { rows, total: all[0].n, totals: totals.map((t) => ({ ...t, cents: Number(t.cents), monthCents: Number(t.monthCents) })), autopays };
}

export async function officePayment(s: Scope, id: string): Promise<{ payment: RentPayment; unitName: string; person: string }> {
  authorize(s.ctx, P.moneyRead);
  requireId(id, 'payment');
  const payment = await paymentById(s, id);
  const [names, [unit]] = await Promise.all([personNames(s, [payment.personId]), s.db.select({ name: sareUnits.name }).from(sareLeases).innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId)).where(and(s.where(sareLeases, 'include'), eq(sareLeases.id, payment.leaseId)))]);
  return { payment, unitName: unit?.name ?? '', person: names.get(payment.personId) ?? '' };
}

/** The most that can still be given back on a payment (its fee only with the whole of it). */
export const refundable = (p: RentPayment) => (p.status === 'succeeded' ? p.amountCents - p.refundedCents : 0);

/**
 * Gives a payment back, all of it (with its fee) or part. This is the one place the processor is
 * asked while the lease's money is locked: two managers refunding at once must go one after the
 * other, and if saving fails afterwards, pressing again repeats the same refund (same key) instead
 * of making a second one.
 */
export async function refundPayment(ctx: BusinessContext, paymentId: string, input: { amount: string; reason: string }): Promise<string> {
  requireId(paymentId, 'payment');
  const reason = input.reason.trim().slice(0, 200);
  if (reason.length < 3) throw new ValidationError('Say why it is refunded. The resident sees this.');
  return withScope(ctx, P.billingWrite, async (s) => {
    await lockLeaseMoney(s, (await paymentById(s, paymentId)).leaseId);
    const payment = await paymentById(s, paymentId);
    const most = refundable(payment);
    const cents = input.amount.trim() ? parseDollars(input.amount) : most;
    if (most <= 0) throw new ValidationError('Only a completed payment can be refunded.');
    if (!cents) throw new ValidationError('Enter the amount in dollars, like 50.00.');
    if (cents > most) throw new ValidationError(`At most ${formatMoney(most)} can be refunded.`);
    const [line] = await s.db.select().from(sareLedgerEntries).where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.billingKey, `payment:${payment.id}`)));
    if (!line || !payment.providerRef) throw new NotFoundError('That payment is not on the ledger.');
    const charged = cents === most ? cents + payment.feeCents : cents; // the last of it brings the fee back
    const answer = await rentProvider(payment.provider, ctx.environment).refund({ ref: payment.providerRef, cents: charged, key: `refund:${payment.id}:${payment.refundedCents}` });
    if (!answer.ok) throw new ValidationError(`The refund was refused: ${answer.reason}`);
    await takeBack(s, line, { key: `refund:${payment.id}:${payment.refundedCents}`, day: today(), amountCents: cents, description: `Refund: ${reason}` });
    const refundedCents = payment.refundedCents + cents;
    await updateRecord(s, rentPaymentEntity, payment.id, { refundedCents, status: refundedCents >= payment.amountCents ? 'refunded' : 'succeeded' });
    await notify(s, { personIds: [payment.personId], kind: 'payment', title: `${formatMoney(charged)} refunded`, body: `It goes back to ${payment.methodLabel} within about 5 to 10 business days. Reason: ${reason}`, path: `payments/${payment.id}`, dedupeKey: `payment:${payment.id}:refund:${payment.refundedCents}` });
    return `${formatMoney(charged)} refunded.`;
  });
}

const received = z.object({
  personId: z.uuid('Choose who paid'),
  amount: z.string(),
  type: z.enum(['Check', 'Cash', 'Money order', 'Bank transfer'], { message: 'Choose how it was paid' }),
  reference: z.string().trim().max(60),
  day: z.string().refine(isDay, 'Choose the day it was received'),
});
export const RECEIVED_TYPES = received.shape.type.options;
const MAX_DAYS_BACK = 60;

/** A check, cash or a transfer the office received: on the ledger at once, oldest charge first. */
export async function recordReceivedPayment(ctx: BusinessContext, leaseId: string, raw: unknown): Promise<string> {
  requireId(leaseId, 'lease');
  const parsed = received.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const input = parsed.data;
  const cents = parseDollars(input.amount);
  if (!cents) throw new ValidationError('Enter the amount in dollars, like 1850.00.');
  if (input.day > today() || input.day < addDays(today(), -MAX_DAYS_BACK)) throw new ValidationError(`The day must be within the last ${MAX_DAYS_BACK} days.`);
  await withScope(ctx, P.billingWrite, async (s) => {
    await lockLeaseMoney(s, leaseId);
    const [row] = await s.db.select({ unitId: sareLeases.unitId, afKey: sareLeases.afKey, billedHereFrom: sareLeases.billedHereFrom }).from(sareLeases).innerJoin(sareLeaseParties, eq(sareLeaseParties.leaseId, sareLeases.id)).where(and(s.where(sareLeases), eq(sareLeases.id, leaseId), s.where(sareLeaseParties), eq(sareLeaseParties.personId, input.personId)));
    if (!row) throw new ValidationError('Choose someone on this lease.');
    requireRunHere(row, 'record the payment');
    const names = await personNames(s, [input.personId]);
    const id = randomUUID();
    await postPayment(s, { key: `received:${id}`, leaseId, unitId: row.unitId, personId: input.personId, party: names.get(input.personId) ?? null, day: input.day, amountCents: cents, paymentType: input.type, reference: input.reference || null, description: `${input.type} received at the office` });
    await notify(s, { personIds: [input.personId], kind: 'payment', title: `Payment received: ${formatMoney(cents)}`, body: `${input.type}${input.reference ? ` ${input.reference}` : ''}, received at the office. Thank you.`, path: 'payments', dedupeKey: `received:${id}` });
  });
  return `${formatMoney(cents)} recorded.`;
}

/** Undoes a recorded check or cash payment: a typo, or a check that bounced. */
export async function reverseReceivedPayment(ctx: BusinessContext, entryId: string): Promise<string> {
  requireId(entryId, 'payment');
  return withScope(ctx, P.billingWrite, async (s) => {
    const find = async () => (await s.db.select().from(sareLedgerEntries).where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.id, entryId))))[0];
    const line = await find();
    if (!line?.leaseId || !line.billingKey?.startsWith('received:')) throw new ValidationError('Only a check or cash payment recorded here can be reversed. Refund an online payment instead.');
    await lockLeaseMoney(s, line.leaseId);
    const key = line.billingKey.replace(/^received:/, 'reversed:');
    const done = await s.db.$count(sareLedgerEntries, and(s.where(sareLedgerEntries, 'include'), eq(sareLedgerEntries.billingKey, key)));
    if (done > 0) throw new ValidationError('That payment was already reversed.');
    await takeBack(s, line, { key, day: dayInZone(new Date()), amountCents: line.amountCents, description: `Reversed: ${line.description ?? 'payment'}`.slice(0, 200) });
    return `${formatMoney(line.amountCents)} reversed. The charges it paid are open again.`;
  });
}

/**
 * Test mode only: plays the bank's part for a pretend payment. It goes in as an event, the way
 * Stripe's news does, so the same code is exercised.
 */
export async function pretendBankAnswer(ctx: BusinessContext, paymentId: string, answer: 'clear' | 'return'): Promise<string> {
  requireId(paymentId, 'payment');
  authorize(ctx, P.billingWrite);
  if (ctx.environment !== 'sandbox') throw new ValidationError('Only in test mode.');
  const payment = await withScope(ctx, P.billingWrite, (s) => paymentById(s, paymentId));
  if (payment.provider !== 'simulator' || !payment.providerRef) throw new ValidationError('Only for pretend payments.');
  const base = { ref: payment.providerRef, paymentId: payment.id, totalCents: payment.amountCents + payment.feeCents };
  await handleProviderEvent(ctx, 'simulator', answer === 'clear' ? { ...base, id: `sim_evt_clear_${payment.id}`, rawType: 'simulator.cleared', kind: 'succeeded', reason: null } : { ...base, id: `sim_evt_return_${payment.id}`, rawType: 'simulator.returned', kind: 'returned', reason: 'Not enough money in the account' });
  return answer === 'clear' ? 'Cleared: the payment is on the ledger.' : 'Returned: the amount is due again.';
}
