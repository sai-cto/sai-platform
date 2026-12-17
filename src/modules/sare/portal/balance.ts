/**
 * What a resident owes, from the same ledger the managers see.
 *
 * On a lease whose roommates' rent shares are set (and add up to the rent), each person sees and
 * pays their own charges. Otherwise the rent is one amount the whole lease owes together, and
 * everyone who pays sees that one balance. A co-signer sees what the person they signed for sees.
 *
 *   due now = open charges dated today or earlier − money paid ahead − payments on their way
 */
import { and, asc, eq, gt, inArray, isNull, like, or, sql } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { coveredDays, RENT_ACCOUNTS, isBillable, monthLabel, monthOf, monthRange, nextMonth, prorate, rentLines, spanIn } from '../billing-rules';
import { sareLedgerEntries, sareRecurringCharges } from '../schema';
import type { SareSettings } from '../settings';
import { today } from '../services/portfolio';
import type { PartyRow, ResidentLease } from './access';
import { sarePaymentAllocations, sareRentPayments, type RentPaymentStatus } from './schema';

export type Entry = typeof sareLedgerEntries.$inferSelect;
/** Sent or about to be sent, and not settled yet: counted against what is due so nobody pays twice. */
export const PENDING: RentPaymentStatus[] = ['created', 'processing'];

/** Do the roommates pay separately on this lease? */
export function paysSeparately(lease: { rentCents: number; parties: Pick<PartyRow, 'personId' | 'isPrimary' | 'role' | 'rentShareCents'>[] }): boolean {
  return rentLines(lease, lease.parties, lease.rentCents).length > 1;
}

/**
 * Whose charges count for this person: their own when roommates pay separately, or null for the
 * whole lease. A charge to nobody in particular belongs to the resident who holds the lease. A
 * co-signer whose roommate is not recorded sees no one's charges rather than everyone's.
 */
export function payerScope(lease: ResidentLease): { personId: string; holdsLease: boolean; paidBy: string[] } | null {
  if (!paysSeparately(lease)) return null;
  const me = lease.parties.find((p) => p.personId === lease.personId && p.role === lease.role);
  const payer = (lease.role === 'cosigner' && me?.cosignsForId) || lease.personId;
  // Whose payments count for them too: the people who signed for them.
  const paidBy = lease.parties.filter((p) => p.role === 'cosigner' && p.cosignsForId === payer).map((p) => p.personId);
  return { personId: payer, holdsLease: lease.parties.some((p) => p.personId === payer && p.isPrimary), paidBy };
}

type Payer = ReturnType<typeof payerScope>;

function belongsTo(payer: Payer) {
  if (!payer) return undefined;
  const own = eq(sareLedgerEntries.personId, payer.personId);
  const signers = payer.paidBy.length ? and(eq(sareLedgerEntries.kind, 'payment'), inArray(sareLedgerEntries.personId, payer.paidBy)) : undefined;
  return or(own, signers, payer.holdsLease ? isNull(sareLedgerEntries.personId) : undefined);
}

/** The ledger lines this person may see, oldest first. */
export function visibleEntries(s: Scope, lease: ResidentLease): Promise<Entry[]> {
  return s.db
    .select()
    .from(sareLedgerEntries)
    .where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.leaseId, lease.id), belongsTo(payerScope(lease))))
    .orderBy(asc(sareLedgerEntries.day), asc(sareLedgerEntries.kind), asc(sareLedgerEntries.createdAt));
}

/** Payment lines made here that have not paid a charge with all of their money: what waits as credit. */
export async function unusedPayments(s: Scope, leaseId: string): Promise<{ entry: Entry; leftCents: number }[]> {
  const entries = await s.db
    .select()
    .from(sareLedgerEntries)
    .where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.leaseId, leaseId), eq(sareLedgerEntries.kind, 'payment'), sql`${sareLedgerEntries.billingKey} ~ '^(payment|received|refund|returned|reversed):'`))
    .orderBy(asc(sareLedgerEntries.day), asc(sareLedgerEntries.createdAt));
  if (!entries.length) return [];
  const used = await s.db
    .select({ id: sarePaymentAllocations.paymentEntryId, cents: sql<number>`sum(${sarePaymentAllocations.amountCents})::bigint` })
    .from(sarePaymentAllocations)
    .where(and(s.where(sarePaymentAllocations), inArray(sarePaymentAllocations.paymentEntryId, entries.map((e) => e.id))))
    .groupBy(sarePaymentAllocations.paymentEntryId);
  const usedBy = new Map(used.map((u) => [u.id, Number(u.cents)]));
  // Money given back ("refund:<payment>…") comes off the payment it belongs to.
  const back = new Map<string, number>();
  for (const e of entries.filter((x) => x.amountCents < 0)) {
    const of = e.billingKey!.split(':')[1];
    back.set(of, (back.get(of) ?? 0) - e.amountCents);
  }
  return entries
    .filter((e) => e.amountCents > 0)
    .map((entry) => ({ entry, leftCents: entry.amountCents - (back.get(entry.billingKey!.split(':')[1]) ?? 0) - (usedBy.get(entry.id) ?? 0) }))
    .filter((p) => p.leftCents > 0);
}

