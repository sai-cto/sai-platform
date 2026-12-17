/**
 * Invoices (ref §7.1): built from the signed estimate plus the actual hours, less the deposit
 * received (including its card fee). Draft → Sent → Partially Paid → Paid, or Void.
 * Paying in full closes the job and sends "How did your move go?" (ref §9.2).
 */
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { customers } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { takeLock } from '@/core/db/lock';
import { NotFoundError, ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { linkFor } from '@/core/links/links';
import { sendHhmcNotification } from './email/notify';
import { providerFor, takePayment } from '@/core/payments/payments';
import { authorize } from '@/core/rbac/permissions';
import { nextRecordNumber } from '@/core/records/numbering';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { invoiceEntity, invoiceLineEntity, jobDayEntity, repriceDraftInvoice } from '../entities';
import { CORE, P } from '../permissions';
import { addDays, dueDateFor, invoiceStatusAfterPayment, isDateText, localDate, localTime } from '../rules';
import {
  hhmcEstimates,
  hhmcInvoiceLines,
  hhmcInvoices,
  hhmcJobs,
  INVOICE_TERMS,
  type InvoiceStatus,
  type TimeDecision,
} from '../schema';
import { formatDay } from '@/ui/format';
import { loadSettings } from '../settings';
import { cancelQueued, enqueue } from './automations';
import {
  invoiceLink,
  loadCustomer,
  loadInvoice,
  loadJob,
  money,
  personName,
  PURPOSE,
  renderEmail,
} from './common';
import { jobDaysOf, timeEntriesOf } from './booking';
import { depositCredit, depositPending, moveStage } from './jobs';
import { isTruckDayLine, truckDaysCovered } from './day-charges';
import { describeManual, manualDetails, type ManualPaymentInput } from './manual-payment';
import { pageOf } from './paging';
import { balanceDueCents, baseTotalCents, cardChargeCents, minutesToQtyHundredths, parseMoney, parseQty, SECTION_KEYS } from './pricing';

export const INVOICES_PAGE_SIZE = 25;

export async function invoiceLines(s: Scope, invoiceId: string) {
  return s.db
    .select()
    .from(hhmcInvoiceLines)
    .where(and(s.where(hhmcInvoiceLines), eq(hhmcInvoiceLines.invoiceId, invoiceId)))
    .orderBy(asc(hhmcInvoiceLines.sortOrder), asc(hhmcInvoiceLines.createdAt));
}

type Money = Pick<typeof hhmcInvoices.$inferSelect, 'subtotalCents' | 'serviceTaxCents' | 'depositReceivedCents' | 'paidCents' | 'convenienceFeeOn' | 'convenienceFeeBp'>;

/** Balance due in base money (cash or check). */
export function balanceOf(invoice: Money) {
  return balanceDueCents(baseTotalCents(invoice), invoice.depositReceivedCents, invoice.paidCents);
}

/** What paying the whole balance by card costs: exactly the balance (no card fee, FEE-0). */
export function cardBalanceOf(invoice: Money) {
  return cardChargeCents(Math.max(balanceOf(invoice), 0), invoice);
}

/** Re-prices a draft invoice from its lines and options (entities.ts repriceDraftInvoice). */
async function recalculate(s: Scope, invoice: typeof hhmcInvoices.$inferSelect) {
  return (await repriceDraftInvoice(s, invoice.id)) ?? invoice;
}

/**
 * Creates the invoice for a booked job (ref §2.1 step 12): the signed estimate's lines, with
 * the hourly Transportation Labor replaced by the actual hours when they were entered (rounded
 * up to the billing step), less the deposit received. The job becomes Completed.
 */
export async function createInvoice(
  ctx: BusinessContext,
  jobId: string,
  raw: { terms?: string; missingTime?: TimeDecision; notBeforeMove?: boolean } = {},
  now: Date = new Date(),
) {
  const terms = (INVOICE_TERMS as readonly string[]).includes(raw.terms ?? '') ? (raw.terms as (typeof INVOICE_TERMS)[number]) : 'due_on_receipt';
  const missingTime = raw.missingTime === 'bill_estimate' || raw.missingTime === 'no_time' ? raw.missingTime : null;
  return withScope(ctx, P.invoicesWrite, async (s) => {
    authorize(ctx, P.jobsWrite);
    // The estimate lock too, so a deposit cannot land while the invoice is being made.
    await takeLock(s, `hhmc-estimates:${jobId}`);
    await takeLock(s, `hhmc-invoice:${jobId}`);
    const job = await loadJob(s, jobId);
    if (job.stage !== 'booked' && job.stage !== 'completed')
      throw new ValidationError('An invoice is created once the job is booked.');
    const open = await s.db
      .select({ id: hhmcInvoices.id })
      .from(hhmcInvoices)
      // Archived (Data tab) invoices still count: an archive must not let a job be billed twice.
      .where(and(s.where(hhmcInvoices, 'include'), eq(hhmcInvoices.jobId, jobId), ne(hhmcInvoices.status, 'void')))
      .limit(1);
    if (open.length > 0) throw new ValidationError('This job already has an invoice. Void it first to start again.');
    const [estimate] = await s.db
      .select()
      .from(hhmcEstimates)
      .where(and(s.where(hhmcEstimates, 'include'), eq(hhmcEstimates.jobId, jobId), eq(hhmcEstimates.status, 'signed')))
      .limit(1);
    if (!estimate) throw new ValidationError('The job has no signed estimate.');
    // Its result decides what this invoice credits: without it the customer would be billed the deposit again.
    if (await depositPending(s, jobId))
      throw new ValidationError('The card payment for the deposit is still being checked. Press "Check with Authorize.net" on it under Payments, then create the invoice.');
    const settings = await loadSettings(ctx);
    let days = await jobDaysOf(s, jobId);
    // QA, Dec 3 2026: an invoice made weeks before the move marked it Completed early. From the
    // work request (notBeforeMove), the invoice waits until the last move day has started.
    const today = localDate(now, ctx.business.timeZone);
    const future = days.filter((d) => d.dayDate > today).map((d) => d.dayDate).sort();
    if (raw.notBeforeMove && future.length > 0)
      throw new ValidationError(`The move is not done yet: ${future.map((d) => formatDay(d)).join(', ')} ${future.length === 1 ? 'is' : 'are'} still to come. Create the invoice after the move.`);
    const lines = invoiceLinesFromTime(estimate.snapshot.lines, days, settings.roundingMinutes, job.moveDate, missingTime);
    if (lines.missing.length > 0)
      throw new ValidationError(
        `No hours are entered for ${lines.missing.map((d) => formatDay(d.dayDate)).join(', ')}. Enter the hours worked, or decide for that day: bill it as estimated, or no time to bill.`,
      );
    // The decision the manager made in the Create invoice dialog is kept on each day it covered.
    if (missingTime)
      for (const d of lines.decided) await updateRecord(s, jobDayEntity, d.id, { timeDecision: missingTime });
    days = await jobDaysOf(s, jobId);
    const invoiceDate = localDate(now, ctx.business.timeZone);
    const [invoiceNumber] = await nextRecordNumber(s, invoiceEntity, hhmcInvoices.invoiceNumber, 'I');
    const invoice = await createRecord(s, invoiceEntity, {
      invoiceNumber,
      jobId,
      estimateId: estimate.id,
      customerId: job.customerId,
      status: 'draft',
      terms,
      invoiceDate,
      dueDate: dueDateFor(invoiceDate, terms),
      poNumber: job.poNumber,
      serviceTaxOn: estimate.snapshot.serviceTaxOn,
      // No card fee (FEE-0), even when an older signed estimate had one.
      convenienceFeeOn: false,
      serviceTaxBp: estimate.snapshot.serviceTaxBp,
      convenienceFeeBp: 0,
      depositReceivedCents: await depositCredit(s, jobId, estimate),
    });
    for (const [i, l] of lines.lines.entries()) {
      await createRecord(s, invoiceLineEntity, {
        invoiceId: invoice.id,
        section: l.section,
        name: l.name,
        unit: l.unit,
        qtyHundredths: l.qtyHundredths,
        rateCents: l.rateCents,
        discountType: l.discountType,
        discountValue: l.discountValue,
        serviceDate: l.serviceDate,
        sortOrder: i,
      });
    }
    const priced = await recalculate(s, invoice);
    if (job.stage === 'booked') await moveStage(s, jobId, 'completed', {}, now);
    return priced;
  });
}

type EstimateLine = (typeof hhmcEstimates.$inferSelect)['snapshot']['lines'][number];
type DayRow = Awaited<ReturnType<typeof jobDaysOf>>[number];
export type InvoiceDraftLine = EstimateLine & { serviceDate: string | null };

/**
 * The invoice lines from the signed estimate and the hours worked (pure, so it can be tested
 * on its own). The estimate's hourly Transportation Labor is replaced by one line per day and
 * rate actually worked, each dated with its day; every other line is copied. A day with no hours
 * is "missing" unless a decision covers it: bill it as estimated, or nothing for that day.
 * Hourly rates per day: the n-th hourly line belongs to the n-th day when the estimate has one per
 * day; otherwise the first hourly line's rate applies to every day.
 */
export function invoiceLinesFromTime(
  estimateLines: EstimateLine[],
  days: DayRow[],
  roundingMinutes: number,
  moveDate: string | null,
  missingTime: TimeDecision | null = null,
): { lines: InvoiceDraftLine[]; missing: DayRow[]; decided: DayRow[] } {
  const firstDate = days[0]?.dayDate ?? moveDate;
  const copy = (l: EstimateLine, serviceDate: string | null = firstDate): InvoiceDraftLine => ({ ...l, serviceDate });
  const hourly = estimateLines.filter((l) => l.section === 'transportation_labor' && l.unit === 'hour');
  // A flat-price job: hours do not change the bill.
  if (hourly.length === 0 || days.length === 0) return { lines: estimateLines.map((l) => copy(l)), missing: [], decided: [] };
  const missing = days.filter((d) => timeEntriesOf(d).length === 0 && !d.timeDecision);
  if (missing.length > 0 && !missingTime) return { lines: [], missing, decided: [] };
  const decisionOf = (d: DayRow): TimeDecision | null => d.timeDecision ?? (timeEntriesOf(d).length === 0 ? missingTime : null);
  // Every day billed as estimated: the signed estimate as it is.
  if (days.every((d) => timeEntriesOf(d).length === 0 && decisionOf(d) === 'bill_estimate'))
    return { lines: [...estimateLines.map((l) => copy(l)), ...addedDayTrucks(estimateLines, days)], missing: [], decided: missing };
  const perDay = hourly.length === days.length;
  // Estimates priced per day (DAY-1) carry the day on each added day's labor line; the untagged
  // hourly lines are the first day's.
  const byDay = hourly.some((l) => l.jobDayId);
  const firstDayHourly = hourly.filter((l) => !l.jobDayId);
  const templateOf = (d: DayRow, i: number) => (byDay ? (hourly.find((l) => l.jobDayId === d.id) ?? firstDayHourly[0] ?? hourly[0]) : perDay ? hourly[i] : hourly[0]);
  const estimatedQty = (d: DayRow, i: number, template: EstimateLine) => {
    if (byDay) {
      if (template.jobDayId === d.id) return template.qtyHundredths;
      if (i === 0) return firstDayHourly.reduce((t, l) => t + l.qtyHundredths, 0);
      return minutesToQtyHundredths(d.durationMinutes, roundingMinutes);
    }
    return perDay ? template.qtyHundredths : minutesToQtyHundredths(d.durationMinutes, roundingMinutes);
  };
  const labor: InvoiceDraftLine[] = [];
  days.forEach((d, i) => {
    const template = templateOf(d, i);
    const entries = timeEntriesOf(d);
    if (entries.length > 0) {
      for (const e of entries)
        labor.push({
          ...template,
          qtyHundredths: minutesToQtyHundredths(e.minutes, roundingMinutes),
          rateCents: e.rateCents ?? template.rateCents,
          description: `Actual time, ${formatDay(d.dayDate)}`,
          totalCents: 0,
          serviceDate: d.dayDate,
        });
    } else if (decisionOf(d) === 'bill_estimate') {
      // The estimated hours for this day: its own estimate line, or the day's planned length.
      labor.push({ ...template, qtyHundredths: estimatedQty(d, i, template), description: `As estimated, ${formatDay(d.dayDate)}`, totalCents: 0, serviceDate: d.dayDate });
    }
  });
  const others = estimateLines.filter((l) => !hourly.includes(l)).map((l) => copy(l, l.jobDayId ? (days.find((d) => d.id === l.jobDayId)?.dayDate ?? firstDate) : firstDate));
  return { lines: [...labor, ...others, ...addedDayTrucks(estimateLines, days)], missing: [], decided: missing };
}

/**
 * A day added after the estimate was signed (DAY-1): the signed estimate has no truck charge for
 * it, so its truck day is added at the estimate's own truck-day rate, unless the estimate's truck
 * lines already pay for that many days. Labor for that day comes from its actual time.
 */
export function addedDayTrucks(estimateLines: EstimateLine[], days: DayRow[]): InvoiceDraftLine[] {
  const ordinary = estimateLines.filter((l) => !l.jobDayId);
  const truck = ordinary.find((l) => isTruckDayLine(l.name));
  if (!truck) return [];
  const covered = truckDaysCovered(ordinary);
  const out: InvoiceDraftLine[] = [];
  days.forEach((d, i) => {
    const n = i + 1;
    if (n <= covered || d.trucks <= 0) return;
    if (estimateLines.some((l) => l.jobDayId === d.id && isTruckDayLine(l.name))) return;
    out.push({
      ...truck,
      name: `${truck.name.replace(/\s+–\s+Day \d+$/, '')} – Day ${n}`,
      qtyHundredths: 100 * d.trucks,
      discountType: null,
      discountValue: null,
      totalCents: 0,
      description: `Truck${d.trucks > 1 ? `s (${d.trucks})` : ''} for move day ${n}, ${formatDay(d.dayDate)} (added after the estimate)`,
      jobDayId: d.id,
      serviceDate: d.dayDate,
    });
  });
  return out;
}

async function draftInvoice(s: Scope, invoiceId: string) {
  const invoice = await loadInvoice(s, invoiceId);
  if (invoice.status !== 'draft') throw new ValidationError('Only a draft invoice can be changed.');
  return invoice;
}

const lineInput = z.object({
  section: z.enum(SECTION_KEYS as [string, ...string[]], { message: 'Choose a section' }),
  name: z.string().trim().min(1, 'Enter the item').max(200),
  unit: z.string().trim().max(20).default('each'),
  qty: z.string().trim(),
  rate: z.string().trim(),
});

/** A typed invoice line, checked: the values to save. */
function invoiceLineValues(raw: unknown) {
  const parsed = lineInput.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const qty = parseQty(parsed.data.qty);
  const rate = parseMoney(parsed.data.rate);
  if (qty === null) throw new ValidationError('Enter the quantity as a number.');
  if (rate === null) throw new ValidationError('Enter the rate in dollars.');
  if (qty > 10_000_000 || rate > 10_000_000) throw new ValidationError('That amount is too large.');
  return {
    section: parsed.data.section as (typeof SECTION_KEYS)[number],
    name: parsed.data.name,
    unit: parsed.data.unit || 'each',
    qtyHundredths: qty,
    rateCents: rate,
  };
}

export async function addInvoiceLine(ctx: BusinessContext, invoiceId: string, raw: unknown) {
  const values = invoiceLineValues(raw);
  return withScope(ctx, P.invoicesWrite, async (s) => {
    const invoice = await draftInvoice(s, invoiceId);
    const existing = await invoiceLines(s, invoiceId);
    await createRecord(s, invoiceLineEntity, { invoiceId, ...values, sortOrder: existing.length });
    return recalculate(s, invoice);
  });
}

/**
 * Changes one line of a draft invoice in place (managers' feedback round 2: "edit line items on
 * invoices instead of removing and re-adding them"). The line keeps its place and any discount;
 * the change is in the activity log like every record change, and the invoice is priced again.
 */
export async function updateInvoiceLine(ctx: BusinessContext, invoiceId: string, lineId: string, raw: unknown) {
  const values = invoiceLineValues(raw);
  return withScope(ctx, P.invoicesWrite, async (s) => {
    const invoice = await draftInvoice(s, invoiceId);
    if (!isUuid(lineId) || !(await invoiceLines(s, invoiceId)).some((l) => l.id === lineId)) throw new NotFoundError();
    await updateRecord(s, invoiceLineEntity, lineId, values);
    return recalculate(s, invoice);
  });
}

export async function removeInvoiceLine(ctx: BusinessContext, invoiceId: string, lineId: string) {
  return withScope(ctx, P.invoicesWrite, async (s) => {
    const invoice = await draftInvoice(s, invoiceId);
    if (!(await invoiceLines(s, invoiceId)).some((l) => l.id === lineId)) throw new NotFoundError();
    await archiveRecord(s, invoiceLineEntity, lineId);
    return recalculate(s, invoice);
  });
}

export async function updateInvoiceOptions(
  ctx: BusinessContext,
  invoiceId: string,
  input: { terms: string; serviceTaxOn: boolean; invoiceDate?: string; remarks?: string },
) {
  if (!(INVOICE_TERMS as readonly string[]).includes(input.terms)) throw new ValidationError('Choose the terms.');
  if (input.invoiceDate && !isDateText(input.invoiceDate)) throw new ValidationError('Enter the invoice date as a date.');
  return withScope(ctx, P.invoicesWrite, async (s) => {
    const invoice = await draftInvoice(s, invoiceId);
    const terms = input.terms as (typeof INVOICE_TERMS)[number];
    const invoiceDate = input.invoiceDate || invoice.invoiceDate;
    const updated = await updateRecord(s, invoiceEntity, invoiceId, {
      terms,
      invoiceDate,
      dueDate: dueDateFor(invoiceDate, terms),
      serviceTaxOn: input.serviceTaxOn,
      // No card fee (FEE-0): saving a draft's options turns an old fee off.
      convenienceFeeOn: false,
      remarks: input.remarks?.trim().slice(0, 2000) || null,
    });
    return recalculate(s, updated);
  });
}

/**
 * "Mark as sent": issues the invoice (a draft is priced again and becomes Sent, or Paid when
 * nothing is left to pay) and queues the past-due reminder (ref §9.2). The customer is emailed
 * only when automatic customer emails are switched on (Settings; off by default): otherwise a
 * manager emails it from the preview ("Email invoice to customer", services/email/compose.ts).
 */
export async function sendInvoice(ctx: BusinessContext, invoiceId: string, now: Date = new Date()) {
  return withScope(ctx, P.invoicesWrite, async (s) => {
    const automatic = (await loadSettings(ctx)).automaticCustomerEmails;
    // Everything this needs, before the email goes out (ARCHITECTURE rule 7).
    if (automatic) authorize(ctx, CORE.notificationsWrite);
    authorize(ctx, P.jobsWrite);
    await takeLock(s, `hhmc-invoice-pay:${invoiceId}`);
    const loaded = await loadInvoice(s, invoiceId);
    if (loaded.status !== 'draft' && loaded.status !== 'sent' && loaded.status !== 'partially_paid')
      throw new ValidationError('This invoice cannot be sent.');
    const customer = await loadCustomer(s, loaded.customerId);
    if (automatic && !customer.email) throw new ValidationError('The customer has no email address.');
    if (!automatic && loaded.status !== 'draft') throw new ValidationError('This invoice is already sent. Use "Email invoice to customer" to email it.');
    const updated = await issueInvoiceWithoutEmail(s, invoiceId, now);
    if (automatic && customer.email) {
      const balance = balanceOf(updated);
      const email = await renderEmail(s, 'invoice_email', {
        businessName: ctx.business.name,
        firstName: customer.firstName,
        customerName: personName(customer),
        invoiceNumber: updated.invoiceNumber,
        invoiceTotal: money(baseTotalCents(updated)),
        balanceDue: money(Math.max(balance, 0)),
        balanceDueByCard: money(cardBalanceOf(updated)),
        dueDate: updated.dueDate,
        link: balance > 0 ? await invoiceLink(s, updated, now) : '',
      });
      await sendHhmcNotification(s, { recipient: customer.email, subject: email.subject, body: email.body, subjectType: invoiceEntity.key, subjectId: invoiceId });
    }
    return updated;
  });
}

/**
 * Issues a draft invoice (priced again from its lines): Sent, or Paid when nothing is left to
 * pay. Queues the past-due reminder. An invoice already sent is returned as it is.
 */
export async function issueInvoiceWithoutEmail(s: Scope, invoiceId: string, now: Date) {
  const loaded = await loadInvoice(s, invoiceId);
  if (loaded.status !== 'draft') return loaded;
  const invoice = (await repriceDraftInvoice(s, invoiceId)) ?? loaded;
  const job = await loadJob(s, invoice.jobId);
  const customer = await loadCustomer(s, invoice.customerId);
  const balance = balanceOf(invoice);
  const status: InvoiceStatus = balance <= 0 ? 'paid' : 'sent';
  const updated = await updateRecord(s, invoiceEntity, invoiceId, {
    status,
    sentAt: invoice.sentAt ?? now,
    paidAt: status === 'paid' ? now : undefined,
  });
  if (status === 'sent') {
    // Never before the day after the due date (a Net 30 invoice is not past due on day 8).
    const notBefore = localTime(addDays(invoice.dueDate, 1), '09:00', s.ctx.business.timeZone);
    await enqueue(s, 'invoice_sent', { jobId: job.id, invoiceId, recipient: customer.email, optIn: job.automationOptIn, notBefore }, now);
  }
  if (status === 'paid') await afterPaidInFull(s, updated, now);
  return updated;
}

async function afterPaidInFull(s: Scope, invoice: typeof hhmcInvoices.$inferSelect, now: Date) {
  await cancelQueued(s, { triggers: ['invoice_sent'], invoiceId: invoice.id }, 'The invoice was paid.');
  const job = await loadJob(s, invoice.jobId);
  const customer = await loadCustomer(s, invoice.customerId);
  await enqueue(s, 'invoice_paid', { jobId: job.id, invoiceId: invoice.id, recipient: customer.email, optIn: job.automationOptIn }, now);
  if (job.stage === 'completed') await moveStage(s, job.id, 'closed', {}, now);
}

/** Throws unless the invoice is open for payment (sent or partially paid). */
export function assertInvoiceOpen(invoice: Pick<typeof hhmcInvoices.$inferSelect, 'status'>) {
  if (invoice.status !== 'sent' && invoice.status !== 'partially_paid')
    throw new ValidationError(invoice.status === 'paid' ? 'This invoice is already paid.' : 'This invoice is not open for payment.');
}

/**
 * A payment has succeeded: credits `creditCents` (what was paid, less any card fee) to the
 * invoice, queues the receipt and, when that pays it in full, closes the job.
 */
export async function creditInvoice(
  s: Scope,
  invoice: typeof hhmcInvoices.$inferSelect,
  payment: { id: string },
  creditCents: number,
  now: Date,
  paidAt: Date = now,
) {
  const job = await loadJob(s, invoice.jobId);
  const paidCents = invoice.paidCents + creditCents;
  const status = invoiceStatusAfterPayment(balanceDueCents(baseTotalCents(invoice), invoice.depositReceivedCents, paidCents), true);
  const updated = await updateRecord(s, invoiceEntity, invoice.id, { paidCents, status, paidAt: status === 'paid' ? paidAt : null });
  const customer = await loadCustomer(s, invoice.customerId);
  await enqueue(s, 'payment_received', { jobId: job.id, invoiceId: invoice.id, paymentId: payment.id, recipient: customer.email, optIn: job.automationOptIn }, now);
  if (status === 'paid') await afterPaidInFull(s, updated, now);
  return updated;
}

async function applyPayment(
  s: Scope,
  invoice: typeof hhmcInvoices.$inferSelect,
  input: { amountCents: number; method: 'card' | 'cash' | 'check' | 'other'; cardToken?: string; attemptKey: string; manual?: { paidAt: Date; reference: string | null } },
  now: Date,
) {
  assertInvoiceOpen(invoice);
  const balance = balanceOf(invoice);
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new ValidationError('Enter an amount more than zero.');
  if (input.amountCents > balance) throw new ValidationError(`The balance due is ${money(balance)}; the payment cannot be more.`);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(input.attemptKey)) throw new ValidationError('Reload the page and try again.');
  const job = await loadJob(s, invoice.jobId);
  // input.amountCents is what is credited; a card pays the card fee on top (H4).
  const chargeCents = input.method === 'card' ? cardChargeCents(input.amountCents, invoice) : input.amountCents;
  const base = `Payment on ${invoice.invoiceNumber} (${job.jobNumber})`;
  const payment = await takePayment(s, {
    amountCents: chargeCents,
    feeCents: chargeCents - input.amountCents,
    description: input.manual ? describeManual(base, input.method, input.manual.reference) : base,
    idempotencyKey: `hhmc-invoice:${invoice.id}:${input.attemptKey}`,
    customerId: invoice.customerId,
    method: input.method,
    paymentMethodToken: input.cardToken,
    subjectType: invoiceEntity.key,
    subjectId: invoice.id,
    ...(input.manual ? { recordOnly: true, paidAt: input.manual.paidAt } : {}),
  });
  if (payment.status !== 'succeeded')
    return { ok: false as const, message: payment.failureReason ?? 'The payment did not go through.' };
  const updated = await creditInvoice(s, invoice, payment, input.amountCents, now, input.manual?.paidAt ?? now);
  return { ok: true as const, payment, invoice: updated };
}

