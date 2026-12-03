/**
 * TODAY: the first screen for HHMC staff (review of Dec 3, 2026: "the office can see its
 * performance more easily than its unfinished work").
 *
 * - departures(): the next move days on the calendar (today and the next working days), with
 *   time, pickup, trucks and crew.
 * - exceptions(): everything that needs a person, each with ONE action: a paid deposit whose move
 *   is not booked ("Paid, needs scheduling"), a move day that needs a truck and has none, hours
 *   not entered after a move, a customer email that failed or bounced, a calendar invite that no
 *   longer matches the move, an estimate prepared but not emailed, a refund pending verification,
 *   and payment checks that failed or have not run.
 * Read only: the actions are the existing services (bookJob, refundJobPayment, retryReconciliation …).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { appointments, customers, resources } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatDay } from '@/ui/format';
import { estimateEntity } from '../entities';
import { CORE, P } from '../permissions';
import { addDays, localDate, localTime } from '../rules';
import { hhmcCustomerEmails, hhmcEstimates, hhmcInvoices, hhmcJobDays, hhmcJobs } from '../schema';
import { depositCovered, JOB_DAY_KIND, timeEntriesOf } from './booking';
import { pendingRefunds } from './card-payments';
import { money, personName } from './common';
import { inviteState } from './email/booking-invites';
import { depositsReceived } from './jobs';
import { reconcileHealth, type ReconcileHealth } from '@/core/payments/reconcile';

export type Departure = {
  dayId: string;
  jobId: string;
  jobNumber: string;
  date: string;
  startsAt: Date;
  endsAt: Date;
  customerName: string;
  phone: string | null;
  pickup: string | null;
  dropoff: string | null;
  crewSize: number;
  trucksNeeded: number;
  truckNames: string[];
  /** Trucks this day needs that are not reserved (0 = all reserved, or a labor-only day). */
  missingTrucks: number;
  arrivalWindow: string | null;
  notes: string | null;
};

export type ExceptionKind =
  | 'paid_needs_scheduling'
  | 'no_truck'
  | 'missing_hours'
  | 'email_failed'
  | 'invite_update'
  | 'estimate_prepared'
  | 'refund_pending'
  | 'payment_check_failed'
  | 'payment_check_stale'
  | 'payment_mismatch';

export type TodayException = {
  key: string;
  kind: ExceptionKind;
  /** red: money or a move at risk now; amber: needs doing soon. */
  severity: 'red' | 'amber';
  title: string;
  detail: string;
  /** When it matters (a move date, or when it happened), for ordering. */
  when: string | null;
  jobId: string | null;
  jobNumber: string | null;
  customerName: string | null;
  /** What the action button needs. */
  action:
    | { type: 'open_job'; label: string; anchor?: string }
    | { type: 'book_or_refund'; depositPaymentId: string | null; depositCents: number }
    | { type: 'open_email'; emailId: string; label: string }
    | { type: 'email_estimate'; estimateId: string }
    | { type: 'verify_refund'; paymentId: string }
    | { type: 'retry_check'; day: string }
    | { type: 'open_payments'; label: string };
};

/** Kinds in the order a duty manager deals with them (money and moves at risk first). */
export const KIND_ORDER: ExceptionKind[] = ['paid_needs_scheduling', 'no_truck', 'refund_pending', 'payment_check_failed', 'payment_check_stale', 'email_failed', 'invite_update', 'missing_hours', 'payment_mismatch', 'estimate_prepared'];

const DAY_MS = 86_400_000;

