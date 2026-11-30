/**
 * CALENDAR INVITES FOR A BOOKED MOVE (managers, Nov 2026). One event per job day on the
 * hiredhands@ calendar with the customer invited: Exchange sends the invitation from hiredhands@,
 * and later changes or a cancellation reach the customer's calendar (Google, Outlook, Apple).
 *
 * Nothing here runs by itself. Invites go out with the booking confirmation a manager sends
 * (compose.ts, kind "booking"); updates and cancellations only when a manager presses
 * "Send updated calendar invite" / "Send calendar cancellation" (job page).
 */
import { and, eq } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { authorize } from '@/core/rbac/permissions';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatDay } from '@/ui/format';
import { customerEmailEntity, jobEntity } from '../../entities';
import { CORE, P } from '../../permissions';
import { hhmcCustomerEmails, type CalendarInvite, type hhmcJobDays, type hhmcJobs } from '../../schema';
import { jobDaysOf } from '../booking';
import { loadCustomer, loadJob, personName } from '../common';
import { mailChannel, mailFrom, type CalendarChannel, type CalendarEvent } from './channel';

type Job = typeof hhmcJobs.$inferSelect;
type Day = typeof hhmcJobDays.$inferSelect;

const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-12-12" + "08:00" + 240 minutes → local start and end, "YYYY-MM-DDTHH:MM:00". */
export function dayTimes(day: Pick<Day, 'dayDate' | 'startTime' | 'durationMinutes'>): { start: string; end: string } {
  const [h, m] = (day.startTime || '08:00').slice(0, 5).split(':').map(Number);
  // Wall-clock arithmetic in UTC, so a time zone never shifts it (a long day may end after midnight).
  const startMs = Date.parse(`${day.dayDate}T00:00:00Z`) + (h * 60 + m) * 60_000;
  const end = new Date(startMs + Math.max(day.durationMinutes, 30) * 60_000);
  const fmt = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`;
  return { start: fmt(new Date(startMs)), end: fmt(end) };
}

export function clock(local: string): string {
  const [h, m] = local.slice(11, 16).split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Sat, Dec 12, 2026, 8:00 AM – 12:00 PM" */
export function dayLabel(local: { start: string; end: string }): string {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(new Date(`${local.start.slice(0, 10)}T00:00:00Z`));
  return `${weekday}, ${formatDay(local.start.slice(0, 10))}, ${clock(local.start)} – ${clock(local.end)}`;
}

export type PlannedInvite = { jobDayId: string; start: string; end: string; location: string; label: string };

/** The invites a job's days call for now. */
export function plannedInvites(job: Job, days: Day[]): PlannedInvite[] {
  const location = job.originAddress?.trim() || 'Address on your estimate';
  return days.map((d) => {
    const t = dayTimes(d);
    return { jobDayId: d.id, ...t, location, label: dayLabel(t) };
  });
}

export type InviteState = {
  /** Invites sent and not cancelled. */
  active: CalendarInvite[];
  /** What changed since they were sent (empty = in step with the job days). */
  changes: string[];
  /** The booking was released or the job cancelled while invites are still out. */
  shouldCancel: boolean;
};

/** Compares the invites sent with the job as it is now. */
export function inviteState(job: Job, days: Day[]): InviteState {
  const active = (job.calendarInvites ?? []).filter((i) => !i.cancelled);
  const shouldCancel = active.length > 0 && job.stage !== 'booked' && job.stage !== 'completed';
  if (active.length === 0 || shouldCancel) return { active, changes: [], shouldCancel };
  const planned = plannedInvites(job, days);
  const changes: string[] = [];
  for (const p of planned) {
    const sent = active.find((a) => a.jobDayId === p.jobDayId);
    if (!sent) changes.push(`New day: ${p.label}`);
    else if (sent.start !== p.start || sent.end !== p.end) changes.push(`Moved: ${dayLabel(sent)} → ${p.label}`);
    else if (sent.location !== p.location) changes.push(`New address for ${p.label}`);
  }
  for (const a of active) if (!planned.some((p) => p.jobDayId === a.jobDayId)) changes.push(`Removed: ${dayLabel(a)}`);
  return { active, changes, shouldCancel };
}

function eventFor(ctx: BusinessContext, job: Job, customerName: string, p: PlannedInvite, attendees: string[], test: boolean, trackingId: string, extraHtml = ''): CalendarEvent {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lines = [
    `Your move with ${ctx.business.name} (${job.jobNumber}).`,
    job.arrivalWindow ? `Arrival window: ${job.arrivalWindow}.` : null,
    `From: ${job.originAddress ?? '—'}`,
    `To: ${job.destinationAddress ?? '—'}`,
    `Questions or changes? Reply to ${mailFrom()} or call (607) 524-3150.`,
  ].filter(Boolean) as string[];
  return {
    subject: `${test ? '[TEST] ' : ''}${ctx.business.name}: your move (${customerName})`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px">${extraHtml}${lines.map((l) => `<p style="margin:0 0 8px">${esc(l)}</p>`).join('')}</div>`,
    start: p.start,
    end: p.end,
    timeZone: ctx.business.timeZone,
    location: p.location,
    attendees,
    trackingId,
  };
}