/** Receive Payment (ref §7.2), by staff: card, cash or check. */
/**
 * Receive Payment (ref §7.2), by staff: money already taken (cash, check, card via Shopify,
 * other). Recorded only; never sent to a card processor.
 */
export async function recordInvoicePayment(
  ctx: BusinessContext,
  invoiceId: string,
  input: ManualPaymentInput & { amount: string },
  now: Date = new Date(),
) {
  const amountCents = parseMoney(input.amount);
  if (amountCents === null) throw new ValidationError('Enter the amount in dollars.');
  const manual = manualDetails(input, ctx.business.timeZone, now);
  return withScope(ctx, P.invoicesWrite, async (s) => {
    authorize(ctx, CORE.paymentsWrite);
    authorize(ctx, P.jobsWrite);
    await takeLock(s, `hhmc-invoice-pay:${invoiceId}`);
    const invoice = await loadInvoice(s, invoiceId);
    return applyPayment(s, invoice, { amountCents, method: input.method, attemptKey: input.attemptKey, manual }, now);
  });
}

/**
 * The customer pays the balance from the emailed link with a TEST card (no card processor
 * connected). With Authorize.net connected they pay through its hosted card form (card-payments.ts).
 */
export async function payInvoiceByLink(ctx: BusinessContext, input: { cardToken?: string; attemptKey: string }, now: Date = new Date()) {
  const invoiceId = ctx.link?.subjectId ?? '';
  if (!linkFor(ctx, PURPOSE.invoice, invoiceId)) throw new NotFoundError();
  if (providerFor(ctx.environment).name !== 'mock') throw new ValidationError('Reload the page to pay with your card.');
  return withScope(ctx, P.customerInvoice, async (s) => {
    await takeLock(s, `hhmc-invoice-pay:${invoiceId}`);
    const invoice = await loadInvoice(s, invoiceId);
    return applyPayment(s, invoice, { amountCents: balanceOf(invoice), method: 'card', cardToken: input.cardToken, attemptKey: input.attemptKey }, now);
  });
}

