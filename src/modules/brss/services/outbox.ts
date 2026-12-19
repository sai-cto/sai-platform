/**
 * Customer emails (docs/brss/emails.md). Every email is a row in brss_outbox:
 *
 *   1. An event (a visit booked, moved, a payment) or a reminder rule QUEUES it ("scheduled"),
 *      to go after Settings › "Automatic emails wait" minutes, so a manager can read, edit or
 *      skip it in Emails first. A manager can also write one, or send one at once.
 *   2. The scheduled task brss.send-emails (every 15 minutes) sends what is due, through the mail
 *      channel (services/email/channel.ts: Microsoft 365, as the BRSS mailbox).
 *
 * WHO GETS IT (recipientFor): a customer only in Live, with the server's switch on
 * (BRSS_MAIL_CUSTOMERS=on, the CTO's) AND Settings › "Email customers" on. Otherwise, and always
 * in Test mode, it goes to the test inbox, marked [TEST]; with no test inbox it is held. The demo
 * site never sends. Texts are saved, never sent.
 */
import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { isDemoMode } from '@/core/demo/demo';
import { NotFoundError, ValidationError } from '@/core/errors';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext, Environment } from '@/core/tenancy/context';
import { APPOINTMENT_TYPE_LABELS } from '../constants';
import { appointmentEntity, outboxEntity } from '../entities';
import { P } from '../permissions';
import { formatLongDay } from '../rules';
import { customers } from '@/core/db/schema/tenant';
import { brssAppointments, brssOrders, brssOutbox, type AppointmentType, type OutboxStatus } from '../schema';
import type { BrssSettings } from '../settings';
import { PAGE_SIZE } from './common';
import { mailChannel, mailFrom } from './email/channel';
import { loadSettings } from './settings';

/** Which Settings switch an automatic email belongs to. */
export type EmailGroup = 'appointment' | 'reminder' | 'storage' | 'receipt' | 'custom';

export type Message = {
  channel: 'email' | 'sms';
  template: string;
  to: string | null;
  subject: string;
  body: string;
  orderId?: string | null;
  appointmentId?: string | null;
  group?: EmailGroup;
  /** Queue it once only (reminder rules). */
  dedupeKey?: string;
  /** When it goes; default: now + Settings › "Automatic emails wait". */
  sendAt?: Date;
};

type OutboxRow = typeof brssOutbox.$inferSelect;

const SIGN_OFF = '\n\nBig Red Shipping & Storage';
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** An email handed to Microsoft 365 with no answer for this long is marked "not confirmed". */
const STUCK_MINUTES = 30;

function switchedOn(settings: BrssSettings, group: EmailGroup | undefined): boolean {
  if (group === 'appointment') return settings.sendAppointmentEmails;
  if (group === 'reminder') return settings.sendReminderEmails;
  if (group === 'storage') return settings.sendStorageEndEmails;
  if (group === 'receipt') return settings.sendItemisedReceipts;
  return true;
}

/**
 * Queues an email (or saves a text). Called inside the scope of the event that caused it, so the
 * email exists only if the event was saved. Nothing is sent here. False: already queued once.
 */
export async function deliver(s: Scope, message: Message): Promise<boolean> {
  if (message.dedupeKey) {
    const seen = await s.db.$count(brssOutbox, and(s.where(brssOutbox, 'include'), eq(brssOutbox.dedupeKey, message.dedupeKey)));
    if (seen > 0) return false;
  }
  const settings = await loadSettings(s);
  const to = (message.to ?? '').trim();
  let status: OutboxStatus = 'scheduled';
  let note: string | null = null;
  if (message.channel === 'sms') [status, note] = ['logged', 'Texts are not sent yet: saved here only.'];
  else if (!switchedOn(settings, message.group)) [status, note] = ['skipped', 'Switched off in Settings.'];
  else if (!EMAIL_SHAPE.test(to)) [status, note] = ['held', to ? `“${to}” is not an email address.` : 'No email address on the order.'];
  const sendAt = message.sendAt ?? new Date(Date.now() + settings.emailDelayMinutes * 60_000);
  await createRecord(s, outboxEntity, {
    channel: message.channel,
    template: message.template,
    toAddress: to,
    subject: message.subject,
    body: message.body,
    orderId: message.orderId ?? null,
    appointmentId: message.appointmentId ?? null,
    status,
    origin: message.group === 'custom' ? 'custom' : 'auto',
    sendAt: status === 'scheduled' ? sendAt : null,
    dedupeKey: message.dedupeKey ?? null,
    note,
  });
  // A cancelled visit: its other emails still waiting are not sent.
  if (message.template === 'Appointment cancelled' && message.appointmentId) await skipWaiting(s, message.appointmentId, 'The visit was cancelled.', message.template);
  return true;
}