/** Booked move days from today through `days` days ahead, soonest first. */
export async function departuresBetween(s: Scope, from: string, to: string): Promise<Departure[]> {
  const tz = s.ctx.business.timeZone;
  const rows = await s.db
    .select({ appointment: appointments, day: hhmcJobDays, job: hhmcJobs, customer: customers, truck: resources })
    .from(appointments)
    .innerJoin(hhmcJobDays, eq(hhmcJobDays.id, appointments.subjectId))
    .innerJoin(hhmcJobs, eq(hhmcJobs.id, hhmcJobDays.jobId))
    .innerJoin(customers, eq(customers.id, hhmcJobs.customerId))
    .leftJoin(resources, eq(resources.id, appointments.resourceId))
    .where(
      and(
        s.where(appointments),
        eq(appointments.kind, JOB_DAY_KIND),
        ne(appointments.status, 'canceled'),
        gte(appointments.startsAt, localTime(from, '00:00', tz)),
        lt(appointments.startsAt, localTime(to, '00:00', tz)),
        isNull(hhmcJobDays.archivedAt),
      ),
    )
    .orderBy(asc(appointments.startsAt));
  const byDay = new Map<string, Departure>();
  for (const r of rows) {
    let d = byDay.get(r.day.id);
    if (!d) {
      d = {
        dayId: r.day.id,
        jobId: r.job.id,
        jobNumber: r.job.jobNumber,
        date: localDate(r.appointment.startsAt, tz),
        startsAt: r.appointment.startsAt,
        endsAt: r.appointment.endsAt,
        customerName: personName(r.customer),
        phone: r.customer.phone,
        pickup: r.job.originAddress,
        dropoff: r.job.destinationAddress,
        crewSize: r.day.crewSize,
        trucksNeeded: Math.max(r.day.trucks, r.job.truckIds.length),
        truckNames: [],
        missingTrucks: 0,
        arrivalWindow: r.job.arrivalWindow,
        notes: r.day.notes,
      };
      byDay.set(r.day.id, d);
    }
    if (r.truck) d.truckNames.push(r.truck.name);
  }
  for (const d of byDay.values()) d.missingTrucks = Math.max(0, d.trucksNeeded - d.truckNames.length);
  return [...byDay.values()];
}

/** Jobs whose deposit is paid but whose move is not on the calendar ("Paid, needs scheduling"). */
export async function paidNeedsScheduling(s: Scope) {
  const rows = await s.db
    .select({ job: hhmcJobs, estimate: hhmcEstimates, customer: customers })
    .from(hhmcJobs)
    .innerJoin(hhmcEstimates, and(eq(hhmcEstimates.jobId, hhmcJobs.id), eq(hhmcEstimates.status, 'signed')))
    .innerJoin(customers, eq(customers.id, hhmcJobs.customerId))
    .where(and(s.where(hhmcJobs), eq(hhmcJobs.stage, 'estimate_sent'), gte(hhmcEstimates.depositPaidCents, 1)));
  const out: { job: typeof hhmcJobs.$inferSelect; estimate: typeof hhmcEstimates.$inferSelect; customerName: string; receivedCents: number }[] = [];
  for (const r of rows) {
    const receivedCents = await depositsReceived(s, r.job.id);
    if (depositCovered(receivedCents, r.estimate.depositCents)) out.push({ job: r.job, estimate: r.estimate, customerName: personName(r.customer), receivedCents });
  }
  return out;
}

