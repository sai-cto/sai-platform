/**
 * Payments on the managers' ledger. A payment is a ledger line of kind "payment"; which charges it
 * paid is in sare_payment_allocations, and each charge's paidCents is kept in step, so every
 * balance in the app (rent roll, delinquency, the portal) sees it at once.
 *
 * Call everything here inside lockLeaseMoney(): one change to a lease's money at a time.
 */
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import type { Scope } from '@/core/db/scope';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import { rentLines } from '../billing-rules';
import { ledgerEntryEntity } from '../entities';
import { sareLeaseParties, sareLeases, sareLedgerEntries } from '../schema';
import type { PartyRow } from './access';
import { payerOf, unusedPayments, type Entry } from './balance';
import { paymentAllocationEntity } from './entities';
import { allocate, netCredits, type OpenCharge } from './money-rules';
import { sarePaymentAllocations } from './schema';

export function lockLeaseMoney(s: Scope, leaseId: string): Promise<void> {
  return takeLock(s, `lease-money:${leaseId}`);
}

type LeaseMoney = { rentCents: number; parties: PartyRow[] };

async function leaseMoney(s: Scope, leaseId: string): Promise<LeaseMoney> {
  const [[lease], parties] = await Promise.all([
    s.db.select({ rentCents: sareLeases.rentCents }).from(sareLeases).where(and(s.where(sareLeases, 'include'), eq(sareLeases.id, leaseId))),
    s.db.select().from(sareLeaseParties).where(and(s.where(sareLeaseParties), eq(sareLeaseParties.leaseId, leaseId))),
  ]);
  return { rentCents: lease?.rentCents ?? 0, parties };
}

async function openCharges(s: Scope, leaseId: string): Promise<Entry[]> {
  return s.db
    .select()
    .from(sareLedgerEntries)
    .where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.leaseId, leaseId), eq(sareLedgerEntries.kind, 'charge'), sql`${sareLedgerEntries.amountCents} <> coalesce(${sareLedgerEntries.paidCents}, 0)`))
    .orderBy(asc(sareLedgerEntries.day), asc(sareLedgerEntries.id));
}

const asCharge = (e: Entry): OpenCharge => ({ id: e.id, day: e.day, amountCents: e.amountCents, paidCents: e.paidCents ?? 0 });

/** The charges a payment by this person may pay: their own when roommates pay separately, else all. */
function chargesFor(money: LeaseMoney, personId: string | null, charges: Entry[]): Entry[] {
  const lines = rentLines(money, money.parties, money.rentCents);
  if (lines.length < 2 || !personId) return charges;
  const payer = payerOf(money, personId);
  const holder = money.parties.some((p) => p.personId === payer && p.isPrimary);
  return charges.filter((c) => c.personId === payer || (holder && c.personId === null));
}

/**
 * Uses money residents paid ahead on their oldest open charges. Runs when a charge is posted; with
 * nothing waiting it changes nothing.
 */
export async function applyCredit(s: Scope, leaseId: string): Promise<void> {
  const waiting = await unusedPayments(s, leaseId);
  if (!waiting.length) return;
  const money = await leaseMoney(s, leaseId);
  for (const { entry, leftCents } of waiting) await spend(s, money, leaseId, entry, leftCents);
}

/** Uses the office's open credits on open charges, so a payment of the net balance leaves neither open. */
async function spendCredits(s: Scope, leaseId: string): Promise<void> {
  const money = await leaseMoney(s, leaseId);
  const separate = rentLines(money, money.parties, money.rentCents).length > 1;
  const groups = new Map<string, Entry[]>();
  for (const c of await openCharges(s, leaseId)) {
    const key = separate ? (c.personId ?? 'lease') : 'lease';
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  for (const group of groups.values()) {
    for (const change of netCredits(group.map(asCharge))) await updateRecord(s, ledgerEntryEntity, change.id, { paidCents: change.paidCents });
  }
}

async function spend(s: Scope, money: LeaseMoney, leaseId: string, payment: Entry, cents: number): Promise<void> {
  const charges = chargesFor(money, payment.personId, await openCharges(s, leaseId));
  const paid = new Map(charges.map((c) => [c.id, c.paidCents ?? 0]));
  for (const part of allocate(charges.map(asCharge), cents).parts) {
    await createRecord(s, paymentAllocationEntity, { paymentEntryId: payment.id, chargeEntryId: part.chargeId, amountCents: part.amountCents });
    await updateRecord(s, ledgerEntryEntity, part.chargeId, { paidCents: paid.get(part.chargeId)! + part.amountCents });
  }
}

export type PaymentLine = { key: string; leaseId: string; unitId: string | null; personId: string | null; party: string | null; day: string; amountCents: number; paymentType: string; reference: string | null; description: string };

/** Writes a payment on the ledger and pays the oldest charges with it. */
export async function postPayment(s: Scope, line: PaymentLine): Promise<Entry> {
  const { key, ...values } = line;
  const entry = await createRecord(s, ledgerEntryEntity, { ...values, kind: 'payment', billingKey: key });
  await spendCredits(s, line.leaseId);
  await applyCredit(s, line.leaseId);
  return entry;
}

/**
 * Takes money back off a payment line (a refund, a returned bank payment): a negative payment line,
 * and the newest charges it paid are open again. Money that was still waiting as credit goes first.
 */
export async function takeBack(s: Scope, original: Entry, input: { key: string; day: string; amountCents: number; description: string }): Promise<Entry> {
  const waiting = (await unusedPayments(s, original.leaseId!)).find((p) => p.entry.id === original.id)?.leftCents ?? 0;
  let toReopen = Math.max(0, input.amountCents - waiting);
  const parts = await s.db
    .select({ part: sarePaymentAllocations, charge: sareLedgerEntries })
    .from(sarePaymentAllocations)
    .innerJoin(sareLedgerEntries, eq(sareLedgerEntries.id, sarePaymentAllocations.chargeEntryId))
    .where(and(s.where(sarePaymentAllocations), eq(sarePaymentAllocations.paymentEntryId, original.id)))
    .orderBy(desc(sareLedgerEntries.day), desc(sareLedgerEntries.id));
  for (const { part, charge } of parts) {
    if (toReopen <= 0) break;
    const cents = Math.min(toReopen, part.amountCents);
    if (cents === part.amountCents) await archiveRecord(s, paymentAllocationEntity, part.id);
    else await updateRecord(s, paymentAllocationEntity, part.id, { amountCents: part.amountCents - cents });
    await updateRecord(s, ledgerEntryEntity, charge.id, { paidCents: (charge.paidCents ?? 0) - cents });
    toReopen -= cents;
  }
  const line = await createRecord(s, ledgerEntryEntity, {
    leaseId: original.leaseId, unitId: original.unitId, personId: original.personId, party: original.party, paymentType: original.paymentType, reference: original.reference,
    day: input.day, kind: 'payment', amountCents: -input.amountCents, description: input.description, billingKey: input.key,
  });
  // Other money paid ahead goes to what has just opened again, or it would look unpaid.
  await applyCredit(s, original.leaseId!);
  return line;
}
