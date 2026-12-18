/**
 * Matching the bank: each deposit from the processor is read with the payments, refunds, returns and
 * fees in it, matched to the portal's payments, and ticked off by a manager once it is on the bank
 * statement. It only reads at the processor and never moves money or touches a lease's ledger.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { createRecord, updateRecord } from '@/core/records/records';
import { authorize } from '@/core/rbac/permissions';
import type { BusinessContext, Environment } from '@/core/tenancy/context';
import { formatMoney } from '@/ui/format';
import { isDay } from '../billing-rules';
import { P } from '../permissions';
import { addDays } from '../rules';
import { requireId } from '../services/leases';
import { today } from '../services/portfolio';
import { rentProviderName } from './config';
import { payoutEntity, payoutItemEntity, providerEventEntity } from './entities';
import { parseDollars } from './payments';
import { CONFIRMED, payoutProblems, placeOf, type ItemFacts, type PayoutPlace } from './payout-rules';
import { stripePayoutItems, stripePayouts, type ProviderPayout, type ProviderPayoutItem } from './providers/payouts';
import { stripeKey } from './providers/stripe';
import { sarePayoutItems, sarePayouts, sareProviderEvents, sareRentPayments, type PayoutItemKind, type RentProviderName } from './schema';

export type Payout = typeof sarePayouts.$inferSelect;
export type PayoutItem = typeof sarePayoutItems.$inferSelect;
export type PayoutRow = { payout: Payout; items: (PayoutItem & ItemFacts)[]; problems: string[]; place: PayoutPlace; feesCents: number };

const PAGE = 50;
const DAY_MS = 86_400_000;
/** A payout can still fail days after it was sent, so the weeks before the newest one are read again. */
const READ_BACK_DAYS = 60;
/** Cleared money normally leaves within a few days. Longer than this is worth a question. */
const PAID_OUT_WITHIN_DAYS = 7;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** Is there a Stripe account to ask? Before it is connected there is nothing to do, and that is no error. */
export function payoutsConnected(environment: Environment, env: NodeJS.ProcessEnv = process.env): boolean {
  if (rentProviderName(environment, env) !== 'stripe') return false;
  try {
    return Boolean(stripeKey(environment, env));
  } catch {
    return false; // missing, or a key of the wrong kind: the Payouts page lists it as still to do
  }
}

async function payoutByRef(s: Scope, provider: RentProviderName, ref: string): Promise<Payout | undefined> {
  return (await s.db.select().from(sarePayouts).where(and(s.where(sarePayouts, 'include'), eq(sarePayouts.provider, provider), eq(sarePayouts.payoutRef, ref))))[0];
}

const netOf = async (s: Scope, payoutId: string): Promise<number> =>
  Number((await s.db.select({ net: sql<number>`coalesce(sum(${sarePayoutItems.netCents}), 0)::bigint` }).from(sarePayoutItems).where(and(s.where(sarePayoutItems), eq(sarePayoutItems.payoutId, payoutId))))[0].net);