/** Skips the emails of a visit that are still waiting (not the one just queued). */
export async function skipWaiting(s: Scope, appointmentId: string, note: string, exceptTemplate?: string): Promise<void> {
  const rows = await s.db.select({ id: brssOutbox.id, template: brssOutbox.template }).from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.appointmentId, appointmentId), inArray(brssOutbox.status, ['scheduled', 'held'])));
  for (const row of rows) if (row.template !== exceptTemplate) await updateRecord(s, outboxEntity, row.id, { status: 'skipped', note, sendAt: null });
}

// ---- who gets it ------------------------------------------------------------------------------

export type Route = { ok: true; to: string; testCopy: boolean } | { ok: false; reason: string };

export function recipientFor(environment: Environment, settings: BrssSettings, customerAddress: string, env: NodeJS.ProcessEnv = process.env): Route {
  if (isDemoMode()) return { ok: false, reason: 'The demo site never sends email.' };
  if (environment === 'live' && env.BRSS_MAIL_CUSTOMERS?.trim() === 'on' && settings.emailCustomers) return { ok: true, to: customerAddress, testCopy: false };
  const inbox = settings.testInboxEmail.trim() || env.BRSS_MAIL_TEST_TO?.trim() || '';
  if (!EMAIL_SHAPE.test(inbox)) return { ok: false, reason: 'Customers are not emailed yet and no test inbox is set (Settings › Emails), so it was not sent.' };
  return { ok: true, to: inbox, testCopy: true };
}

/** What the Emails page says about where emails go here, now. */
export function sendingState(environment: Environment, settings: BrssSettings, env: NodeJS.ProcessEnv = process.env) {
  const channel = mailChannel();
  const route = recipientFor(environment, settings, 'customer@example.com', env);
  return {
    channel: channel?.name ?? null,
    from: mailFrom(env),
    customers: route.ok && !route.testCopy,
    testInbox: route.ok && route.testCopy ? route.to : null,
    reason: route.ok ? null : route.reason,
    serverAllowsCustomers: env.BRSS_MAIL_CUSTOMERS?.trim() === 'on',
  };
}

function testCopyOf(row: OutboxRow, environment: Environment) {
  const where = environment === 'sandbox' ? 'Test mode' : 'Live';
  return {
    subject: `[TEST] ${row.subject}`,
    text: `Test copy (${where}). Customers are not emailed yet; this would have gone to ${row.toAddress || '(no address)'}.\n\n${row.body}`,
  };
}

// ---- sending ----------------------------------------------------------------------------------

type Claim = { row: OutboxRow; to: string; testCopy: boolean } | null;

/**
 * Takes one due email for sending: checks it is still wanted, decides who gets it and marks it
 * "sending", in one short transaction. The send itself happens after, outside any transaction,
 * so a slow Microsoft 365 never holds the database. Returns null when there is nothing to send.
 */
async function claim(s: Scope, id: string, now: Date): Promise<Claim> {
  await takeLock(s, `brss-email:${id}`);
  const [row] = await s.db.select().from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.id, id))).limit(1);
  if (!row || row.status !== 'scheduled' || (row.sendAt && row.sendAt > now)) return null;
  // A reminder for a visit that moved, was cancelled or is done is no longer true.
  const reminder = row.dedupeKey?.match(/^reminder-(?:week|day):([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2})$/);
  if (reminder) {
    const [visit] = await s.db.select({ day: brssAppointments.day, status: brssAppointments.status }).from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.id, reminder[1]))).limit(1);
    if (!visit || visit.day !== reminder[2] || ['cancelled', 'no_show', 'completed'].includes(visit.status)) {
      await updateRecord(s, outboxEntity, id, { status: 'skipped', note: 'The visit changed, so this reminder was not sent.', sendAt: null });
      return null;
    }
  }
  const channel = mailChannel();
  if (!channel || !mailFrom()) {
    await updateRecord(s, outboxEntity, id, { status: 'held', note: 'Email is not set up on this server yet (BRSS_MAIL_PROVIDER, BRSS_MAIL_FROM).' });
    return null;
  }
  const route = recipientFor(s.ctx.environment, await loadSettings(s), row.toAddress);
  if (!route.ok) {
    await updateRecord(s, outboxEntity, id, { status: 'held', note: route.reason });
    return null;
  }
  const trackingId = row.trackingId ?? `brss-${row.id}`;
  const updated = await updateRecord(s, outboxEntity, id, { status: 'sending', sentTo: route.to, testCopy: route.testCopy, provider: channel.name, trackingId, note: null });
  return { row: updated, to: route.to, testCopy: route.testCopy };
}