export async function pendingPayments(s: Scope, lease: ResidentLease) {
  const payer = payerScope(lease);
  const rows = await s.db.select().from(sareRentPayments).where(and(s.where(sareRentPayments), eq(sareRentPayments.leaseId, lease.id), inArray(sareRentPayments.status, PENDING)));
  return payer ? rows.filter((r) => payerOf(lease, r.personId) === payer.personId) : rows;
}

/** The roommate a payment counts for: the payer, or the person a co-signer signed for. */
export function payerOf(lease: { parties: PartyRow[] }, personId: string): string {
  const party = lease.parties.find((p) => p.personId === personId);
  return (party?.role === 'cosigner' && party.cosignsForId) || personId;
}

export type Upcoming = { key: string; day: string; description: string; amountCents: number; estimated: boolean };
export type Balance = {
  owedCents: number;
  creditCents: number;
  pendingCents: number;
  /** What to pay now. */
  dueCents: number;
  /** The day the oldest unpaid charge was due, when something is due. */
  dueSince: string | null;
  overdue: boolean;
  upcoming: Upcoming[];
  /** The next time money is due: now, or the next charge to come. */
  next: { day: string; amountCents: number } | null;
  /** The first charges still to come, for when something is also due now. */
  after: { day: string; amountCents: number } | null;
  /** The most that can be paid: everything due plus the rest of the lease. */
  maxCents: number;
  separate: boolean;
};

/** The months this lease's rent is posted for, to anyone on it: shares set later start with the next one. */
async function rentMonths(s: Scope, leaseId: string): Promise<Set<string>> {
  const rows = await s.db
    .select({ day: sareLedgerEntries.day })
    .from(sareLedgerEntries)
    .where(and(s.where(sareLedgerEntries), eq(sareLedgerEntries.leaseId, leaseId), eq(sareLedgerEntries.kind, 'charge'), gt(sareLedgerEntries.amountCents, 0), inArray(sareLedgerEntries.account, RENT_ACCOUNTS), or(isNull(sareLedgerEntries.billingKey), like(sareLedgerEntries.billingKey, 'rent:%'))));
  return new Set(rows.map((r) => monthOf(r.day)));
}

type Recurring = typeof sareRecurringCharges.$inferSelect;

/** Rent and monthly extras still to be posted, month by month to the end of the lease. */
function estimates(lease: ResidentLease, recurring: Recurring[], posted: Entry[], billed: Set<string>, day: string, settings: SareSettings): Upcoming[] {
  if (!isBillable(lease, day)) return [];
  const payer = payerScope(lease);
  const out: Upcoming[] = [];
  const last = lease.endDate ? monthOf(lease.endDate) : addMonths(monthOf(day), 12);
  const first = lease.startDate && lease.startDate > day ? monthOf(lease.startDate) : monthOf(day);
  for (let month = first; month <= last && out.length < 60; month = nextMonth(month)) {
    const days = coveredDays(lease, month);
    const span = spanIn(lease, month);
    if (!days || !span) continue;
    const inMonth = posted.filter((e) => e.kind === 'charge' && e.amountCents > 0 && monthOf(e.day) === month);
    const whole = monthRange(month).days;
    const rent = settings.prorateRent && days < whole ? prorate(lease.rentCents, days, whole) : lease.rentCents;
    const share = rentLines(lease, lease.parties, rent).filter((l) => !payer || l.personId === payer.personId).reduce((a, l) => a + l.amountCents, 0);
    // This month's rent that is not posted yet still comes; earlier months are the managers' to fix.
    if (!billed.has(month) && share > 0) out.push({ key: `rent:${month}`, day: span.first < day ? day : span.first, description: `Rent for ${monthLabel(month)}`, amountCents: share, estimated: true });
    if (payer && !payer.holdsLease) continue;
    for (const r of recurring.filter((x) => x.fromMonth <= month && (!x.toMonth || x.toMonth >= month) && !inMonth.some((e) => e.account === x.account))) {
      out.push({ key: `recurring:${r.id}:${month}`, day: `${month}-01` < day ? day : `${month}-01`, description: r.description, amountCents: r.amountCents, estimated: true });
    }
  }
  return out;
}