/** The customer's payment link, for "Copy payment link" on the invoice page. */
export async function invoiceLinkFor(ctx: BusinessContext, invoiceId: string, now: Date = new Date()) {
  return withScope(ctx, P.invoicesWrite, async (s) => {
    const invoice = await loadInvoice(s, invoiceId);
    if (invoice.status !== 'sent' && invoice.status !== 'partially_paid')
      throw new ValidationError('Only a sent invoice with a balance has a payment link.');
    return await invoiceLink(s, invoice, now);
  });
}

/** What the customer sees on their invoice link. */
export async function openInvoiceByLink(ctx: BusinessContext) {
  const invoiceId = ctx.link?.subjectId ?? '';
  if (!linkFor(ctx, PURPOSE.invoice, invoiceId)) throw new NotFoundError();
  return withScope(ctx, P.customerInvoice, async (s) => {
    const invoice = await loadInvoice(s, invoiceId);
    if (invoice.status === 'draft') throw new NotFoundError();
    return { invoice, lines: await invoiceLines(s, invoiceId) };
  });
}

export async function voidInvoice(ctx: BusinessContext, invoiceId: string, now: Date = new Date()) {
  return withScope(ctx, P.invoicesWrite, async (s) => {
    await takeLock(s, `hhmc-invoice-pay:${invoiceId}`);
    const invoice = await loadInvoice(s, invoiceId);
    if (invoice.status === 'void') throw new ValidationError('This invoice is already void.');
    if (invoice.paidCents > 0 || invoice.status === 'paid')
      throw new ValidationError('An invoice with payments cannot be voided. Refund the payments first.');
    await updateRecord(s, invoiceEntity, invoiceId, { status: 'void', voidedAt: now });
    await cancelQueued(s, { triggers: ['invoice_sent'], invoiceId }, 'The invoice was voided.');
  });
}