async function sendClaimed(ctx: BusinessContext, permission: string, claimed: NonNullable<Claim>): Promise<OutboxStatus> {
  const { row } = claimed;
  const channel = mailChannel();
  const content = claimed.testCopy ? testCopyOf(row, ctx.environment) : { subject: row.subject, text: row.body };
  const result = channel
    ? await channel.send({ from: mailFrom(), to: claimed.to, subject: content.subject, text: content.text, trackingId: row.trackingId! }).catch((error: Error) => ({ ok: false as const, error: `Could not send: ${error.message}` }))
    : { ok: false as const, error: 'Email is not set up on this server.' };
  return withScope(ctx, permission, async (s) => {
    if (result.ok) {
      const sentAt = new Date();
      await updateRecord(s, outboxEntity, row.id, { status: 'sent', sentAt, messageId: result.messageId });
      // The visit's "Last reminder" (and the Reminders sent report).
      const reminder = row.dedupeKey?.match(/^reminder-(week|day):/);
      if (reminder && row.appointmentId) await updateRecord(s, appointmentEntity, row.appointmentId, { lastReminderType: reminder[1] === 'week' ? 'Email: in one week' : 'Email: tomorrow', lastReminderSentAt: sentAt });
      return 'sent';
    }
    await updateRecord(s, outboxEntity, row.id, { status: 'failed', note: result.error });
    return 'failed';
  });
}

/** Sends one email now, if it is due and still wanted. */
async function sendOne(ctx: BusinessContext, permission: string, id: string, now = new Date()): Promise<OutboxStatus | null> {
  const claimed = await withScope(ctx, permission, (s) => claim(s, id, now));
  return claimed ? sendClaimed(ctx, permission, claimed) : null;
}

/** The scheduled task: sends what is due, and marks long-unanswered sends "not confirmed". */
export async function sendDueEmails(ctx: BusinessContext, now: Date = new Date()): Promise<string> {
  const { due, stuck } = await withScope(ctx, P.ordersWrite, async (s) => {
    const due = await s.db.select({ id: brssOutbox.id }).from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.status, 'scheduled'), lte(brssOutbox.sendAt, now))).orderBy(asc(brssOutbox.sendAt)).limit(100);
    const stuck = await s.db.select({ id: brssOutbox.id }).from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.status, 'sending'), lte(brssOutbox.updatedAt, new Date(now.getTime() - STUCK_MINUTES * 60_000)))).limit(100);
    for (const row of stuck) await updateRecord(s, outboxEntity, row.id, { status: 'failed', note: 'Not confirmed: Microsoft 365 never answered. Check the Sent folder of the BRSS mailbox before sending it again.' });
    return { due, stuck };
  });
  let sent = 0;
  let failed = 0;
  for (const { id } of due) {
    const result = await sendOne(ctx, P.ordersWrite, id, now);
    if (result === 'sent') sent += 1;
    else if (result === 'failed') failed += 1;
  }
  return `due ${due.length}, sent ${sent}, failed ${failed}, not confirmed ${stuck.length}`;
}

/**
 * An email somebody is waiting for at the screen (a code, a password link, "your password was
 * changed"): sent at once, not after the managers' delay. What it says is a secret of the person it
 * is for, so with real customers the Emails page keeps only `storedBody`; on test data the text is
 * kept, because the people there are made up and testers without a mailbox read the code there.
 */
