/**
 * The work request's status at a glance (launch review, Dec 3, 2026): three pills that never
 * blur into each other (Payment, Booking, Customer notified) and the ONE next thing to do.
 * Payment is what money came in; Booking is whether the trucks and crew are actually reserved;
 * Customer notified is what the customer was actually sent. Pure: the page passes what it loaded.
 */
import { and, desc, eq } from 'drizzle-orm';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatDay, formatMoney } from '@/ui/format';
import { CORE, P } from '../permissions';
import type { CustomerEmailKind, DeliveryStatus, EstimateStatus, InvoiceStatus, Stage, TimeDecision, TimeEntry } from '../schema';
import { hhmcCustomerEmails } from '../schema';

export type Tone = 'green' | 'amber' | 'red' | 'neutral' | 'blue';
export type Pill = { label: string; tone: Tone; detail?: string };

export type NextKind =
  | 'quote'
  | 'make_estimate'
  | 'email_estimate'
  | 'wait'
  | 'record_deposit'
  | 'add_day'
  | 'book'
  | 'truck'
  | 'invite'
  | 'email_booking'
  | 'hours'
  | 'create_invoice'
  | 'open_invoice'
  | 'none';

export type JobStatusInput = {
  today: string;
  stage: Stage;
  bookingStatus: 'confirmed' | 'needs_scheduling' | null;
  bookingIssue: string | null;
  quoteLines: number;
  estimate: { status: EstimateStatus; deliveryStatus: DeliveryStatus | null; depositCents: number; viewedAt: Date | null } | null;
  depositReceivedCents: number;
  depositCovered: boolean;
  refundedCents: number;
  refundPending: boolean;
  days: { dayDate: string; trucks: number; actualTime: TimeEntry[]; actualMinutes: number | null; timeDecision: TimeDecision | null; trucksReserved: number }[];
  invoice: { status: InvoiceStatus; balanceCents: number; dueDate: string; pastDue: boolean } | null;
  emails: { kind: CustomerEmailKind; status: string; createdAt: Date }[];
  invites: { active: number; changes: number; shouldCancel: boolean };
};

export type JobStatus = { payment: Pill; booking: Pill; notified: Pill; next: { kind: NextKind; text: string } };

const KIND_NAMES: Record<CustomerEmailKind, string> = { estimate: 'Estimate', invoice: 'Invoice', booking: 'Booking confirmation', calendar: 'Calendar invite' };
const hasTime = (d: JobStatusInput['days'][number]) => (d.actualTime?.length ?? 0) > 0 || d.actualMinutes !== null || d.timeDecision !== null;

