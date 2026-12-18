/**
 * Billing by hand: a charge or credit on one lease, voiding a line posted here, recurring charges,
 * and splitting a utility bill across the occupied apartments. Lines posted here carry a
 * billingKey; imported AppFolio lines have none and cannot be voided.
 */
import { createHash, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { archiveRecord, createRecord } from '@/core/records/records';
import { authorize } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { coveredDays, isDay, isMonth, monthLabel, monthOf, monthRange, monthsBetween, splitTotal } from '../billing-rules';
import { ledgerEntryEntity, recurringChargeEntity } from '../entities';
import { P } from '../permissions';
import { applyCredit, lockLeaseMoney } from '../portal/ledger';
import { sareLeases, sareLedgerEntries, sareRecurringCharges, sareUnits } from '../schema';
import { ACCOUNTS, leasesCovering, partiesOf, postLines, rentHolder, requirePostableMonth, type BillLine, type Posted } from './billing';
import { requireId } from './leases';
import { requireRunHere } from './switchover';
import { leaseNames, today } from './portfolio';
import { billedHere } from '../switchover';

/** Accounts a manager may charge by hand (AppFolio's, from its charge history). */
export const CHARGE_ACCOUNTS = [
  ACCOUNTS.residentialRent,
  ACCOUNTS.commercialRent,
  ACCOUNTS.lateFee,
  ACCOUNTS.utility,
  'Cleaning',
  'Repairs and Damages',
  'Key Fee',
  'Sublet Fee',
  'Noise Disturbance Fee',
  'Parking',
  'Miscellaneous Income',
] as const;

export const UTILITY_SPLITS = [
  { key: 'apartment', label: 'Equally per apartment' },
  { key: 'resident', label: 'By number of residents' },
  { key: 'bedroom', label: 'By bedrooms (a studio counts as one)' },
] as const;

/** Dollars, as typed ("$1,250.00" or "1250"): at most $999,999.99. */
const money = z
  .string()
  .trim()
  .transform((v) => v.replace(/[$,]/g, ''))
  .pipe(z.string().regex(/^\d{1,6}(\.\d{1,2})?$/, 'Enter the amount in dollars, like 50.00'));
const cents = (value: string) => Math.round(Number(value) * 100);
/** How far from today a charge can be dated. */
const MAX_MONTHS_FROM_TODAY = 24;
const day = z
  .string()
  .refine(isDay, { message: 'Choose a date', abort: true })
  .refine((d) => Math.abs(monthsBetween(monthOf(today()), monthOf(d))) <= MAX_MONTHS_FROM_TODAY, 'Choose a date within two years of today');
const month = z.string().refine(isMonth, 'Choose a month, like 2027-01');
const checked = (v: unknown) => v === true || v === 'on' || v === 'true';

function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  return parsed.data;
}

function positive(amountCents: number): number {
  if (amountCents <= 0) throw new ValidationError('The amount must be more than zero.');
  return amountCents;
}

async function leaseRow(s: Scope, leaseId: string) {
  requireId(leaseId, 'lease');
  const [lease] = await s.db.select().from(sareLeases).where(and(s.where(sareLeases), eq(sareLeases.id, leaseId)));
  if (!lease) throw new NotFoundError('That lease was not found.');
  return lease;
}

const chargeInput = z.object({
  account: z.enum(CHARGE_ACCOUNTS, { message: 'Choose an account from the list' }),
  description: z.string().trim().min(2, 'Say what the charge is for').max(200),
  amount: money,
  day: day.optional().or(z.literal('')),
  credit: z.unknown().optional(),
});

/** A charge, or with `credit` a credit (a negative charge), on one lease, charged to its rent holder. */
export async function addLeaseCharge(ctx: BusinessContext, leaseId: string, raw: unknown) {
  const input = parse(chargeInput, raw);
  const amountCents = positive(cents(input.amount)) * (checked(input.credit) ? -1 : 1);
  return withScope(ctx, P.billingWrite, async (s) => {
    const lease = await leaseRow(s, leaseId);
    requireRunHere(lease, 'add the charge');
    const [parties, names] = await Promise.all([partiesOf(s, [lease.id]), leaseNames(s, [lease.id])]);
    await lockLeaseMoney(s, lease.id);
    const line = await createRecord(s, ledgerEntryEntity, {
      leaseId: lease.id, unitId: lease.unitId, personId: rentHolder(parties, lease.id), day: input.day || today(), kind: 'charge', account: input.account,
      description: input.description, amountCents, paidCents: 0, party: names.get(lease.id) ?? null, billingKey: `manual:${randomUUID()}`,
    });
    // Money the resident paid ahead covers a new charge at once.
    if (amountCents > 0) await applyCredit(s, lease.id);
    return line;
  });
}

/**
 * Voids (archives) a line posted here that nothing has been paid against. The rules are the
 * entity's archiveGuard, so the Data tab keeps them too; the row is locked so a payment cannot land
 * between the check and the void.
 */
export async function voidLedgerLine(ctx: BusinessContext, id: string) {
  requireId(id, 'ledger line');
  return withScope(ctx, P.billingWrite, async (s) => {
    const [line] = await s.db.select({ id: sareLedgerEntries.id }).from(sareLedgerEntries).where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.id, id))).for('update');
    if (!line) throw new NotFoundError('That ledger line was not found.');
    return archiveRecord(s, ledgerEntryEntity, id);
  });
}

/** Rent comes from the lease and late fees from the billing; a recurring charge on those accounts would confuse both. */
const NOT_RECURRING: string[] = [ACCOUNTS.residentialRent, ACCOUNTS.lateFee];