function addMonths(month: string, n: number): string {
  let m = month;
  for (let i = 0; i < n; i++) m = nextMonth(m);
  return m;
}

export async function loadBalance(s: Scope, lease: ResidentLease, settings: SareSettings, day = today()): Promise<Balance> {
  const payer = payerScope(lease);
  const [entries, unused, pending, recurring, billed] = await Promise.all([
    visibleEntries(s, lease),
    unusedPayments(s, lease.id),
    pendingPayments(s, lease),
    s.db.select().from(sareRecurringCharges).where(and(s.where(sareRecurringCharges), eq(sareRecurringCharges.leaseId, lease.id))),
    rentMonths(s, lease.id),
  ]);
  const openCharges = entries.filter((e) => e.kind === 'charge' && e.amountCents !== (e.paidCents ?? 0));
  const left = (e: Entry) => e.amountCents - (e.paidCents ?? 0);
  const now = openCharges.filter((e) => e.day <= day);
  const owedCents = now.reduce((a, e) => a + left(e), 0);
  const creditCents = unused.filter((p) => !payer || payerOf(lease, p.entry.personId ?? '') === payer.personId).reduce((a, p) => a + p.leftCents, 0);
  const pendingCents = pending.reduce((a, p) => a + p.amountCents, 0);
  const net = owedCents - creditCents - pendingCents;
  const dueCents = Math.max(0, net);
  const dueSince = dueCents > 0 ? (now.find((e) => left(e) > 0)?.day ?? null) : null;

  const posted: Upcoming[] = openCharges.filter((e) => e.day > day).map((e) => ({ key: e.id, day: e.day, description: e.description ?? e.account ?? 'Charge', amountCents: left(e), estimated: false }));
  const upcoming = [...posted, ...estimates(lease, recurring, entries, billed, day, settings)].sort((a, b) => a.day.localeCompare(b.day) || b.amountCents - a.amountCents);
  const toCome = upcoming.reduce((a, u) => a + u.amountCents, 0);
  return {
    owedCents, creditCents, pendingCents, dueCents, dueSince,
    overdue: dueSince !== null && dueSince <= lateFrom(day, settings),
    upcoming,
    next: dueCents > 0 ? { day: dueSince ?? day, amountCents: dueCents } : nextDue(upcoming, Math.max(0, -net)),
    after: nextDue(upcoming, Math.max(0, -net)),
    maxCents: Math.max(0, net + toCome),
    separate: payer !== null,
  };
}

/** Charges dated this day or earlier are late: the grace days have passed (as lateCutoff does). */
function lateFrom(day: string, settings: SareSettings): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - settings.lateFeeGraceDays);
  return date.toISOString().slice(0, 10);
}

/** The next day with something to pay, after money already paid ahead is used up. */
function nextDue(upcoming: Upcoming[], creditCents: number): { day: string; amountCents: number } | null {
  let credit = creditCents;
  for (const day of [...new Set(upcoming.map((u) => u.day))]) {
    const total = upcoming.filter((u) => u.day === day).reduce((a, u) => a + u.amountCents, 0);
    if (total > credit) return { day, amountCents: total - credit };
    credit -= Math.max(0, total);
  }
  return null;
}

/** Money on its way, per lease and payer, so the late fee run leaves those people alone. */
export async function pendingByLease(s: Scope): Promise<{ leaseId: string; personId: string; cents: number }[]> {
  const rows = await s.db
    .select({ leaseId: sareRentPayments.leaseId, personId: sareRentPayments.personId, cents: sql<number>`sum(${sareRentPayments.amountCents})::bigint` })
    .from(sareRentPayments)
    .where(and(s.where(sareRentPayments), inArray(sareRentPayments.status, PENDING)))
    .groupBy(sareRentPayments.leaseId, sareRentPayments.personId);
  return rows.map((r) => ({ ...r, cents: Number(r.cents) }));
}