export async function sendPrivateEmail(ctx: BusinessContext, permission: string, email: { to: string; template: string; subject: string; body: string; storedBody: string }): Promise<OutboxStatus> {
  const test = ctx.environment === 'sandbox';
  const channel = mailChannel();
  const body = `${email.body}${SIGN_OFF}`;
  const row = await withScope(ctx, permission, async (s) => {
    const route: Route = channel && mailFrom() ? recipientFor(ctx.environment, await loadSettings(s), email.to) : { ok: false, reason: 'Email is not set up on this server yet (BRSS_MAIL_PROVIDER, BRSS_MAIL_FROM).' };
    const made = await createRecord(s, outboxEntity, {
      channel: 'email',
      template: email.template,
      toAddress: email.to,
      subject: email.subject,
      body: test ? body : email.storedBody,
      status: route.ok ? 'sending' : 'held',
      note: route.ok ? null : route.reason,
      sentTo: route.ok ? route.to : null,
      testCopy: route.ok && route.testCopy,
      provider: channel?.name ?? null,
    });
    return { made, route };
  });
  if (!row.route.ok || !channel) return 'held';
  const trackingId = `brss-${row.made.id}`;
  const content = row.route.testCopy ? testCopyOf({ ...row.made, body }, ctx.environment) : { subject: email.subject, text: body };
  const result = await channel.send({ from: mailFrom(), to: row.route.to, subject: content.subject, text: content.text, trackingId }).catch((error: Error) => ({ ok: false as const, error: `Could not send: ${error.message}` }));
  return withScope(ctx, permission, async (s) => {
    await updateRecord(s, outboxEntity, row.made.id, result.ok ? { status: 'sent', sentAt: new Date(), messageId: result.messageId, trackingId } : { status: 'failed', note: result.error, trackingId });
    return result.ok ? 'sent' : 'failed';
  });
}

/** Tells the managers something that cannot wait (a late change, a new request). Address: Settings › Emails. */
export async function alertManagers(s: Scope, subject: string, body: string, links: { orderId?: string | null; appointmentId?: string | null } = {}): Promise<void> {
  const { managerAlertEmail } = await loadSettings(s);
  if (!EMAIL_SHAPE.test(managerAlertEmail.trim())) return;
  await deliver(s, { channel: 'email', template: 'Manager alert', to: managerAlertEmail, subject, body, sendAt: new Date(), ...links });
}

// ---- what managers do -------------------------------------------------------------------------

async function findEmail(s: Scope, id: string): Promise<OutboxRow> {
  const [row] = await s.db.select().from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.id, id))).limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

const WAITING: OutboxStatus[] = ['scheduled', 'held', 'failed'];

/** Stops an email that has not gone yet. */
export function skipEmail(ctx: BusinessContext, id: string): Promise<void> {
  return withScope(ctx, P.ordersWrite, async (s) => {
    await takeLock(s, `brss-email:${id}`);
    const row = await findEmail(s, id);
    if (!WAITING.includes(row.status)) throw new ValidationError(row.status === 'skipped' ? 'It is already skipped.' : 'It has already gone (or is going): it cannot be skipped.');
    await updateRecord(s, outboxEntity, id, { status: 'skipped', sendAt: null, note: `Skipped by ${ctx.actor.name}.` });
  });
}

/** Changes an email that has not gone yet (address, subject, text, when). */
export function editEmail(ctx: BusinessContext, id: string, input: { to: string; subject: string; body: string; sendAt?: Date | null }): Promise<void> {
  return withScope(ctx, P.ordersWrite, async (s) => {
    await takeLock(s, `brss-email:${id}`);
    const row = await findEmail(s, id);
    if (!WAITING.includes(row.status)) throw new ValidationError('It has already gone (or is going): it cannot be changed. Write a new email instead.');
    const fields = checkEmail(input);
    await updateRecord(s, outboxEntity, id, { ...fields, ...(row.status === 'scheduled' && input.sendAt ? { sendAt: input.sendAt } : {}) });
  });
}

function checkEmail(input: { to: string; subject: string; body: string }) {
  const to = input.to.trim();
  if (!EMAIL_SHAPE.test(to)) throw new ValidationError('Enter the customer’s email address.');
  if (!input.subject.trim()) throw new ValidationError('Enter a subject.');
  if (!input.body.trim()) throw new ValidationError('Write the email.');
  if (input.subject.length > 300 || input.body.length > 20_000) throw new ValidationError('That email is too long.');
  return { toAddress: to, subject: input.subject.trim(), body: input.body.replace(/\r\n/g, '\n').trim() };
}