// ---------------------------------------------------------------- list

/** `all`: every matching row, no page (CSV export). */
export type InvoiceFilters = { status?: InvoiceStatus | 'open' | 'past_due' | 'all'; page?: number; all?: boolean };

export async function listInvoices(ctx: BusinessContext, filters: InvoiceFilters = {}, now: Date = new Date()) {
  return withScope(ctx, P.invoicesRead, async (s) => {
    const status = filters.status ?? 'open';
    const today = localDate(now, ctx.business.timeZone);
    const open = inArray(hhmcInvoices.status, ['sent', 'partially_paid']);
    const where = and(
      s.where(hhmcInvoices),
      status === 'all'
        ? undefined
        : status === 'open'
          ? inArray(hhmcInvoices.status, ['draft', 'sent', 'partially_paid'])
          : status === 'past_due'
            ? and(open, sql`${hhmcInvoices.dueDate} < ${today}`)
            : eq(hhmcInvoices.status, status),
    );
    const page = Math.max(1, filters.page ?? 1);
    const rows = await pageOf(
      s.db
        .select({ invoice: hhmcInvoices, job: hhmcJobs, customer: customers })
        .from(hhmcInvoices)
        .innerJoin(hhmcJobs, eq(hhmcJobs.id, hhmcInvoices.jobId))
        .innerJoin(customers, eq(customers.id, hhmcInvoices.customerId))
        .where(where)
        .orderBy(desc(hhmcInvoices.invoiceDate), desc(hhmcInvoices.createdAt), desc(hhmcInvoices.id))
        .$dynamic(),
      page,
      filters.all ? null : INVOICES_PAGE_SIZE,
    );
    return { rows, total: await s.db.$count(hhmcInvoices, where), page, today };
  });
}

export async function invoicesOfJob(s: Scope, jobId: string) {
  if (!isUuid(jobId)) return [];
  return s.db
    .select()
    .from(hhmcInvoices)
    .where(and(s.where(hhmcInvoices), eq(hhmcInvoices.jobId, jobId)))
    .orderBy(desc(hhmcInvoices.createdAt));
}

/** The invoice's number, for its short link (an old long link being redirected). Link only. */
export async function invoiceNumberByLink(ctx: BusinessContext, invoiceId: string): Promise<string | null> {
  if (!linkFor(ctx, PURPOSE.invoice, invoiceId)) return null;
  return withScope(ctx, P.customerInvoice, async (s) => {
    const [row] = await s.db
      .select({ number: hhmcInvoices.invoiceNumber })
      .from(hhmcInvoices)
      .where(and(s.where(hhmcInvoices, 'include'), eq(hhmcInvoices.id, invoiceId)))
      .limit(1);
    return row?.number ?? null;
  });
}
