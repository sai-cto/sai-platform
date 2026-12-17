/**
 * Autopay: once a month, pays whatever is due on a lease from a saved account. The daily scheduled
 * run starts it (see autopay-days.ts for when).
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { logServerError } from '@/core/health/errors';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatMoney } from '@/ui/format';
import { monthOf } from '../billing-rules';
import { P } from '../permissions';
import { dayInZone } from '../rules';
import { loadSettings, type SareSettings } from '../settings';
import { runHere } from '../switchover';
import { openLeases, ownLease, residentForEmail, type Resident } from './access';
import { AUTOPAY_DAYS, autopayKey, runsOn } from './autopay-days';
import { loadBalance } from './balance';
import { feeRules, paymentsOpen } from './config';
import { autopayEntity } from './entities';
import { lockLeaseMoney } from './ledger';
import { processingFee } from './money-rules';
import { begin, MIN_PAYMENT_CENTS, ownMethod, requirePayableHere, requirePayments, submit } from './payments';
import { notify } from './notices';
import { sareAutopays, sarePaymentMethods, sarePortalAccounts, sareRentPayments } from './schema';

export type Autopay = typeof sareAutopays.$inferSelect;

export type AutopayInput = { leaseId: string; methodId: string; dayOfMonth: number; maxCents: number | null };

export async function saveAutopay(r: Resident, input: AutopayInput): Promise<Autopay> {
  const settings = await requirePayments(r.ctx);
  const lease = ownLease(r, input.leaseId);
  if (!lease.seesMoney) throw new NotFoundError();
  requirePayableHere(lease);
  if (!(AUTOPAY_DAYS as readonly number[]).includes(input.dayOfMonth)) throw new ValidationError('Choose a day from the 1st to the 5th.');
  if (input.maxCents !== null && input.maxCents < MIN_PAYMENT_CENTS) throw new ValidationError('The limit must be at least $1.');
  return withScope(r.ctx, P.billingWrite, async (s) => {
    await lockLeaseMoney(s, lease.id);
    const method = await ownMethod(s, r.account.id, input.methodId);
    if (method.kind !== 'bank' && !settings.acceptCards) throw new ValidationError('Cards aren’t accepted right now. Use a bank account.');
    const values = { methodId: method.id, dayOfMonth: input.dayOfMonth, maxCents: input.maxCents, status: 'active' as const, pausedReason: null, authorizedAt: new Date() };
    const [existing] = await s.db.select().from(sareAutopays).where(and(s.where(sareAutopays), eq(sareAutopays.accountId, r.account.id), eq(sareAutopays.leaseId, lease.id)));
    return existing ? updateRecord(s, autopayEntity, existing.id, values) : createRecord(s, autopayEntity, { ...values, accountId: r.account.id, personId: lease.personId, leaseId: lease.id });
  });
}

export function stopAutopay(r: Resident, leaseId: string): Promise<void> {
  const lease = ownLease(r, leaseId);
  return withScope(r.ctx, P.billingWrite, async (s) => {
    const rows = await s.db.select().from(sareAutopays).where(and(s.where(sareAutopays), eq(sareAutopays.accountId, r.account.id), eq(sareAutopays.leaseId, lease.id)));
    for (const row of rows) await archiveRecord(s, autopayEntity, row.id);
  });
}

/**
 * The daily run. Each autopay is its own transaction, so one that fails (it is logged) never holds
 * up the others, and no lease's money stays locked while the rest are worked through.
 */
export async function runAutopays(ctx: BusinessContext, now = new Date()): Promise<number> {
  const settings = await loadSettings(ctx);
  if (!settings.residentPortal || !paymentsOpen(ctx.environment, settings)) return 0;
  const day = dayInZone(now);
  const active = await withScope(ctx, P.moneyRead, (s) => s.db.select().from(sareAutopays).where(and(s.where(sareAutopays), eq(sareAutopays.status, 'active'))).orderBy(asc(sareAutopays.createdAt)));
  let started = 0;
  for (const { id } of active.filter((a) => runsOn(a, day))) {
    try {
      const paymentId = await withScope(ctx, P.billingWrite, (s) => runOne(s, id, day, settings));
      if (!paymentId) continue;
      started += 1;
      await submit(ctx, paymentId, { present: false });
    } catch (error) {
      await logServerError(error, { source: 'rent-autopay' });
    }
  }
  return started;
}

/** Writes down this month's payment, if there is something to pay. Returns its id. */
async function runOne(s: Scope, autopayId: string, day: string, settings: SareSettings): Promise<string | null> {
  const find = async () =>
    (
      await s.db
        .select({ autopay: sareAutopays, account: sarePortalAccounts, method: sarePaymentMethods })
        .from(sareAutopays)
        .innerJoin(sarePortalAccounts, eq(sarePortalAccounts.id, sareAutopays.accountId))
        .innerJoin(sarePaymentMethods, eq(sarePaymentMethods.id, sareAutopays.methodId))
        .where(and(s.where(sareAutopays), eq(sareAutopays.id, autopayId), eq(sareAutopays.status, 'active')))
    )[0];
  const before = await find();
  if (!before) return null;
  await lockLeaseMoney(s, before.autopay.leaseId);
  const row = await find(); // read again: it may have been turned off while we waited
  if (!row) return null;
  const { autopay, account, method } = row;
  if (account.disabledAt || method.archivedAt || (method.kind !== 'bank' && !settings.acceptCards)) return null;
  const key = autopayKey(autopay.id, monthOf(day));
  const done = await s.db.$count(sareRentPayments, and(s.where(sareRentPayments, 'include'), eq(sareRentPayments.idempotencyKey, key)));
  if (done > 0) return null;
  // The same test as signing in: the account must still belong to someone on this lease. After the
  // lease ends nothing is taken automatically: a move-out charge is theirs to look at first.
  const person = await residentForEmail(s, account.email);
  const lease = person ? (await openLeases(s, [autopay.personId])).find((l) => l.id === autopay.leaseId && l.seesMoney && l.status !== 'past' && runHere(l)) : undefined;
  if (!lease || !person!.leases.some((l) => l.id === lease.id)) return null;
  const balance = await loadBalance(s, lease, settings, day);
  if (balance.dueCents < MIN_PAYMENT_CENTS) return null;
  const amountCents = autopay.maxCents === null ? balance.dueCents : Math.min(balance.dueCents, autopay.maxCents);
  const payment = await begin(s, { lease, personId: autopay.personId, accountId: account.id, method, amountCents, feeCents: processingFee(method.kind, amountCents, feeRules(settings)), key, source: 'autopay' });
  if (amountCents < balance.dueCents) {
    await notify(s, { personIds: [autopay.personId], kind: 'rent', title: `${formatMoney(balance.dueCents - amountCents)} is still due after autopay`, body: `Autopay is paying ${formatMoney(amountCents)}, the limit you set. Please pay the rest yourself.`, path: 'payments', dedupeKey: `autopay-limit:${payment.id}` });
  }
  return payment.id;
}

/** Autopays on these leases, for the managers' lease page. */
export function autopaysOn(s: Scope, leaseIds: string[]) {
  return leaseIds.length ? s.db.select().from(sareAutopays).where(and(s.where(sareAutopays), inArray(sareAutopays.leaseId, leaseIds))) : Promise.resolve([]);
}