/** Sends a waiting email at once (also a held or failed one, once the problem is fixed). */
export async function sendEmailNow(ctx: BusinessContext, id: string): Promise<OutboxStatus> {
  await withScope(ctx, P.ordersWrite, async (s) => {
    await takeLock(s, `brss-email:${id}`);
    const row = await findEmail(s, id);
    if (!WAITING.includes(row.status)) throw new ValidationError(row.status === 'sent' ? 'It has already been sent: use Send again for another copy.' : 'It cannot be sent from here.');
    if (row.channel === 'sms') throw new ValidationError('Texts are not sent yet.');
    await updateRecord(s, outboxEntity, id, { status: 'scheduled', sendAt: new Date(), note: null });
  });
  const result = await sendOne(ctx, P.ordersWrite, id);
  return result ?? (await withScope(ctx, P.ordersRead, async (s) => (await findEmail(s, id)).status));
}

/** A new email written by a manager: sent at once, or at a time they choose. */
export async function composeEmail(ctx: BusinessContext, input: { to: string; subject: string; body: string; orderId?: string | null; sendAt?: Date | null }): Promise<{ id: string; status: OutboxStatus }> {
  const id = await withScope(ctx, P.ordersWrite, async (s) => {
    const fields = checkEmail(input);
    const later = input.sendAt && input.sendAt.getTime() > Date.now() + 60_000 ? input.sendAt : null;
    const row = await createRecord(s, outboxEntity, { channel: 'email', template: 'Written by a manager', ...fields, orderId: input.orderId ?? null, appointmentId: null, status: 'scheduled', origin: 'custom', sendAt: later ?? new Date(), dedupeKey: null, note: null });
    return { id: row.id, later: Boolean(later) };
  });
  if (id.later) return { id: id.id, status: 'scheduled' };
  return { id: id.id, status: (await sendOne(ctx, P.ordersWrite, id.id)) ?? (await withScope(ctx, P.ordersRead, async (s) => (await findEmail(s, id.id)).status)) };
}

/** Another copy of an email that went (or failed), as a new email sent at once. */
export async function sendAgain(ctx: BusinessContext, id: string): Promise<{ id: string; status: OutboxStatus }> {
  const row = await withScope(ctx, P.ordersRead, (s) => findEmail(s, id));
  if (row.channel === 'sms') throw new ValidationError('Texts are not sent yet.');
  return composeEmail(ctx, { to: row.toAddress, subject: row.subject, body: row.body, orderId: row.orderId });
}

type VisitInfo = { type: AppointmentType; day: string | null; timeWindow: string | null; building?: string | null; contactName?: string | null };
const when = (v: VisitInfo) => `${v.day ? formatLongDay(v.day) : 'a date to be set'}${v.timeWindow ? `, ${v.timeWindow}` : ''}`;
const hello = (name?: string | null) => `Hi${name ? ` ${name.split(' ')[0]}` : ''},`;

const typeOf = (v: VisitInfo) => APPOINTMENT_TYPE_LABELS[v.type].toLowerCase();

