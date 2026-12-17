/**
 * Money: what clients buy (engagements), the invoices we send, recurring revenue, what the estate
 * costs us, and the margin per client. Invoices are recorded here, not charged: Labs takes no
 * card payments in the console.
 */
import { and, asc, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { createRecord, updateRecord } from '@/core/records/records';
import { nextRecordNumber } from '@/core/records/numbering';
import type { BusinessContext } from '@/core/tenancy/context';
import { engagementEntity, invoiceEntity } from '../entities';
import { P } from '../permissions';
import { ENGAGEMENT_KINDS, ENGAGEMENT_STATUSES, INTERVALS, addDays, billingPeriod, engagementMrr, isOverdue, isRecurringKind, lineOf, monthlyCents, owedCents, periodLabel } from '../rules';
import { labsAssets, labsClients, labsEngagements, labsInvoices } from '../schema';
import { loadSettings } from '../settings';
import type { EngagementKind, InvoiceStatus, ServiceLine } from '../types';
import { check, choice, countField, dayField, findRow, moneyField, optionalChoice, requireUnchanged, requiredText, textField, todayFor } from './common';

export type EngagementRow = typeof labsEngagements.$inferSelect;
export type InvoiceRow = typeof labsInvoices.$inferSelect;

// ---- engagements ----------------------------------------------------------------------------------

const engagementFields = z.object({
  kind: choice(ENGAGEMENT_KINDS.map((k) => k.key), 'Choose what the client is buying.'),
  name: requiredText('The name', 120),
  status: choice(ENGAGEMENT_STATUSES.map((k) => k.key), 'Choose a status.'),
  startedOn: dayField,
  endsOn: dayField,
  renewsOn: dayField,
  oneTimeCents: moneyField('The one-time price'),
  recurringCents: moneyField('The recurring price'),
  interval: optionalChoice(INTERVALS.map((k) => k.key), 'Choose monthly or yearly.'),
  includedHours: countField('Included hours', 500),
  hourlyRateCents: moneyField('The hourly rate'),
});

/** What makes an engagement's prices consistent with its kind. */
function checkEngagement(input: z.infer<typeof engagementFields>) {
  const recurring = isRecurringKind(input.kind);
  if (recurring && input.recurringCents <= 0) throw new ValidationError('A recurring plan needs its price per month or year.');
  if (recurring && !input.interval) throw new ValidationError('Choose whether the price is per month or per year.');
  if (recurring && input.interval === 'year' && !input.renewsOn) throw new ValidationError('A yearly plan needs the day it renews: it is invoiced in that month.');
  if (input.kind === 'hourly' && !input.hourlyRateCents) throw new ValidationError('Hourly work needs its hourly rate.');
  if (input.startedOn && input.endsOn && input.endsOn < input.startedOn) throw new ValidationError('It cannot end before it starts.');
  return {
    ...input,
    recurringCents: recurring ? input.recurringCents : 0,
    interval: recurring ? input.interval : null,
    hourlyRateCents: input.hourlyRateCents || null,
  };
}

export async function addEngagement(ctx: BusinessContext, clientId: string, raw: unknown): Promise<EngagementRow> {
  const input = checkEngagement(check(engagementFields, raw));
  return withScope(ctx, P.moneyWrite, async (s) => {
    await findRow(s, labsClients, clientId, 'client');
    return createRecord(s, engagementEntity, { ...input, clientId });
  });
}

export async function updateEngagement(ctx: BusinessContext, id: string, raw: unknown): Promise<EngagementRow> {
  const { seenAt, ...rest } = check(engagementFields.extend({ seenAt: z.string().optional() }), raw);
  const input = checkEngagement(rest);
  return withScope(ctx, P.moneyWrite, async (s) => {
    const row = await findRow(s, labsEngagements, id, 'engagement');
    requireUnchanged(row, seenAt);
    return updateRecord(s, engagementEntity, id, { ...input, endsOn: input.endsOn ?? (input.status === 'ended' ? todayFor(ctx) : null) });
  });
}

// ---- invoices -------------------------------------------------------------------------------------

const invoiceFields = z.object({
  description: requiredText('What it is for', 200),
  amountCents: moneyField('The amount'),
  externalRef: textField('Where the invoice is', 120),
});

export async function addInvoice(ctx: BusinessContext, clientId: string, raw: unknown): Promise<InvoiceRow> {
  const input = check(invoiceFields, raw);
  if (input.amountCents <= 0) throw new ValidationError('The amount must be more than $0.');
  return withScope(ctx, P.moneyWrite, async (s) => {
    await findRow(s, labsClients, clientId, 'client');
    const [number] = await nextRecordNumber(s, invoiceEntity, labsInvoices.number, 'INV');
    return createRecord(s, invoiceEntity, { ...input, clientId, number, status: 'draft' });
  });
}

/** Active recurring plans with no invoice yet for this month: what "Draft this month's invoices" would make. */
export async function invoicesToDraft(s: Scope, today: string): Promise<{ engagement: EngagementRow; clientName: string; period: string }[]> {
  const rows = await s.db.select({ engagement: labsEngagements, clientName: labsClients.name }).from(labsEngagements).innerJoin(labsClients, eq(labsClients.id, labsEngagements.clientId)).where(and(s.where(labsEngagements), s.where(labsClients), eq(labsEngagements.status, 'active')));
  const due = rows.map((r) => ({ ...r, period: billingPeriod(r.engagement, today) })).filter((r): r is typeof r & { period: string } => r.period !== null);
  if (!due.length) return [];
  const existing = await s.db.select({ engagementId: labsInvoices.engagementId, period: labsInvoices.period }).from(labsInvoices).where(and(s.where(labsInvoices), inArray(labsInvoices.engagementId, due.map((d) => d.engagement.id))));
  return due.filter((d) => !existing.some((e) => e.engagementId === d.engagement.id && e.period === d.period)).sort((a, b) => a.clientName.localeCompare(b.clientName));
}

/** Drafts this month's invoice for every recurring plan that has none. Safe to press twice. */
export async function draftRecurringInvoices(ctx: BusinessContext): Promise<number> {
  return withScope(ctx, P.moneyWrite, async (s) => {
    const today = todayFor(ctx);
    const todo = await invoicesToDraft(s, today);
    if (!todo.length) return 0;
    const numbers = await nextRecordNumber(s, invoiceEntity, labsInvoices.number, 'INV', todo.length);
    for (const [i, t] of todo.entries()) {
      await createRecord(s, invoiceEntity, {
        number: numbers[i],
        clientId: t.engagement.clientId,
        engagementId: t.engagement.id,
        period: t.period,
        description: `${t.engagement.name} · ${periodLabel(t.period)}`,
        amountCents: t.engagement.recurringCents,
        status: 'draft',
      });
    }
    return todo.length;
  });
}

const markFields = z.object({ externalRef: textField('Where the invoice is', 120), seenStatus: z.string() });

/** Draft → sent: it goes out today, due in the settings' number of days. */
export async function markSent(ctx: BusinessContext, id: string, raw: unknown): Promise<void> {
  const input = check(markFields, raw);
  const { invoiceDueDays } = await loadSettings(ctx);
  await withScope(ctx, P.moneyWrite, async (s) => {
    const row = await findRow(s, labsInvoices, id, 'invoice');
    if (row.status !== input.seenStatus) throw new ValidationError('This invoice changed. Refresh the page.');
    if (row.status !== 'draft') throw new ValidationError('Only a draft can be sent.');
    const today = todayFor(ctx);
    await updateRecord(s, invoiceEntity, id, { status: 'sent', issuedOn: today, dueOn: addDays(today, invoiceDueDays), externalRef: input.externalRef ?? row.externalRef });
  });
}

/** Sent → paid, in full or the amount received (a part payment keeps it sent). */
export async function recordPayment(ctx: BusinessContext, id: string, raw: unknown): Promise<string> {
  const input = check(z.object({ amountCents: moneyField('The amount received'), paidOn: dayField }), raw);
  return withScope(ctx, P.moneyWrite, async (s) => {
    const row = await findRow(s, labsInvoices, id, 'invoice');
    if (row.status !== 'sent') throw new ValidationError('Only a sent invoice can be paid.');
    const amount = input.amountCents || row.amountCents - row.paidCents;
    if (amount <= 0) throw new ValidationError('The amount must be more than $0.');
    const paidCents = row.paidCents + amount;
    if (paidCents > row.amountCents) throw new ValidationError('That is more than is owed on this invoice.');
    const paidOn = input.paidOn ?? todayFor(ctx);
    if (paidOn > todayFor(ctx)) throw new ValidationError('A payment cannot be in the future.');
    const full = paidCents === row.amountCents;
    await updateRecord(s, invoiceEntity, id, full ? { paidCents, status: 'paid', paidOn } : { paidCents });
    return full ? 'Paid in full.' : 'Part payment recorded.';
  });
}

export async function voidInvoice(ctx: BusinessContext, id: string): Promise<void> {
  await withScope(ctx, P.moneyWrite, async (s) => {
    const row = await findRow(s, labsInvoices, id, 'invoice');
    if (row.status === 'paid' || row.status === 'void') throw new ValidationError(row.status === 'paid' ? 'A paid invoice cannot be voided.' : 'This invoice is already void.');
    if (row.paidCents > 0) throw new ValidationError('Part of this invoice has been paid; it cannot be voided.');
    await updateRecord(s, invoiceEntity, id, { status: 'void' });
  });
}

export type InvoiceFilter = { show?: string; page: number };
export async function listInvoices(s: Scope, f: InvoiceFilter, today: string) {
  const t = labsInvoices;
  const show = f.show ?? 'open';
  const where = and(
    s.where(t),
    s.where(labsClients),
    show === 'open' ? inArray(t.status, ['draft', 'sent']) : show === 'overdue' ? and(eq(t.status, 'sent'), sql`${t.dueOn} < ${today}`) : ['draft', 'sent', 'paid', 'void'].includes(show) ? eq(t.status, show as InvoiceStatus) : undefined,
  );
  const rows = await s.db.select({ invoice: t, clientName: labsClients.name }).from(t).innerJoin(labsClients, eq(labsClients.id, t.clientId)).where(where).orderBy(desc(t.number)).limit(50).offset((f.page - 1) * 50);
  const total = await s.db.select({ n: sql<number>`count(*)::int` }).from(t).innerJoin(labsClients, eq(labsClients.id, t.clientId)).where(where);
  return { rows, total: total[0]?.n ?? 0 };
}

export async function getInvoice(s: Scope, id: string) {
  const invoice = await findRow(s, labsInvoices, id, 'invoice');
  const client = await findRow(s, labsClients, invoice.clientId, 'client');
  const engagement = invoice.engagementId ? await findRow(s, labsEngagements, invoice.engagementId, 'engagement').catch(() => null) : null;
  return { invoice, client, engagement };
}

// ---- the numbers ----------------------------------------------------------------------------------

export type ClientMoney = { id: string; name: string; status: string; mrrCents: number; costCents: number; marginCents: number; owedCents: number; lines: ServiceLine[] };

/**
 * Recurring revenue, booked one-time work, what is owed, what the estate costs us each month, and
 * each client's margin (recurring revenue less the monthly cost of accounts we pay for).
 */
export async function moneySummary(s: Scope, today: string) {
  const engagements = await s.db.select().from(labsEngagements).where(s.where(labsEngagements));
  const clients = await s.db.select({ id: labsClients.id, name: labsClients.name, status: labsClients.status }).from(labsClients).where(s.where(labsClients)).orderBy(asc(labsClients.name));
  const assets = await s.db.select({ clientId: labsAssets.clientId, costCents: labsAssets.costCents, costInterval: labsAssets.costInterval }).from(labsAssets).where(and(s.where(labsAssets), eq(labsAssets.accountOwner, 'sai')));
  const invoices = await s.db.select().from(labsInvoices).where(and(s.where(labsInvoices), inArray(labsInvoices.status, ['sent', 'paid'])));
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const since30 = addDays(today, -30);

  const byLine: Record<ServiceLine, number> = { website: 0, consulting: 0, software: 0 };
  for (const e of engagements) byLine[lineOf(e.kind)] += engagementMrr(e);
  const mrrCents = Object.values(byLine).reduce((a, b) => a + b, 0);
  const costCents = assets.reduce((n, a) => n + monthlyCents(a.costCents, a.costInterval), 0);
  const bookedThisYear = engagements.filter((e) => e.status !== 'proposed' && (e.startedOn ?? '') >= yearStart).reduce((n, e) => n + e.oneTimeCents, 0);
  const proposedMrr = engagements.filter((e) => e.status === 'proposed' && isRecurringKind(e.kind)).reduce((n, e) => n + monthlyCents(e.recurringCents, e.interval), 0);
  const sent = invoices.filter((i) => i.status === 'sent');
  const owed = sent.reduce((n, i) => n + owedCents(i), 0);
  const overdue = sent.filter((i) => isOverdue(i, today));
  const collected30 = invoices.filter((i) => i.status === 'paid' && (i.paidOn ?? '') >= since30).reduce((n, i) => n + i.paidCents, 0);

  // Collected per month, the last 12 months (paid invoices on the day they were paid).
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - (11 - i));
    return d.toISOString().slice(0, 7);
  });
  const collectedByMonth = months.map((m) => ({ bucket: m, value: invoices.filter((i) => i.status === 'paid' && (i.paidOn ?? '').startsWith(m)).reduce((n, i) => n + i.paidCents, 0) }));

  const perClient: ClientMoney[] = clients
    .map((c) => {
      const own = engagements.filter((e) => e.clientId === c.id);
      const mrr = own.reduce((n, e) => n + engagementMrr(e), 0);
      const cost = assets.filter((a) => a.clientId === c.id).reduce((n, a) => n + monthlyCents(a.costCents, a.costInterval), 0);
      return { id: c.id, name: c.name, status: c.status, mrrCents: mrr, costCents: cost, marginCents: mrr - cost, owedCents: sent.filter((i) => i.clientId === c.id).reduce((n, i) => n + owedCents(i), 0), lines: [...new Set(own.filter((e) => e.status === 'active').map((e) => lineOf(e.kind)))] };
    })
    .filter((c) => c.mrrCents || c.costCents || c.owedCents)
    .sort((a, b) => a.marginCents - b.marginCents);

  const kinds = Object.fromEntries(ENGAGEMENT_KINDS.map((k) => [k.key, engagements.filter((e) => e.kind === k.key && e.status === 'active').length])) as Record<EngagementKind, number>;
  return { mrrCents, arrCents: mrrCents * 12, byLine, costCents, marginCents: mrrCents - costCents, bookedThisYear, proposedMrr, owedCents: owed, overdue: overdue.length, overdueCents: overdue.reduce((n, i) => n + owedCents(i), 0), collected30, collectedByMonth, perClient, kinds };
}

/** Renewals of plans in the window (yearly plans and licences), for Today. */
export async function engagementRenewals(s: Scope, today: string, days: number) {
  return s.db
    .select({ engagement: labsEngagements, clientName: labsClients.name })
    .from(labsEngagements)
    .innerJoin(labsClients, eq(labsClients.id, labsEngagements.clientId))
    .where(and(s.where(labsEngagements), s.where(labsClients), eq(labsEngagements.status, 'active'), gte(labsEngagements.renewsOn, today), sql`${labsEngagements.renewsOn} <= ${addDays(today, days)}`))
    .orderBy(asc(labsEngagements.renewsOn));
}

export async function overdueInvoices(s: Scope, today: string) {
  return s.db
    .select({ invoice: labsInvoices, clientName: labsClients.name })
    .from(labsInvoices)
    .innerJoin(labsClients, eq(labsClients.id, labsInvoices.clientId))
    .where(and(s.where(labsInvoices), s.where(labsClients), eq(labsInvoices.status, 'sent'), sql`${labsInvoices.dueOn} < ${today}`, isNull(labsInvoices.paidOn)))
    .orderBy(asc(labsInvoices.dueOn));
}