/** Everything the first time; afterwards from some weeks before the newest payout we know. */
async function readSince(s: Scope): Promise<Date> {
  const [newest] = await s.db.select({ sentAt: sarePayouts.sentAt }).from(sarePayouts).where(and(s.where(sarePayouts, 'include'), eq(sarePayouts.provider, 'stripe'))).orderBy(desc(sarePayouts.sentAt)).limit(1);
  return new Date(newest ? newest.sentAt.getTime() - READ_BACK_DAYS * DAY_MS : 0);
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Reads Stripe's payouts. Safe to run any number of times. Returns how many were new or changed. How it
 * went is written down for the Payouts page, so a daily run that fails does not go unnoticed.
 */
export async function syncPayouts(ctx: BusinessContext): Promise<number> {
  authorize(ctx, P.billingWrite);
  if (!payoutsConnected(ctx.environment)) throw new ValidationError('Stripe is not connected, so there are no payouts to read.');
  try {
    const changed = await readPayouts(ctx);
    await noteCheck(ctx, null);
    return changed;
  } catch (error) {
    await noteCheck(ctx, messageOf(error));
    throw new ValidationError(`Stripe’s payouts could not all be read. ${messageOf(error)}`);
  }
}

async function readPayouts(ctx: BusinessContext): Promise<number> {
  let changed = 0;
  const failures: string[] = [];
  // Stripe is asked outside the transaction, so nothing here stays locked while it answers.
  for (const payout of await stripePayouts(ctx.environment, await withScope(ctx, P.moneyRead, readSince))) {
    try {
      if (await readPayout(ctx, payout)) changed += 1;
    } catch (error) {
      failures.push(`${payout.ref}: ${messageOf(error)}`); // the others are still read
    }
  }
  await withScope(ctx, P.billingWrite, matchLeftovers);
  if (failures.length) throw new Error(failures.join(' '));
  return changed;
}

/** False when nothing about it is new. */
async function readPayout(ctx: BusinessContext, payout: ProviderPayout): Promise<boolean> {
  const complete = await withScope(ctx, P.moneyRead, async (s) => {
    const known = await payoutByRef(s, 'stripe', payout.ref);
    if (known?.archivedAt) return true; // a failed one somebody put away stays away
    return known !== undefined && known.status === payout.status && (!known.automatic || (await netOf(s, known.id)) === known.amountCents);
  });
  if (complete) return false;
  const items = payout.automatic ? await stripePayoutItems(ctx.environment, payout.ref) : [];
  await withScope(ctx, P.billingWrite, (s) => savePayout(s, 'stripe', payout, items));
  return true;
}

const CHECK = 'payout-check';

async function noteCheck(ctx: BusinessContext, problem: string | null): Promise<void> {
  await withScope(ctx, P.billingWrite, async (s) => {
    await takeLock(s, CHECK);
    const [last] = await s.db.select().from(sareProviderEvents).where(and(s.where(sareProviderEvents, 'include'), eq(sareProviderEvents.eventId, CHECK)));
    const now = { result: problem?.slice(0, 500) ?? null, processedAt: new Date() };
    if (last) await updateRecord(s, providerEventEntity, last.id, now);
    else await createRecord(s, providerEventEntity, { eventId: CHECK, type: CHECK, ...now });
  });
}

/** When Stripe was last asked, and what went wrong, if anything. Null = never. */
export async function lastCheck(s: Scope): Promise<{ at: Date | null; problem: string | null } | null> {
  authorize(s.ctx, P.moneyRead);
  const [last] = await s.db.select().from(sareProviderEvents).where(and(s.where(sareProviderEvents), eq(sareProviderEvents.eventId, CHECK)));
  return last ? { at: last.processedAt, problem: last.result } : null;
}

async function savePayout(s: Scope, provider: RentProviderName, payout: ProviderPayout, items: ProviderPayoutItem[]): Promise<Payout> {
  await takeLock(s, `payout:${payout.ref}`);
  const { ref, ...facts } = payout;
  const known = await payoutByRef(s, provider, ref);
  const row = known ? await updateRecord(s, payoutEntity, known.id, facts) : await createRecord(s, payoutEntity, { provider, payoutRef: ref, ...facts });
  const have = new Set((await s.db.select({ ref: sarePayoutItems.itemRef }).from(sarePayoutItems).where(and(s.where(sarePayoutItems), eq(sarePayoutItems.payoutId, row.id)))).map((i) => i.ref));
  const fresh = items.filter((i) => !have.has(i.ref));
  const ours = await paymentIds(s, provider, fresh.flatMap((i) => i.paymentRef ?? []));
  for (const { ref: itemRef, ...item } of fresh) await createRecord(s, payoutItemEntity, { payoutId: row.id, itemRef, ...item, paymentId: (item.paymentRef && ours.get(item.paymentRef)) || null });
  return row;
}

async function paymentIds(s: Scope, provider: RentProviderName, refs: string[]): Promise<Map<string, string>> {
  if (!refs.length) return new Map();
  const rows = await s.db.select({ id: sareRentPayments.id, ref: sareRentPayments.providerRef }).from(sareRentPayments).where(and(s.where(sareRentPayments, 'include'), eq(sareRentPayments.provider, provider), inArray(sareRentPayments.providerRef, refs)));
  return new Map(rows.map((r) => [r.ref!, r.id]));
}

/** Lines whose payment got its reference only after the payout was read. */
async function matchLeftovers(s: Scope): Promise<void> {
  const loose = await s.db.select().from(sarePayoutItems).where(and(s.where(sarePayoutItems), isNull(sarePayoutItems.paymentId), sql`${sarePayoutItems.paymentRef} is not null`));
  const ours = await paymentIds(s, 'stripe', loose.map((i) => i.paymentRef!));
  for (const item of loose) if (ours.has(item.paymentRef!)) await updateRecord(s, payoutItemEntity, item.id, { paymentId: ours.get(item.paymentRef!)! });
}

async function withItems(s: Scope, payouts: Payout[]): Promise<PayoutRow[]> {
  if (!payouts.length) return [];
  const rows = await s.db
    .select({ item: sarePayoutItems, payment: sareRentPayments })
    .from(sarePayoutItems)
    .leftJoin(sareRentPayments, eq(sareRentPayments.id, sarePayoutItems.paymentId))
    .where(and(s.where(sarePayoutItems), inArray(sarePayoutItems.payoutId, payouts.map((p) => p.id))))
    .orderBy(asc(sarePayoutItems.kind), desc(sarePayoutItems.grossCents));
  const paymentIdsHere = [...new Set(rows.flatMap((r) => r.item.paymentId ?? []))];
  const back = paymentIdsHere.length ? await s.db.select({ id: sarePayoutItems.paymentId }).from(sarePayoutItems).where(and(s.where(sarePayoutItems), eq(sarePayoutItems.kind, 'return'), inArray(sarePayoutItems.paymentId, paymentIdsHere))) : [];
  const wentBack = new Set(back.map((b) => b.id));
  return payouts.map((payout) => {
    const items = rows.filter((r) => r.item.payoutId === payout.id).map((r) => ({ ...r.item, payment: r.payment, wentBack: wentBack.has(r.item.paymentId) }));
    return { payout, items, problems: payoutProblems(payout, items), place: placeOf(payout, today(), daysBetween), feesCents: items.reduce((sum, i) => sum + (i.kind === 'fee' ? -i.netCents : i.feeCents), 0) };
  });
}

export async function listPayouts(s: Scope, page: number): Promise<{ rows: PayoutRow[]; total: number }> {
  authorize(s.ctx, P.moneyRead);
  const [payouts, total] = await Promise.all([
    s.db.select().from(sarePayouts).where(s.where(sarePayouts)).orderBy(desc(sarePayouts.sentAt), desc(sarePayouts.id)).limit(PAGE).offset((page - 1) * PAGE),
    s.db.$count(sarePayouts, s.where(sarePayouts)),
  ]);
  return { rows: await withItems(s, payouts), total };
}

export async function getPayout(s: Scope, id: string): Promise<PayoutRow> {
  authorize(s.ctx, P.moneyRead);
  const [payout] = await s.db.select().from(sarePayouts).where(and(s.where(sarePayouts), eq(sarePayouts.id, requireId(id, 'payout'))));
  if (!payout) throw new NotFoundError('That payout was not found.');
  return (await withItems(s, [payout]))[0];
}

/** Payments the bank confirmed that no payout has brought yet, oldest first. */
export async function notPaidOut(s: Scope): Promise<{ payment: typeof sareRentPayments.$inferSelect; late: boolean }[]> {
  authorize(s.ctx, P.moneyRead);
  const rows = await s.db
    .select({ payment: sareRentPayments })
    .from(sareRentPayments)
    .where(and(s.where(sareRentPayments), eq(sareRentPayments.provider, rentProviderName(s.ctx.environment)), inArray(sareRentPayments.status, CONFIRMED), sql`not exists (select 1 from ${sarePayoutItems} i where i.payment_id = ${sareRentPayments.id} and i.kind = 'payment' and i.archived_at is null)`))
    .orderBy(asc(sareRentPayments.settledAt));
  const limit = Date.now() - PAID_OUT_WITHIN_DAYS * DAY_MS;
  return rows.map(({ payment }) => ({ payment, late: (payment.settledAt ?? payment.submittedAt).getTime() < limit }));
}

/** A manager found the deposit on the bank statement. An amount that differs is kept and flagged, not refused. */
export async function markSeen(ctx: BusinessContext, id: string, input: { day: string; amount: string }): Promise<string> {
  const cents = parseDollars(input.amount);
  if (!cents) throw new ValidationError('Enter the amount on the bank statement, like 1850.00.');
  if (!isDay(input.day) || input.day > today()) throw new ValidationError('Choose the day it reached the bank.');
  return withScope(ctx, P.billingWrite, async (s) => {
    const { payout } = await getPayout(s, id);
    if (payout.status === 'failed' || payout.status === 'canceled') throw new ValidationError('This payout failed, so it is not at the bank. Look for the one that replaced it.');
    if (input.day < addDays(payout.sentAt.toISOString().slice(0, 10), -1)) throw new ValidationError('That is before Stripe sent it.');
    await updateRecord(s, payoutEntity, payout.id, { bankSeenOn: input.day, bankAmountCents: cents });
    return cents === payout.amountCents ? 'Matched with the bank.' : `Saved. The bank has ${formatMoney(Math.abs(cents - payout.amountCents))} ${cents > payout.amountCents ? 'more' : 'less'} than Stripe sent.`;
  });
}

export async function unmarkSeen(ctx: BusinessContext, id: string): Promise<void> {
  return withScope(ctx, P.billingWrite, async (s) => {
    const { payout } = await getPayout(s, id);
    await updateRecord(s, payoutEntity, payout.id, { bankSeenOn: null, bankAmountCents: null });
  });
}

// ---- test mode -----------------------------------------------------------------------------------

/** Made-up fees, about what Stripe charges: 0.8% up to $5 for a bank payment, 2.9% and 30¢ for a card. */
const pretendFee = (kind: string, cents: number) => (kind === 'bank' ? Math.min(Math.round(cents * 0.008), 500) : Math.round(cents * 0.029) + 30);

type PaymentRow = typeof sareRentPayments.$inferSelect;

/** What the bank has not seen of this payment yet: the payment itself, or money that went back since. */
function pretendItems(p: PaymentRow, sent: PayoutItem[]): ProviderPayoutItem[] {
  const gross = p.amountCents + p.feeCents;
  const before = (kind: PayoutItemKind) => -sent.filter((i) => i.kind === kind).reduce((sum, i) => sum + i.grossCents, 0);
  const line = (kind: PayoutItemKind, cents: number, fee = 0): ProviderPayoutItem => ({ ref: `sim_txn_${randomUUID()}`, kind, grossCents: cents, feeCents: fee, netCents: cents - fee, paymentRef: p.providerRef, description: null });
  const refunded = (p.status === 'refunded' ? gross : p.refundedCents) - before('refund');
  const returned = (p.status === 'returned' ? gross - p.refundedCents : 0) - before('return');
  return [
    ...(sent.some((i) => i.kind === 'payment') ? [] : [line('payment', gross, pretendFee(p.methodKind, gross))]),
    ...(refunded > 0 ? [line('refund', -refunded)] : []),
    ...(returned > 0 ? [line('return', -returned)] : []),
  ];
}

/** Test mode without Stripe: pays out everything that has cleared, less what went back, the way Stripe would. */
export async function pretendPayout(ctx: BusinessContext): Promise<string> {
  if (ctx.environment !== 'sandbox' || rentProviderName('sandbox') !== 'simulator') throw new ValidationError('Only for pretend payments, in test mode.');
  return withScope(ctx, P.billingWrite, async (s) => {
    await takeLock(s, 'pretend-payout');
    const payments = await s.db.select().from(sareRentPayments).where(and(s.where(sareRentPayments), eq(sareRentPayments.provider, 'simulator'), inArray(sareRentPayments.status, CONFIRMED)));
    const sent = await s.db.select().from(sarePayoutItems).where(s.where(sarePayoutItems));
    const items = payments.flatMap((p) => pretendItems(p, sent.filter((i) => i.paymentId === p.id)));
    const amountCents = items.reduce((sum, i) => sum + i.netCents, 0);
    if (amountCents <= 0) throw new ValidationError('Nothing has cleared since the last payout.');
    await savePayout(s, 'simulator', { ref: `sim_po_${randomUUID()}`, amountCents, status: 'paid', automatic: true, sentAt: new Date(), arrivesOn: today(), failureReason: null }, items);
    return `${formatMoney(amountCents)} is on its way to the pretend bank.`;
  });
}