/** The email texts. Subjects follow the Salesforce emails they replace (docs/brss/emails.md). */
export const templates = {
  orderReceived: (orderNumber: string, contactName: string | null, lines: { description: string; totalCents: number }[], totalCents: number) => ({
    group: 'appointment' as EmailGroup,
    template: 'Order received',
    subject: `We received your BRSS order ${orderNumber}`,
    body: `${hello(contactName)}\n\nThank you for your order ${orderNumber}.${lines.length ? ` Here is what we have:\n\n${lines.map((l) => `${l.description}: ${money(l.totalCents)}`).join('\n')}\n\nTotal: ${money(totalCents)}` : ''}\n\nWe will email you again when each visit is confirmed.${SIGN_OFF}`,
  }),
  appointmentConfirmed: (v: VisitInfo, orderNumber: string) => ({
    group: 'appointment' as EmailGroup,
    template: 'Appointment confirmed',
    subject: `Your BRSS ${typeOf(v)} is confirmed: ${when(v)}`,
    body: `${hello(v.contactName)}\n\nYour ${typeOf(v)} for order ${orderNumber} is confirmed for ${when(v)}${v.building ? ` at ${v.building}` : ''}. Our crew arrives inside that two-hour window.${SIGN_OFF}`,
  }),
  appointmentBooked: (v: VisitInfo, orderNumber: string) => ({
    group: 'appointment' as EmailGroup,
    template: 'Appointment booked',
    subject: `We received your BRSS ${typeOf(v)} request: ${when(v)}`,
    body: `${hello(v.contactName)}\n\nWe have your ${typeOf(v)} request for order ${orderNumber}: ${when(v)}${v.building ? ` at ${v.building}` : ''}. We will confirm it shortly.${SIGN_OFF}`,
  }),
  /** `charged`: the fee is already paid (changed by the customer on the website). */
  appointmentMoved: (v: VisitInfo, orderNumber: string, feeCents: number, charged = false) => ({
    group: 'appointment' as EmailGroup,
    template: 'Appointment rescheduled',
    subject: `Your BRSS ${typeOf(v)} moved to ${when(v)}`,
    body: `${hello(v.contactName)}\n\nYour ${typeOf(v)} for order ${orderNumber} is now ${when(v)}.${feeCents > 0 ? ` Because the change was made inside 48 hours, a late reschedule fee of ${money(feeCents)} plus tax was ${charged ? 'charged to your card' : 'added to your order'}.` : ''}${SIGN_OFF}`,
  }),
  appointmentCancelled: (v: VisitInfo, orderNumber: string, feeCents: number, charged = false) => ({
    group: 'appointment' as EmailGroup,
    template: 'Appointment cancelled',
    subject: `Your BRSS ${typeOf(v)} on ${when(v)} was cancelled`,
    body: `${hello(v.contactName)}\n\nYour ${typeOf(v)} for order ${orderNumber} on ${when(v)} was cancelled.${feeCents > 0 ? ` Because it was cancelled inside 48 hours, a late cancellation fee of ${money(feeCents)} plus tax was ${charged ? 'charged to your card' : 'added to your order'}.` : ''}${SIGN_OFF}`,
  }),
  noShow: (v: VisitInfo, orderNumber: string, feeCents: number) => ({
    group: 'appointment' as EmailGroup,
    template: 'Missed appointment',
    subject: `We missed you: BRSS ${typeOf(v)} on ${when(v)}`,
    body: `${hello(v.contactName)}\n\nOur crew came for your ${typeOf(v)} (order ${orderNumber}) on ${when(v)} and could not reach you.${feeCents > 0 ? ` A missed-appointment fee of ${money(feeCents)} plus tax was added to your order.` : ''} Please call us to rebook.${SIGN_OFF}`,
  }),
  reminderWeek: (v: VisitInfo, orderNumber: string) => ({
    group: 'reminder' as EmailGroup,
    template: 'Reminder: in one week',
    subject: `In one week: your BRSS ${typeOf(v)}, ${when(v)}`,
    body: `${hello(v.contactName)}\n\nA reminder that your ${typeOf(v)} for order ${orderNumber} is in one week: ${when(v)}${v.building ? ` at ${v.building}` : ''}. If you need to change it, please do so more than 48 hours before, to avoid a late fee.${SIGN_OFF}`,
  }),
  reminderDay: (v: VisitInfo, orderNumber: string) => ({
    group: 'reminder' as EmailGroup,
    template: v.type === 'pickup' ? 'Reminder: pickup in 24 hours' : 'Reminder: tomorrow',
    subject: v.type === 'pickup' ? 'Your BRSS Pickup is less than 24 hours away!' : `Tomorrow: your BRSS ${typeOf(v)}, ${when(v)}`,
    body: `${hello(v.contactName)}\n\nYour ${typeOf(v)} for order ${orderNumber} is tomorrow: ${when(v)}${v.building ? ` at ${v.building}` : ''}.${v.type === 'pickup' ? ' Please have everything packed, closed and labelled before the crew arrives.' : ' Please be there inside that window.'}${SIGN_OFF}`,
  }),
  receipt: (orderNumber: string, lines: { description: string; totalCents: number }[], amountText: string, method: string) => ({
    group: 'receipt' as EmailGroup,
    template: 'Receipt',
    subject: `Your receipt for order ${orderNumber}`,
    body: `Thank you. Here is your receipt for order ${orderNumber}.\n\n${lines.map((l) => `${l.description}: ${money(l.totalCents)}`).join('\n')}\n\n${amountText}\n\nPaid by: ${method}${SIGN_OFF}`,
  }),
  storageEnding: (orderNumber: string, endDay: string, final: boolean, contactName?: string | null) => ({
    group: 'storage' as EmailGroup,
    template: final ? 'Storage ends: final warning' : 'Storage ends: notice',
    subject: final ? 'BRSS Reminder: 2 Days Left to Schedule Your Delivery' : 'BRSS Reminder: 2 Weeks Left to Schedule Your Delivery',
    body: `${hello(contactName)}\n\nThe storage on order ${orderNumber} ends on ${formatLongDay(endDay)}. Please schedule your delivery, or contact us to extend your storage.${final ? ' After that date, overdue storage fees may apply.' : ''}${SIGN_OFF}`,
  }),
};