export async function exceptionsInScope(s: Scope, now: Date, health: ReconcileHealth | null): Promise<TodayException[]> {
  const tz = s.ctx.business.timeZone;
  const today = localDate(now, tz);
  const out: TodayException[] = [];

  // 1. Paid, needs scheduling.
  for (const r of await paidNeedsScheduling(s)) {
    out.push({
      key: `pns:${r.job.id}`,
      kind: 'paid_needs_scheduling',
      severity: 'red',
      title: 'Paid, needs scheduling',
      detail: `Deposit ${money(r.receivedCents)} received; the move is not on the calendar. ${r.job.bookingIssue ?? 'It has not been booked yet.'}`,
      when: r.job.moveDate,
      jobId: r.job.id,
      jobNumber: r.job.jobNumber,
      customerName: r.customerName,
      action: { type: 'book_or_refund', depositPaymentId: r.estimate.depositPaymentId, depositCents: r.receivedCents },
    });
  }

  // 2. Upcoming move days that need a truck and have none (booked "without a truck for now").
  for (const d of await departuresBetween(s, today, addDays(today, 14))) {
    if (d.missingTrucks > 0)
      out.push({
        key: `truck:${d.dayId}`,
        kind: 'no_truck',
        severity: d.date <= addDays(today, 2) ? 'red' : 'amber',
        title: d.missingTrucks === 1 ? 'No truck reserved' : `${d.missingTrucks} trucks not reserved`,
        detail: `${formatDay(d.date)}: the move needs ${d.trucksNeeded} truck${d.trucksNeeded === 1 ? '' : 's'}${d.truckNames.length ? `, has ${d.truckNames.join(', ')}` : ''}. Reserve one, or arrange a rental and note it.`,
        when: d.date,
        jobId: d.jobId,
        jobNumber: d.jobNumber,
        customerName: d.customerName,
        action: { type: 'open_job', label: 'Assign truck' },
      });
  }

  // 3. Hours not entered: past move days of booked jobs (the invoice waits for them).
  if (can(s.ctx, P.jobsWrite)) {
    const past = await s.db
      .select({ day: hhmcJobDays, job: hhmcJobs, customer: customers })
      .from(hhmcJobDays)
      .innerJoin(hhmcJobs, eq(hhmcJobs.id, hhmcJobDays.jobId))
      .innerJoin(customers, eq(customers.id, hhmcJobs.customerId))
      .where(and(s.where(hhmcJobDays), eq(hhmcJobs.stage, 'booked'), lt(hhmcJobDays.dayDate, today), gte(hhmcJobDays.dayDate, addDays(today, -60)), isNull(hhmcJobDays.timeDecision)));
    const byJob = new Map<string, { job: typeof hhmcJobs.$inferSelect; customer: string; days: string[] }>();
    for (const r of past) {
      if (timeEntriesOf(r.day).length > 0) continue;
      const entry = byJob.get(r.job.id) ?? { job: r.job, customer: personName(r.customer), days: [] };
      entry.days.push(r.day.dayDate);
      byJob.set(r.job.id, entry);
    }
    for (const { job, customer, days } of byJob.values())
      out.push({
        key: `hours:${job.id}`,
        kind: 'missing_hours',
        severity: 'amber',
        title: 'Hours not entered',
        detail: `${days.map(formatDay).join(', ')}: enter the hours worked so the invoice can be made.`,
        when: days[0],
        jobId: job.id,
        jobNumber: job.jobNumber,
        customerName: customer,
        action: { type: 'open_job', label: 'Enter hours', anchor: 'hours' },
      });
  }

  // 4. Customer emails that failed or bounced (or never confirmed) in the last two weeks, unless sent again since.
  const emails = await s.db
    .select({ email: hhmcCustomerEmails, job: hhmcJobs, customer: customers })
    .from(hhmcCustomerEmails)
    .innerJoin(hhmcJobs, eq(hhmcJobs.id, hhmcCustomerEmails.jobId))
    .innerJoin(customers, eq(customers.id, hhmcCustomerEmails.customerId))
    .where(and(s.where(hhmcCustomerEmails), gte(hhmcCustomerEmails.createdAt, new Date(now.getTime() - 14 * DAY_MS))))
    .orderBy(desc(hhmcCustomerEmails.createdAt));
  const latest = new Map<string, (typeof emails)[number]>();
  for (const e of emails) {
    const k = `${e.email.jobId}:${e.email.kind}:${e.email.estimateId ?? e.email.invoiceId ?? ''}`;
    if (!latest.has(k)) latest.set(k, e);
  }
  for (const e of latest.values()) {
    const stuck = e.email.status === 'sending' && e.email.createdAt.getTime() < now.getTime() - 10 * 60_000;
    if (e.email.status !== 'failed' && e.email.status !== 'bounced' && !stuck) continue;
    const what = e.email.kind === 'calendar' ? 'Calendar invite' : `${e.email.kind[0].toUpperCase()}${e.email.kind.slice(1)} email`;
    out.push({
      key: `email:${e.email.id}`,
      kind: 'email_failed',
      severity: 'red',
      title: stuck ? `${what} not confirmed` : `${what} ${e.email.status}`,
      detail: stuck ? `Sent to ${e.email.toAddresses.join(', ')} but never confirmed. Check Sent Items in Outlook before sending again.` : `To ${e.email.toAddresses.join(', ')}: ${e.email.error ?? 'not delivered'}`,
      when: e.email.createdAt.toISOString().slice(0, 10),
      jobId: e.job.id,
      jobNumber: e.job.jobNumber,
      customerName: personName(e.customer),
      action: { type: 'open_email', emailId: e.email.id, label: stuck ? 'Check email' : 'Fix and resend' },
    });
  }

  // 5. Calendar invites out of step with the move (date changed, released or cancelled).
  const invited = await s.db
    .select({ job: hhmcJobs, customer: customers })
    .from(hhmcJobs)
    .innerJoin(customers, eq(customers.id, hhmcJobs.customerId))
    .where(and(s.where(hhmcJobs), sql`jsonb_array_length(${hhmcJobs.calendarInvites}) > 0`));
  for (const r of invited) {
    if (!r.job.calendarInvites.some((i) => !i.cancelled)) continue;
    const days = await s.db.select().from(hhmcJobDays).where(and(s.where(hhmcJobDays), eq(hhmcJobDays.jobId, r.job.id))).orderBy(asc(hhmcJobDays.dayDate));
    const state = inviteState(r.job, days);
    if (state.changes.length === 0 && !state.shouldCancel) continue;
    out.push({
      key: `invite:${r.job.id}`,
      kind: 'invite_update',
      severity: 'amber',
      title: state.shouldCancel ? 'Calendar invite to cancel' : 'Revised invite due',
      detail: state.shouldCancel ? 'The move is no longer booked, but the customer still has the calendar invite.' : state.changes.join(' · '),
      when: r.job.moveDate,
      jobId: r.job.id,
      jobNumber: r.job.jobNumber,
      customerName: personName(r.customer),
      action: { type: 'open_job', label: state.shouldCancel ? 'Cancel invite' : 'Send update', anchor: 'calendar-invites' },
    });
  }

  // 6. Estimates prepared but not emailed (made with automatic emails off), still open.
  const prepared = await s.db
    .select({ estimate: hhmcEstimates, job: hhmcJobs, customer: customers })
    .from(hhmcEstimates)
    .innerJoin(hhmcJobs, eq(hhmcJobs.id, hhmcEstimates.jobId))
    .innerJoin(customers, eq(customers.id, hhmcJobs.customerId))
    .where(and(s.where(hhmcEstimates), eq(hhmcEstimates.status, 'sent'), inArray(hhmcEstimates.deliveryStatus, ['not_sent', 'failed', 'bounced']), gte(hhmcEstimates.createdAt, new Date(now.getTime() - 30 * DAY_MS))));
  for (const r of prepared)
    out.push({
      key: `est:${r.estimate.id}`,
      kind: 'estimate_prepared',
      severity: r.estimate.deliveryStatus === 'not_sent' ? 'amber' : 'red',
      title: r.estimate.deliveryStatus === 'not_sent' ? 'Estimate prepared, not emailed' : `Estimate email ${r.estimate.deliveryStatus}`,
      detail: `${r.estimate.estimateNumber} v${r.estimate.version} (${money(r.estimate.totalCents)}) has not reached the customer.${r.estimate.deliveryError ? ` ${r.estimate.deliveryError}` : ''}`,
      when: r.estimate.createdAt.toISOString().slice(0, 10),
      jobId: r.job.id,
      jobNumber: r.job.jobNumber,
      customerName: personName(r.customer),
      action: { type: 'email_estimate', estimateId: r.estimate.id },
    });

  // 7. Refunds pending verification.
  if (can(s.ctx, CORE.paymentsRead)) {
    for (const r of await pendingRefunds(s)) {
      let jobId: string | null = null;
      if (r.subjectType === estimateEntity.key && r.subjectId) jobId = (await s.db.select({ jobId: hhmcEstimates.jobId }).from(hhmcEstimates).where(and(s.where(hhmcEstimates, 'include'), eq(hhmcEstimates.id, r.subjectId))).limit(1))[0]?.jobId ?? null;
      else if (r.subjectId) jobId = (await s.db.select({ jobId: hhmcInvoices.jobId }).from(hhmcInvoices).where(and(s.where(hhmcInvoices, 'include'), eq(hhmcInvoices.id, r.subjectId))).limit(1))[0]?.jobId ?? null;
      const job = jobId ? (await s.db.select().from(hhmcJobs).where(and(s.where(hhmcJobs), eq(hhmcJobs.id, jobId))).limit(1))[0] : undefined;
      out.push({
        key: `refund:${r.id}`,
        kind: 'refund_pending',
        severity: 'red',
        title: 'Refund pending verification',
        detail: `A refund of ${money(r.amountCents)} got no answer from Authorize.net. Check it before refunding again.`,
        when: r.createdAt.toISOString().slice(0, 10),
        jobId: job?.id ?? null,
        jobNumber: job?.jobNumber ?? null,
        customerName: null,
        action: { type: 'verify_refund', paymentId: r.paymentId },
      });
    }
  }

  // 8. Payment checks.
  if (health) {
    for (const f of health.failedDays.slice(0, 5))
      out.push({
        key: `check:${f.day}`,
        kind: 'payment_check_failed',
        severity: 'red',
        title: `Payment check for ${formatDay(f.day)} ${f.status === 'incomplete' ? 'incomplete' : 'failed'}`,
        detail: f.error ?? 'A transaction could not be read from Authorize.net. It is retried automatically; you can retry now.',
        when: f.day,
        jobId: null,
        jobNumber: null,
        customerName: null,
        action: { type: 'retry_check', day: f.day },
      });
    if (health.stale)
      out.push({
        key: 'check:stale',
        kind: 'payment_check_stale',
        severity: 'red',
        title: 'Payments not verified recently',
        detail: health.lastCompleteDay ? `The last complete check of card payments against Authorize.net is for ${formatDay(health.lastCompleteDay)}. Yesterday's money is not verified.` : 'No complete check of card payments against Authorize.net has run yet.',
        when: health.lastCompleteDay,
        jobId: null,
        jobNumber: null,
        customerName: null,
        action: { type: 'open_payments', label: 'Open payment checks' },
      });
    for (const m of health.mismatchDays.slice(0, 3))
      out.push({
        key: `mismatch:${m.day}`,
        kind: 'payment_mismatch',
        severity: 'amber',
        title: `${m.count} payment${m.count === 1 ? '' : 's'} to check (${formatDay(m.day)})`,
        detail: 'Our records and what Authorize.net settled differ. Look at each in Payment checks.',
        when: m.day,
        jobId: null,
        jobNumber: null,
        customerName: null,
        action: { type: 'open_payments', label: 'Review' },
      });
  }

  return out.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || (a.when ?? '').localeCompare(b.when ?? ''));
}

export type TodayData = { today: string; departures: Departure[]; exceptions: TodayException[] };

/** Everything the Today page shows. */
export async function todayFor(ctx: BusinessContext, now: Date = new Date()): Promise<TodayData> {
  const today = localDate(now, ctx.business.timeZone);
  const health = can(ctx, P.paymentMethodsRead) && !ctx.link
    ? await withScope(ctx, P.paymentMethodsRead, (s) => reconcileHealth({ ...s, ctx: { ...s.ctx, permissions: new Set([...s.ctx.permissions, CORE.paymentsRead]) } }, now)).catch(() => null)
    : null;
  return withScope(ctx, P.jobsRead, async (s) => {
    // Today and the next two days: the morning check covers tomorrow's early departures too.
    const departures = can(ctx, CORE.schedulingRead) ? await departuresBetween(s, today, addDays(today, 4)) : [];
    return { today, departures, exceptions: await exceptionsInScope(s, now, health) };
  });
}