export function jobStatus(i: JobStatusInput): JobStatus {
  const booked = i.stage === 'booked' || i.stage === 'completed' || i.stage === 'closed';
  const signed = i.estimate?.status === 'signed';
  const missingTrucks = i.days.reduce((t, d) => t + Math.max(0, d.trucks - d.trucksReserved), 0);
  const lastDay = i.days.map((d) => d.dayDate).sort().at(-1) ?? null;
  const firstDay = i.days.map((d) => d.dayDate).sort()[0] ?? null;
  const pastWithoutHours = i.days.filter((d) => d.dayDate < i.today && !hasTime(d)).map((d) => d.dayDate).sort();
  const needsScheduling = i.stage === 'estimate_sent' && i.depositCovered && i.bookingStatus === 'needs_scheduling';

  // Payment: money in, never the booking.
  let payment: Pill;
  if (i.refundPending) payment = { label: 'Refund pending verification', tone: 'red', detail: 'Check it with Authorize.net before refunding again.' };
  else if (i.invoice && i.invoice.status === 'paid') payment = { label: 'Paid in full', tone: 'green' };
  else if (i.invoice && i.invoice.status === 'draft') payment = { label: 'Invoice not sent', tone: 'neutral' };
  else if (i.invoice && i.invoice.status !== 'void')
    payment = { label: `${formatMoney(i.invoice.balanceCents)} due`, tone: i.invoice.pastDue ? 'red' : 'amber', detail: i.invoice.pastDue ? `Past due since ${formatDay(i.invoice.dueDate)}` : `Due ${formatDay(i.invoice.dueDate)}` };
  else if (signed && i.depositCovered) payment = { label: `Deposit paid ${formatMoney(i.depositReceivedCents)}`, tone: 'green' };
  // Booked, then partly refunded (goodwill, a correction): the move stays booked.
  else if (signed && booked && i.depositReceivedCents > 0)
    payment = { label: `Deposit paid ${formatMoney(i.depositReceivedCents)}`, tone: 'green', detail: i.refundedCents > 0 ? `${formatMoney(i.refundedCents)} refunded` : undefined };
  else if (signed && i.estimate) payment = { label: `Deposit due ${formatMoney(i.estimate.depositCents)}`, tone: 'amber' };
  else if (i.refundedCents > 0) payment = { label: `Refunded ${formatMoney(i.refundedCents)}`, tone: 'neutral' };
  else if (i.depositReceivedCents > 0) payment = { label: `${formatMoney(i.depositReceivedCents)} received`, tone: 'green' };
  else payment = { label: 'Nothing paid yet', tone: 'neutral' };

  // Booking: trucks and crew actually reserved.
  let booking: Pill;
  if (i.stage === 'cancelled') booking = { label: 'Cancelled', tone: 'neutral' };
  else if (i.stage === 'lost') booking = { label: 'Lost', tone: 'neutral' };
  else if (i.stage === 'completed' || i.stage === 'closed') booking = { label: 'Move done', tone: 'green', detail: lastDay ? formatDay(lastDay) : undefined };
  else if (booked && missingTrucks > 0) booking = { label: 'Booked · no truck', tone: 'red', detail: `${missingTrucks} truck${missingTrucks === 1 ? '' : 's'} not reserved` };
  else if (booked) booking = { label: 'Booked', tone: 'green', detail: firstDay ? formatDay(firstDay) : undefined };
  else if (needsScheduling) booking = { label: 'Paid, needs scheduling', tone: 'red', detail: i.bookingIssue ?? undefined };
  else booking = { label: 'Not booked', tone: 'neutral' };

  // Customer notified: what the customer was actually sent (newest first), or what is owed.
  const latest = i.emails[0] ?? null;
  const ok = (status: string) => status === 'sent' || status === 'delivered';
  const sentKind = (k: CustomerEmailKind) => i.emails.some((e) => e.kind === k && ok(e.status));
  let notified: Pill;
  if (i.invites.shouldCancel) notified = { label: 'Calendar invite to cancel', tone: 'red' };
  else if (i.invites.changes > 0) notified = { label: 'Revised invite due', tone: 'amber' };
  else if (latest && (latest.status === 'failed' || latest.status === 'bounced')) notified = { label: `${KIND_NAMES[latest.kind]} ${latest.status}`, tone: 'red' };
  else if (i.stage === 'booked' && !sentKind('booking') && i.invites.active === 0) notified = { label: 'Booking not emailed', tone: 'amber' };
  else if (!booked && i.estimate && i.estimate.status !== 'signed' && i.estimate.deliveryStatus === 'not_sent') notified = { label: 'Estimate not emailed', tone: 'amber' };
  else if (latest && ok(latest.status)) notified = { label: `${KIND_NAMES[latest.kind]} emailed`, tone: 'green', detail: formatDay(latest.createdAt.toISOString().slice(0, 10)) };
  else if (latest) notified = { label: `${KIND_NAMES[latest.kind]} sending`, tone: 'amber' };
  else notified = { label: 'Nothing emailed yet', tone: 'neutral' };

  // The one next thing.
  const next = ((): JobStatus['next'] => {
    if (i.refundPending) return { kind: 'none', text: 'A refund is pending verification: press "Check with Authorize.net" under Payments before anything else.' };
    if (i.stage === 'lost') return { kind: 'none', text: 'Lost. Reopen it if the customer comes back.' };
    if (i.stage === 'cancelled') return { kind: 'none', text: i.depositReceivedCents > i.refundedCents ? 'Cancelled. A deposit is still held: refund it under Payments if it is owed.' : 'Cancelled. Nothing more to do.' };
    if (i.stage === 'closed') return { kind: 'none', text: 'Done: moved, invoiced and paid.' };
    if (i.invoice && i.invoice.status !== 'void') {
      if (i.invoice.status === 'draft') return { kind: 'open_invoice', text: 'Check the invoice and send it to the customer.' };
      if (i.invoice.status !== 'paid') return { kind: 'open_invoice', text: `Waiting for ${formatMoney(i.invoice.balanceCents)}. Charge the saved card or email the payment link.` };
      return { kind: 'none', text: 'Paid in full.' };
    }
    if (i.stage === 'qualified' && i.quoteLines === 0) return { kind: 'quote', text: 'Build the quote from the move details.' };
    if (!i.estimate) return { kind: 'make_estimate', text: 'Make the estimate (top right), then email it to the customer.' };
    if (!signed) {
      if (i.estimate.deliveryStatus === 'not_sent') return { kind: 'email_estimate', text: 'The estimate is prepared but the customer has not been sent it. Email it, or copy the link.' };
      if (i.estimate.deliveryStatus === 'failed' || i.estimate.deliveryStatus === 'bounced') return { kind: 'email_estimate', text: 'The estimate email did not arrive. Check the address and send it again.' };
      return { kind: 'wait', text: i.estimate.viewedAt ? 'The customer opened the estimate. Waiting for them to sign and pay the deposit.' : 'Waiting for the customer to open, sign and pay the deposit.' };
    }
    if (!i.depositCovered && !booked) return { kind: 'record_deposit', text: `Signed. Waiting for the ${formatMoney(i.estimate.depositCents)} deposit: the customer pays on their link, or record a payment under Estimates.` };
    if (!booked) {
      if (i.days.length === 0) return { kind: 'add_day', text: 'Deposit paid. Add the move day under Job days, then book it.' };
      if (needsScheduling) return { kind: 'book', text: `Paid, needs scheduling: ${i.bookingIssue ?? 'the move is not on the calendar.'} Book it again, change the date, or refund the deposit.` };
      return { kind: 'book', text: 'Deposit paid. Confirm the move to reserve the trucks and crew.' };
    }
    if (missingTrucks > 0) return { kind: 'truck', text: `Booked, but ${missingTrucks} truck${missingTrucks === 1 ? ' is' : 's are'} not reserved. Reschedule to a free day, or add a truck in Calendar.` };
    if (i.invites.changes > 0 || i.invites.shouldCancel) return { kind: 'invite', text: 'The days changed since the calendar invite was sent: send the update.' };
    if (!sentKind('booking') && i.invites.active === 0) return { kind: 'email_booking', text: 'Booked. Email the booking confirmation and calendar invite.' };
    if (lastDay && lastDay >= i.today) return { kind: 'wait', text: lastDay === firstDay ? `Booked for ${formatDay(firstDay)}.` : `Booked ${formatDay(firstDay)} – ${formatDay(lastDay)}.` };
    if (pastWithoutHours.length) return { kind: 'hours', text: `Enter the hours worked for ${pastWithoutHours.map(formatDay).join(', ')}, then create the invoice.` };
    return { kind: 'create_invoice', text: 'Hours are in. Create the invoice.' };
  })();

  return { payment, booking, notified, next };
}

/** The customer emails of a job, newest first (for "Customer notified"). */
export async function jobEmails(ctx: BusinessContext, jobId: string): Promise<JobStatusInput['emails']> {
  if (!can(ctx, CORE.notificationsRead) && !can(ctx, P.jobsRead)) return [];
  return withScope(ctx, P.jobsRead, (s) =>
    s.db
      .select({ kind: hhmcCustomerEmails.kind, status: hhmcCustomerEmails.status, createdAt: hhmcCustomerEmails.createdAt })
      .from(hhmcCustomerEmails)
      .where(and(s.where(hhmcCustomerEmails), eq(hhmcCustomerEmails.jobId, jobId)))
      .orderBy(desc(hhmcCustomerEmails.createdAt)),
  );
}