/** The Emails page's filters. */
export const EMAIL_FILTERS = {
  all: { label: 'All', statuses: null, channel: null },
  waiting: { label: 'Waiting to go', statuses: ['scheduled', 'sending'], channel: 'email' },
  attention: { label: 'Needs a look', statuses: ['held', 'failed'], channel: 'email' },
  sent: { label: 'Sent', statuses: ['sent'], channel: 'email' },
  skipped: { label: 'Skipped', statuses: ['skipped'], channel: 'email' },
  texts: { label: 'Texts', statuses: null, channel: 'sms' },
} as const satisfies Record<string, { label: string; statuses: OutboxStatus[] | null; channel: 'email' | 'sms' | null }>;
export type EmailFilter = keyof typeof EMAIL_FILTERS;

export function listOutbox(ctx: BusinessContext, input: { page: number; orderId?: string; filter?: string }) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const filter = EMAIL_FILTERS[(input.filter ?? 'all') as EmailFilter] ?? EMAIL_FILTERS.all;
    const where = and(s.where(brssOutbox), input.orderId ? eq(brssOutbox.orderId, input.orderId) : undefined, filter.statuses ? inArray(brssOutbox.status, [...filter.statuses]) : undefined, filter.channel ? eq(brssOutbox.channel, filter.channel) : undefined);
    const rows = await s.db.select().from(brssOutbox).where(where).orderBy(desc(brssOutbox.createdAt)).limit(PAGE_SIZE).offset((input.page - 1) * PAGE_SIZE);
    const total = await s.db.$count(brssOutbox, where);
    const grouped = await s.db
      .select({ status: brssOutbox.status, channel: brssOutbox.channel, n: sql<number>`count(*)::int` })
      .from(brssOutbox)
      .where(and(s.where(brssOutbox), input.orderId ? eq(brssOutbox.orderId, input.orderId) : undefined))
      .groupBy(brssOutbox.status, brssOutbox.channel);
    const counts = Object.fromEntries(
      Object.entries(EMAIL_FILTERS).map(([key, f]) => [key, grouped.filter((g) => (!f.channel || g.channel === f.channel) && (!f.statuses || (f.statuses as readonly string[]).includes(g.status))).reduce((n, g) => n + g.n, 0)]),
    ) as Record<EmailFilter, number>;
    return { rows, total, counts };
  });
}

/** Where emails go here, now: for the banner on the Emails page. */
export function emailsOverview(ctx: BusinessContext) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const settings = await loadSettings(s);
    return { ...sendingState(ctx.environment, settings), delayMinutes: settings.emailDelayMinutes };
  });
}

/** What a new email to an order's customer starts with. */
export function composeDefaults(ctx: BusinessContext, orderId: string | null) {
  return withScope(ctx, P.ordersWrite, async (s) => {
    if (!orderId) return { to: '', orderNumber: null as string | null, orderId: null as string | null, body: `Hi,\n\n${SIGN_OFF.trim()}` };
    const [row] = await s.db
      .select({ id: brssOrders.id, orderNumber: brssOrders.orderNumber, email: customers.email, firstName: customers.firstName })
      .from(brssOrders)
      .leftJoin(customers, eq(customers.id, brssOrders.customerId))
      .where(and(s.where(brssOrders), eq(brssOrders.id, orderId)))
      .limit(1);
    if (!row) throw new NotFoundError();
    return { to: row.email ?? '', orderNumber: row.orderNumber, orderId: row.id, body: `${hello(row.firstName)}\n\n\n${SIGN_OFF.trim()}` };
  });
}

export function getOutboxMessage(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const [row] = await s.db.select().from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.id, id))).limit(1);
    return row ?? null;
  });
}