/**
 * Brings the customer's calendar in step with the job days: creates missing events, moves changed
 * ones, cancels days that were removed. Returns the new invite list and any errors (the invites
 * that did go out are kept either way).
 */
export async function syncInvites(
  ctx: BusinessContext,
  calendar: CalendarChannel,
  job: Job,
  days: Day[],
  attendees: string[],
  test: boolean,
  trackingId: string,
  banner: string | null,
): Promise<{ invites: CalendarInvite[]; errors: string[]; done: string[] }> {
  const customer = await withScope(ctx, P.jobsRead, (s) => loadCustomer(s, job.customerId));
  const name = personName(customer);
  const extra = banner ? `<p style="margin:0 0 10px;padding:8px;border:2px solid #b45309;background:#fffbeb;color:#78350f;font-weight:bold">${banner.replace(/</g, '&lt;')}</p>` : '';
  const invites = [...(job.calendarInvites ?? [])];
  const errors: string[] = [];
  const done: string[] = [];
  const planned = plannedInvites(job, days);
  for (const [i, p] of planned.entries()) {
    const existing = invites.find((x) => x.jobDayId === p.jobDayId && !x.cancelled);
    const event = eventFor(ctx, job, name, p, existing?.attendees.length ? existing.attendees : attendees, test, `${trackingId}-${i}`, extra);
    if (!existing) {
      const r = await calendar.create(event);
      if (r.ok) {
        invites.push({ jobDayId: p.jobDayId, eventId: r.eventId, start: p.start, end: p.end, location: p.location, attendees: event.attendees, testMode: test, cancelled: false });
        done.push(`Invited: ${p.label}`);
      } else errors.push(`${p.label}: ${r.error}`);
    } else if (existing.start !== p.start || existing.end !== p.end || existing.location !== p.location) {
      const r = await calendar.update(existing.eventId, event);
      if (r.ok) {
        Object.assign(existing, { start: p.start, end: p.end, location: p.location });
        done.push(`Updated: ${p.label}`);
      } else errors.push(`${p.label}: ${r.error}`);
    }
  }
  for (const x of invites) {
    if (x.cancelled || planned.some((p) => p.jobDayId === x.jobDayId)) continue;
    const r = await calendar.cancel(x.eventId, `This day of your move with ${ctx.business.name} was removed.`);
    if (r.ok) {
      x.cancelled = true;
      done.push(`Cancelled: ${dayLabel(x)}`);
    } else errors.push(`${dayLabel(x)}: ${r.error}`);
  }
  return { invites, errors, done };
}