const recurringInput = z.object({
  account: z
    .string()
    .trim()
    .min(2, 'Name the account, like Parking')
    .max(100)
    .refine((a) => !NOT_RECURRING.some((x) => x.toLowerCase() === a.toLowerCase()), 'Rent and late fees are billed from the lease; choose another account.'),
  description: z.string().trim().min(2, 'Say what the charge is for').max(200),
  amount: money,
  fromMonth: month,
  toMonth: month.optional().or(z.literal('')),
  credit: z.unknown().optional(),
});

/** A charge (or credit) billed every month on the 1st with the rent, from one month until another (or the lease's end). */
export async function addRecurringCharge(ctx: BusinessContext, leaseId: string, raw: unknown) {
  const input = parse(recurringInput, raw);
  if (input.toMonth && input.toMonth < input.fromMonth) throw new ValidationError('The last month cannot be before the first.');
  const amountCents = positive(cents(input.amount)) * (checked(input.credit) ? -1 : 1);
  return withScope(ctx, P.billingWrite, async (s) => {
    const lease = await leaseRow(s, leaseId);
    return createRecord(s, recurringChargeEntity, { leaseId: lease.id, account: input.account, description: input.description, amountCents, fromMonth: input.fromMonth, toMonth: input.toMonth || null });
  });
}

/** A lease's recurring charges (stopped ones are archived and not shown). */
export function listRecurringCharges(s: Scope, leaseId: string) {
  authorize(s.ctx, P.moneyRead);
  requireId(leaseId, 'lease');
  return s.db.select().from(sareRecurringCharges).where(and(s.where(sareRecurringCharges), eq(sareRecurringCharges.leaseId, leaseId))).orderBy(sareRecurringCharges.fromMonth);
}

export async function endRecurringCharge(ctx: BusinessContext, id: string) {
  requireId(id, 'recurring charge');
  return withScope(ctx, P.billingWrite, (s) => archiveRecord(s, recurringChargeEntity, id));
}

export type UtilityLine = BillLine & { inAppFolio: boolean };

const utilityInput = z.object({
  month,
  description: z.string().trim().min(2, 'Say what the bill is, like December water').max(200),
  total: money,
  split: z.enum(UTILITY_SPLITS.map((x) => x.key) as [string, ...string[]], { message: 'Choose how to split the bill' }),
  day: day.optional().or(z.literal('')),
});

/**
 * A stable key for a bill: the same bill (description, total, split) is never posted twice, but a
 * corrected one (a typo fixed after voiding) is a different bill.
 */
const billKey = (description: string, totalCents: number, split: string) =>
  createHash('sha256').update(`${description.trim().toLowerCase()}|${totalCents}|${split}`).digest('hex').slice(0, 16);

/**
 * How a utility bill splits across the apartments occupied that month (one lease per apartment: the
 * one covering the most days), charged to each apartment's rent holder. Every apartment has its part;
 * those AppFolio bills are marked, and charged there.
 */
export async function utilityPreview(s: Scope, raw: unknown): Promise<UtilityLine[]> {
  authorize(s.ctx, P.moneyRead);
  const input = parse(utilityInput, raw);
  requirePostableMonth(input.month);
  const totalCents = positive(cents(input.total));
  const byUnit = new Map<string, Awaited<ReturnType<typeof leasesCovering>>[number]>();
  for (const lease of await leasesCovering(s, input.month)) {
    if (lease.kind !== 'residential') continue;
    const held = byUnit.get(lease.unitId);
    if (!held || coveredDays(lease, input.month) > coveredDays(held, input.month)) byUnit.set(lease.unitId, lease);
  }
  const leases = [...byUnit.values()].sort((a, b) => a.unitName.localeCompare(b.unitName));
  if (!leases.length) throw new ValidationError('No apartment is occupied that month.');
  const ids = leases.map((l) => l.id);
  const [parties, units, names] = await Promise.all([partiesOf(s, ids), s.db.select({ id: sareUnits.id, bedrooms: sareUnits.bedrooms }).from(sareUnits).where(s.where(sareUnits)), leaseNames(s, ids)]);
  const bedrooms = new Map(units.map((u) => [u.id, u.bedrooms]));
  const weight = (lease: (typeof leases)[number]) =>
    input.split === 'resident' ? Math.max(1, parties.filter((p) => p.leaseId === lease.id && p.role === 'resident').length)
      : input.split === 'bedroom' ? Math.max(1, bedrooms.get(lease.unitId) ?? 1)
        : 1;
  const parts = splitTotal(totalCents, leases.map(weight));
  const posted = input.day || (today() < monthRange(input.month).to ? today() : monthRange(input.month).to);
  return leases.map((lease, i) => ({
    kind: 'utility', key: `utility:${input.month}:${billKey(input.description, totalCents, input.split)}:${lease.id}`, leaseId: lease.id, unitId: lease.unitId, unitName: lease.unitName,
    personId: rentHolder(parties, lease.id), name: names.get(lease.id) ?? null,
    account: ACCOUNTS.utility, description: `${input.description} (${monthLabel(input.month)})`, amountCents: parts[i], day: posted,
    inAppFolio: !billedHere(lease, input.month),
  }));
}

export async function postUtilityBill(ctx: BusinessContext, raw: unknown): Promise<Posted> {
  const input = parse(utilityInput, raw);
  positive(cents(input.total));
  authorize(ctx, P.moneyRead);
  return withScope(ctx, P.billingWrite, async (s) => postLines(s, (await utilityPreview(s, input)).filter((l) => !l.inAppFolio)));
}