/** Saves the invite list on the job (the system keeps it; nobody edits it by hand). */
export async function saveInvites(s: Scope, jobId: string, invites: CalendarInvite[]) {
  await updateRecord(s, jobEntity, jobId, { calendarInvites: invites });
}

/**
 * "Send updated calendar invite" / "Send calendar cancellation": a manager's click. Logged in the
 * email history (kind "calendar").
 */
export async function sendCalendarChange(ctx: BusinessContext, jobId: string, action: 'update' | 'cancel', attemptKey: string, now: Date = new Date()) {
  authorize(ctx, CORE.notificationsWrite);
  authorize(ctx, P.jobsWrite);
  if (!/^[A-Za-z0-9-]{8,80}$/.test(attemptKey)) throw new ValidationError('Reload the page and try again.');
  const { sendingRule } = await import('./compose');
  const rule = await sendingRule(ctx);
  if (rule.mode === 'blocked') throw new ValidationError(rule.reason);
  const channel = mailChannel();
  if (!channel?.calendar) throw new ValidationError('Calendar invites are not set up on this server.');
  const calendar = channel.calendar;

  const prepared = await withScope(ctx, P.jobsWrite, async (s) => {
    const [existing] = await s.db
      .select()
      .from(hhmcCustomerEmails)
      .where(and(s.where(hhmcCustomerEmails, 'include'), eq(hhmcCustomerEmails.attemptKey, attemptKey)))
      .limit(1);
    if (existing) return { existing, job: null, days: null };
    const job = await loadJob(s, jobId);
    const days = await jobDaysOf(s, jobId);
    return { existing: null, job, days };
  });
  if (prepared.existing) return prepared.existing;
  const job = prepared.job!;
  const days = prepared.days!;
  const state = inviteState(job, days);
  if (state.active.length === 0) throw new ValidationError('No calendar invite has been sent for this move.');
  const attendees = [...new Set(state.active.flatMap((a) => a.attendees))];
  const test = state.active.some((a) => a.testMode);

  let invites = [...(job.calendarInvites ?? [])];
  let errors: string[] = [];
  let done: string[] = [];
  if (action === 'cancel') {
    if (!state.shouldCancel) throw new ValidationError('The move is still booked: change its days, then send an updated invite instead.');
    for (const x of invites) {
      if (x.cancelled) continue;
      const r = await calendar.cancel(x.eventId, `Your move with ${ctx.business.name} (${job.jobNumber}) was cancelled.`);
      if (r.ok) {
        x.cancelled = true;
        done.push(`Cancelled: ${dayLabel(x)}`);
      } else errors.push(`${dayLabel(x)}: ${r.error}`);
    }
  } else {
    if (state.changes.length === 0) throw new ValidationError('The calendar invite already matches the move days.');
    const r = await syncInvites(ctx, calendar, job, days, attendees, test, `${attemptKey}`, null);
    ({ invites, errors, done } = r);
  }

  return withScope(ctx, P.jobsWrite, async (s) => {
    await saveInvites(s, job.id, invites);
    const subject = `${test ? '[TEST] ' : ''}${action === 'cancel' ? 'Calendar cancellation' : 'Updated calendar invite'}: ${job.jobNumber}`;
    return createRecord(s, customerEmailEntity, {
      kind: 'calendar',
      jobId: job.id,
      customerId: job.customerId,
      fromAddress: mailFrom(),
      toAddresses: attendees,
      requestedTo: attendees,
      subject,
      body: [...done, ...errors.map((e) => `NOT SENT: ${e}`)].join('\n') || 'Nothing changed.',
      attachments: [],
      status: done.length === 0 && errors.length ? 'failed' : 'sent',
      error: errors.length ? errors.join(' · ').slice(0, 1000) : null,
      provider: channel.name,
      testMode: test,
      sentByName: ctx.actor.name,
      sentAt: done.length ? now : null,
      attemptKey,
    });
  });
}
