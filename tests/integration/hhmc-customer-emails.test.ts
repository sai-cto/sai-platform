/**
 * Estimate and invoice emails sent by a manager (services/email/compose.ts), through a FAKE mail
 * channel: nothing leaves the machine. Covers: nothing sends without a click, the preview and
 * its PDFs, the history, Resend, failures, the Test mode redirect and the Live switch.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { withScope } from '@/core/db/scope';
import { updateModuleSettings } from '@/core/modules/config';
import { consoleEmailChannel, setEmailChannel, type NotificationChannel } from '@/core/notifications/notifications';
import { readFile } from '@/core/files/files';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '@/modules/hhmc/permissions';
import { hhmcAutomationQueue, hhmcInvoices } from '@/modules/hhmc/schema';
import { processDueAutomationsInScope } from '@/modules/hhmc/services/automations';
import { setActualTime, jobDaysOf } from '@/modules/hhmc/services/booking';
import { sendEstimate } from '@/modules/hhmc/services/estimates';
import { saveScopeOfWork, SCOPE_OF_WORK_MAX } from '@/modules/hhmc/services/jobs';
import { createInvoice } from '@/modules/hhmc/services/invoices';
import { fakeMailChannel, setMailChannel } from '@/modules/hhmc/services/email/channel';

import {
  customerEmailsFor,
  draftAttachment,
  emailDraft,
  loadCustomerEmail,
  refreshEmailStatuses,
  sendCustomerEmail,
  sendingRule,
  type SendInput,
} from '@/modules/hhmc/services/email/compose';
import { USERS, ctxFor } from './helpers';
import { bookedJob, dayFromNow, newJob, signedJob } from './hhmc-helpers';

const tech = () => ctxFor(USERS.tech, 'hhmc');
let mail = fakeMailChannel();
let legacy: string[] = [];
const recorder: NotificationChannel = { name: 'recorder', async send(m) { legacy.push(m.recipient); return { ok: true }; } };
const saved = { ...process.env };

beforeAll(async () => {
  await updateModuleSettings(await tech(), { liveCustomerEmails: true, automaticCustomerEmails: false });
});
afterAll(async () => {
  await updateModuleSettings(await tech(), { liveCustomerEmails: false });
  setMailChannel(null);
});
beforeEach(() => {
  mail = fakeMailChannel();
  setMailChannel(mail);
  legacy = [];
  setEmailChannel(recorder);
  delete process.env.EMAIL_ALLOWED_RECIPIENTS;
  delete process.env.PILOT_MODE;
  delete process.env.DEMO_MODE;
  delete process.env.HHMC_TEST_EMAIL_TO;
});
afterEach(() => {
  setEmailChannel(consoleEmailChannel);
  for (const key of ['EMAIL_ALLOWED_RECIPIENTS', 'PILOT_MODE', 'DEMO_MODE', 'HHMC_TEST_EMAIL_TO'])
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
});

const manager = (env: 'live' | 'sandbox' = 'live') => ctxFor(USERS.hhmcAdmin, 'hhmc', env);

async function input(ctx: BusinessContext, kind: 'estimate' | 'invoice' | 'booking', id: string, patch: Partial<SendInput> = {}): Promise<SendInput> {
  const d = await emailDraft(ctx, kind, id);
  return { kind, recordId: id, to: d.to, cc: d.cc, subject: d.subject, body: d.body, attemptKey: randomUUID(), confirmed: true, ...patch };
}

async function invoicedJob(ctx: BusinessContext) {
  const { job, estimate } = await bookedJob(ctx);
  const days = await withScope(ctx, P.jobsRead, (s) => jobDaysOf(s, job.id));
  await setActualTime(ctx, job.id, days[0].id, '2');
  const invoice = await createInvoice(ctx, job.id);
  return { job, estimate, invoice };
}

const isPdf = (bytes: Uint8Array) => Buffer.from(bytes.slice(0, 5)).toString() === '%PDF-';
const pdfText = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
/** Text drawn in our PDFs is hex-encoded WinAnsi: look for it that way. */
const hexOf = (text: string) => Buffer.from(text, 'latin1').toString('hex');

describe('nothing is sent without a click', () => {
  it('making an estimate, signing it, booking and invoicing email no customer, and queue nothing', async () => {
    const ctx = await manager();
    const { job, estimate } = await bookedJob(ctx);
    const days = await withScope(ctx, P.jobsRead, (s) => jobDaysOf(s, job.id));
    await setActualTime(ctx, job.id, days[0].id, '2');
    await createInvoice(ctx, job.id);
    expect(mail.sent).toHaveLength(0);
    expect(legacy).toHaveLength(0);
    const queued = await withScope(ctx, P.jobsRead, (s) => s.db.select().from(hhmcAutomationQueue).where(and(s.where(hhmcAutomationQueue), eq(hhmcAutomationQueue.jobId, job.id))));
    expect(queued).toHaveLength(0);
    expect(await customerEmailsFor(ctx, { jobId: job.id })).toEqual([]);
    expect(estimate.status).toBe('sent');
  });

  it('the scheduler cancels anything left in the queue instead of sending it', async () => {
    const ctx = await manager();
    const job = await newJob(ctx);
    // A row queued while automatic emails were on (or by an old version).
    const { automationRuleEntity, queueEntity } = await import('@/modules/hhmc/entities');
    void automationRuleEntity;
    const { createRecord } = await import('@/core/records/records');
    const { hhmcAutomationRules } = await import('@/modules/hhmc/schema');
    const row = await withScope(ctx, P.jobsWrite, async (s) => {
      const [rule] = await s.db.select().from(hhmcAutomationRules).where(and(s.where(hhmcAutomationRules), eq(hhmcAutomationRules.trigger, 'job_booked'))).limit(1);
      return createRecord(s, queueEntity, { ruleId: rule.id, jobId: job.id, recipient: 'someone@example.com', dueAt: new Date(Date.now() - 1000), status: 'queued' });
    });
    const sys = await tech();
    await withScope({ ...sys, business: ctx.business }, 'hhmc.automations.run', (s) => processDueAutomationsInScope(s, new Date()));
    const [after] = await withScope(ctx, P.jobsRead, (s) => s.db.select().from(hhmcAutomationQueue).where(eq(hhmcAutomationQueue.id, row.id)));
    expect(after.status).toBe('cancelled');
    expect(after.cancelledReason).toMatch(/switched off/);
    expect(legacy).toHaveLength(0);
  });

  it('Send needs the confirmation step', async () => {
    const ctx = await manager();
    const { estimate } = await signedJob(ctx);
    await expect(sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id, { confirmed: false }))).rejects.toThrow(/Confirm/);
    expect(mail.sent).toHaveLength(0);
  });
});

describe('the estimate preview', () => {
  it('fills To, subject and body from the template, with the customer link and two PDFs', async () => {
    const ctx = await manager();
    const job = await newJob(ctx);
    const estimate = await sendEstimate(ctx, job.id);
    const d = await emailDraft(ctx, 'estimate', estimate.id);
    expect(d.to).toBe(estimate.snapshot.customerEmail);
    expect(d.cc).toBe('');
    expect(d.subject).toMatch(/Hired Hands estimate/);
    expect(d.body).toMatch(/^Hi \S+,/);
    expect(d.link).toMatch(/\/e\/\d+-[A-Za-z0-9]{10}$/);
    expect(d.body).toContain(d.link!);
    expect(d.rule).toEqual({ mode: 'live' });
    expect(d.attachments.map((a) => a.which)).toContain('estimate');

    const pdf = await draftAttachment(ctx, 'estimate', estimate.id, 'estimate');
    expect(pdf.contentType).toBe('application/pdf');
    expect(isPdf(pdf.bytes)).toBe(true);
    expect(pdf.filename).toBe(`Estimate-${estimate.estimateNumber}-v1.pdf`);
    const text = pdfText(pdf.bytes);
    expect(text).toContain('/MediaBox [0 0 612 792]'); // US Letter
    expect(text).toContain(hexOf(estimate.estimateNumber));
    expect(text).toContain(hexOf('Deposit to hold your date'));
    expect(mail.sent).toHaveLength(0); // previewing sends nothing
  });

  it('sends what the manager edited, with the PDFs attached, and logs it', async () => {
    const ctx = await manager();
    const { estimate, job } = await signedJob(ctx);
    const { email } = await sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id, { to: 'Customer.Two@Example.com', cc: 'office@example.com', subject: 'Edited subject', body: 'Edited body' }));
    expect(mail.sent).toHaveLength(1);
    const m = mail.sent[0];
    expect(m.from).toBe('hiredhands@studentagencies.com');
    expect(m.to).toEqual(['customer.two@example.com']);
    expect(m.cc).toEqual(['office@example.com']);
    expect(m.subject).toBe('Edited subject');
    expect(m.html).toContain('Edited body');
    expect(m.attachments[0].filename).toMatch(/^Estimate-.*\.pdf$/);
    expect(isPdf(m.attachments[0].bytes)).toBe(true);
    expect(m.trackingId).toBe(email.id);

    // History: who, when, recipients, subject, type, status; the exact attachments are stored.
    const [row] = (await customerEmailsFor(ctx, { jobId: job.id }))!;
    expect(row).toMatchObject({ id: email.id, kind: 'estimate', status: 'sent', subject: 'Edited subject', toAddresses: ['customer.two@example.com'], ccAddresses: ['office@example.com'], sentByName: ctx.actor.name, testMode: false, provider: 'fake' });
    expect(row.sentAt).toBeInstanceOf(Date);
    expect(row.providerMessageId).toContain(email.id);
    expect((await customerEmailsFor(ctx, { customerId: job.customerId }))!.map((r) => r.id)).toContain(email.id);
    const view = await loadCustomerEmail(ctx, email.id);
    expect(view.email.body).toBe('Edited body');
    const stored = await withScope(ctx, 'files.read', (s) => readFile(s, view.email.attachments[0].fileId!));
    expect(Buffer.from(stored.bytes).equals(Buffer.from(m.attachments[0].bytes))).toBe(true);
  });

  it('a double click sends once', async () => {
    const ctx = await manager();
    const { estimate } = await signedJob(ctx);
    const i = await input(ctx, 'estimate', estimate.id);
    const first = await sendCustomerEmail(ctx, i);
    const second = await sendCustomerEmail(ctx, i);
    expect(second.alreadySent).toBe(true);
    expect(second.email.id).toBe(first.email.id);
    expect(mail.sent).toHaveLength(1);
  });

  it('refuses bad addresses, a void estimate, and staff without permission', async () => {
    const ctx = await manager();
    const { estimate } = await signedJob(ctx);
    await expect(sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id, { to: 'not-an-address' }))).rejects.toThrow(/not an email address/);
    await expect(sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id, { to: '' }))).rejects.toThrow(/To/);
    const staff = await ctxFor(USERS.hhmcStaff, 'hhmc');
    if (!staff.permissions.has('notifications.write')) {
      await expect(sendCustomerEmail(staff, await input(ctx, 'estimate', estimate.id))).rejects.toThrow();
    }
    expect(mail.sent).toHaveLength(0);
  });
});

describe('resend', () => {
  it('starts from the earlier email and sends a new one, linked to it', async () => {
    const ctx = await manager();
    const { estimate, job } = await signedJob(ctx);
    const { email: first } = await sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id, { cc: 'cc@example.com', subject: 'First try' }));
    const again = await emailDraft(ctx, 'estimate', estimate.id, { resendOf: first.id });
    expect(again.resendOfId).toBe(first.id);
    expect(again.subject).toBe('First try');
    expect(again.cc).toBe('cc@example.com');
    const { email: second } = await sendCustomerEmail(ctx, { kind: 'estimate', recordId: estimate.id, to: again.to, cc: again.cc, subject: again.subject, body: again.body, attemptKey: randomUUID(), confirmed: true, resendOfId: first.id });
    expect(second.resendOfId).toBe(first.id);
    expect(mail.sent).toHaveLength(2);
    expect((await customerEmailsFor(ctx, { jobId: job.id }))!.map((r) => r.id)).toEqual([second.id, first.id]);
  });
});

describe('failures', () => {
  it('a refused send is recorded as failed with the reason, never as sent', async () => {
    const ctx = await manager();
    const { estimate, job } = await signedJob(ctx);
    mail.failWith = 'Microsoft 365 answered 403 (ErrorAccessDenied: Access is denied.). Nothing was sent.';
    await expect(sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id))).rejects.toThrow(/Not sent: Microsoft 365 answered 403/);
    const [row] = (await customerEmailsFor(ctx, { jobId: job.id }))!;
    expect(row.status).toBe('failed');
    expect(row.sentAt).toBeNull();
    expect(row.error).toMatch(/ErrorAccessDenied/);
  });

  it('with no mail provider, Send explains and records nothing', async () => {
    const ctx = await manager();
    const { estimate, job } = await signedJob(ctx);
    setMailChannel(null);
    expect((await emailDraft(ctx, 'estimate', estimate.id)).rule).toMatchObject({ mode: 'blocked' });
    await expect(sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id))).rejects.toThrow(/not set up/);
    expect(await customerEmailsFor(ctx, { jobId: job.id })).toEqual([]);
  });

  it('a bounce reported later shows as bounced', async () => {
    const ctx = await manager();
    const { estimate, job } = await signedJob(ctx);
    const { email } = await sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id));
    mail.reports.set(email.id, { status: 'bounced', detail: 'Recipient address rejected' });
    expect((await refreshEmailStatuses(ctx, { jobId: job.id })).bounced).toBe(1);
    const [row] = (await customerEmailsFor(ctx, { jobId: job.id }))!;
    expect(row.status).toBe('bounced');
    expect(row.error).toBe('Recipient address rejected');
  });
});

describe('Test mode and Live', () => {
  it('Test mode sends to the addresses typed (no redirect), labelled [TEST]', async () => {
    const ctx = await manager('sandbox');
    const { estimate } = await signedJob(ctx);
    delete process.env.HHMC_TEST_EMAIL_TO;
    expect((await emailDraft(ctx, 'estimate', estimate.id)).rule).toEqual({ mode: 'test' });
    const { email } = await sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id, { to: 'real.customer@example.com', cc: 'boss@example.com', subject: 'Your estimate' }));
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toEqual(['real.customer@example.com']);
    expect(mail.sent[0].cc).toEqual(['boss@example.com']);
    expect(mail.sent[0].from).toBe('hiredhands@studentagencies.com');
    expect(mail.sent[0].subject).toBe('[TEST] Your estimate');
    expect(mail.sent[0].html).toContain('practice only');
    expect(email).toMatchObject({ testMode: true, toAddresses: ['real.customer@example.com'], ccAddresses: ['boss@example.com'] });
  });

  it('nothing is sent until a manager confirms', async () => {
    const ctx = await manager('sandbox');
    const { estimate } = await signedJob(ctx);
    await expect(sendCustomerEmail(ctx, { ...(await input(ctx, 'estimate', estimate.id)), confirmed: false })).rejects.toThrow(/Confirm/);
    expect(mail.sent).toHaveLength(0);
  });

  it('Live refuses to send while "Email customers from Live" is off', async () => {
    const ctx = await manager();
    const { estimate } = await signedJob(ctx);
    await updateModuleSettings(await tech(), { liveCustomerEmails: false });
    try {
      await expect(sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id))).rejects.toThrow(/switched off/);
    } finally {
      await updateModuleSettings(await tech(), { liveCustomerEmails: true });
    }
    expect(mail.sent).toHaveLength(0);
  });

  it("the server's allow-list (for automatic emails) does not stop a manager's email to a customer", async () => {
    const ctx = await manager();
    const { estimate } = await signedJob(ctx);
    process.env.EMAIL_ALLOWED_RECIPIENTS = 'ok@example.com';
    await sendCustomerEmail(ctx, await input(ctx, 'estimate', estimate.id, { to: 'someone@example.com' }));
    expect(mail.sent.map((m) => m.to)).toEqual([['someone@example.com']]);
  });

  it('the pilot site (AWS) sends from Live and Test like everywhere else', async () => {
    process.env.PILOT_MODE = 'true';
    const live = await manager();
    const { estimate } = await signedJob(live);
    await sendCustomerEmail(live, await input(live, 'estimate', estimate.id, { to: 'real.customer@example.com' }));
    const test = await manager('sandbox');
    const { estimate: e2 } = await signedJob(test);
    await sendCustomerEmail(test, await input(test, 'estimate', e2.id, { to: 'other.customer@example.com' }));
    expect(mail.sent.map((m) => m.to)).toEqual([['real.customer@example.com'], ['other.customer@example.com']]);
    expect(mail.sent.map((m) => m.subject.startsWith('[TEST]'))).toEqual([false, true]);
  });

  it('the demo site never sends', async () => {
    process.env.DEMO_MODE = 'true';
    const ctx = await manager('sandbox');
    expect((await sendingRule(ctx)).mode).toBe('blocked');
  });
});

describe('invoice email', () => {
  it('attaches the invoice PDF with the totals, puts the pay link in the body, and issues a draft', async () => {
    const ctx = await manager();
    const { invoice, job } = await invoicedJob(ctx);
    expect(invoice.status).toBe('draft');
    const d = await emailDraft(ctx, 'invoice', invoice.id);
    expect(d.link).toMatch(/\/i\/\d+-[A-Za-z0-9]{10}$/);
    expect(d.body).toContain(d.link!);
    expect(d.attachments.map((a) => a.which)).toEqual(['invoice']);
    const pdf = await draftAttachment(ctx, 'invoice', invoice.id, 'invoice');
    expect(isPdf(pdf.bytes)).toBe(true);
    for (const t of [invoice.invoiceNumber, 'Balance due', 'Deposit received']) expect(pdfText(pdf.bytes)).toContain(hexOf(t));

    const { email } = await sendCustomerEmail(ctx, await input(ctx, 'invoice', invoice.id));
    expect(email.kind).toBe('invoice');
    expect(mail.sent[0].attachments.map((a) => a.filename)).toEqual([`Invoice-${invoice.invoiceNumber}.pdf`]);
    const [after] = await withScope(ctx, P.invoicesRead, (s) => s.db.select().from(hhmcInvoices).where(eq(hhmcInvoices.id, invoice.id)));
    expect(after.status).toBe('sent');
    expect((await customerEmailsFor(ctx, { jobId: job.id }))![0].invoiceId).toBe(invoice.id);
  });

  it('a failed invoice email leaves a draft invoice a draft', async () => {
    const ctx = await manager();
    const { invoice } = await invoicedJob(ctx);
    mail.failWith = 'Could not reach Microsoft 365. Nothing was sent.';
    await expect(sendCustomerEmail(ctx, await input(ctx, 'invoice', invoice.id))).rejects.toThrow(/Not sent/);
    const [after] = await withScope(ctx, P.invoicesRead, (s) => s.db.select().from(hhmcInvoices).where(eq(hhmcInvoices.id, invoice.id)));
    expect(after.status).toBe('draft');
  });
});

describe('booking confirmation with calendar invites', () => {
  const jobOf = async (ctx: BusinessContext, id: string) => {
    const { hhmcJobs } = await import('@/modules/hhmc/schema');
    const [job] = await withScope(ctx, P.jobsRead, (s) => s.db.select().from(hhmcJobs).where(eq(hhmcJobs.id, id)));
    return job;
  };

  it('confirming a move sends nothing by itself', async () => {
    const ctx = await manager();
    const { job } = await bookedJob(ctx);
    expect(mail.sent).toHaveLength(0);
    expect(mail.calendarCalls).toHaveLength(0);
    expect((await jobOf(ctx, job.id)).calendarInvites).toEqual([]);
  });

  it('the preview lists one invite per move day and attaches the signed estimate', async () => {
    const ctx = await manager();
    const { job } = await bookedJob(ctx, undefined, [dayFromNow(501)]);
    const d = await emailDraft(ctx, 'booking', job.id);
    expect(d.invites).toHaveLength(2);
    expect(d.invites[0].label).toMatch(/AM|PM/);
    expect(d.attachments.map((a) => a.which)).toEqual(['estimate']);
    expect(d.subject).not.toBe('');
    await expect(emailDraft(ctx, 'booking', (await newJob(ctx)).id)).rejects.toThrow(/Confirm the move first/);
  });

  it('Send emails the confirmation and invites the customer from the mailbox calendar; Resend does not invite twice', async () => {
    const ctx = await manager();
    const { job } = await bookedJob(ctx);
    const { email } = await sendCustomerEmail(ctx, await input(ctx, 'booking', job.id, { to: 'mover@example.com' }));
    expect(email.kind).toBe('booking');
    expect(mail.sent).toHaveLength(1);
    expect(mail.calendarCalls.map((c) => c.action)).toEqual(['create']);
    const event = mail.calendarCalls[0].event!;
    expect(event.attendees).toEqual(['mover@example.com']);
    expect(event.timeZone).toBe('America/New_York');
    expect(event.start).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/);
    const invites = (await jobOf(ctx, job.id)).calendarInvites;
    expect(invites).toHaveLength(1);
    expect(invites[0]).toMatchObject({ eventId: 'fake-event-1', attendees: ['mover@example.com'], cancelled: false });

    await sendCustomerEmail(ctx, await input(ctx, 'booking', job.id, { to: 'mover@example.com' }));
    expect(mail.sent).toHaveLength(2);
    expect(mail.calendarCalls).toHaveLength(1); // nothing changed: no second invite
  });

  it('after a reschedule the manager sends the update; after a release, the cancellation', async () => {
    const ctx = await manager();
    const { job } = await bookedJob(ctx);
    await sendCustomerEmail(ctx, await input(ctx, 'booking', job.id, { to: 'mover@example.com' }));
    const { rescheduleJob, releaseBooking } = await import('@/modules/hhmc/services/booking');
    const { inviteState, sendCalendarChange } = await import('@/modules/hhmc/services/email/booking-invites');
    await rescheduleJob(ctx, job.id, { date: dayFromNow(560), allowNoTruck: true });
    const moved = await jobOf(ctx, job.id);
    const days = await withScope(ctx, P.jobsRead, (s) => jobDaysOf(s, job.id));
    expect(inviteState(moved, days).changes[0]).toMatch(/^Moved:/);
    expect(mail.calendarCalls).toHaveLength(1); // nothing sent by the reschedule itself

    const update = await sendCalendarChange(ctx, job.id, 'update', randomUUID());
    expect(update).toMatchObject({ kind: 'calendar', status: 'sent', toAddresses: ['mover@example.com'] });
    expect(mail.calendarCalls.map((c) => c.action)).toEqual(['create', 'update']);
    expect(inviteState(await jobOf(ctx, job.id), days).changes).toEqual([]);
    await expect(sendCalendarChange(ctx, job.id, 'update', randomUUID())).rejects.toThrow(/already matches/);

    await releaseBooking(ctx, job.id);
    expect(inviteState(await jobOf(ctx, job.id), days).shouldCancel).toBe(true);
    await sendCalendarChange(ctx, job.id, 'cancel', randomUUID());
    expect(mail.calendarCalls.map((c) => c.action)).toEqual(['create', 'update', 'cancel']);
    expect((await jobOf(ctx, job.id)).calendarInvites[0].cancelled).toBe(true);
  });

  it('Test mode invites the typed address, the invite marked [TEST]', async () => {
    const ctx = await manager('sandbox');
    const { job } = await bookedJob(ctx);
    await sendCustomerEmail(ctx, await input(ctx, 'booking', job.id, { to: 'real.customer@example.com' }));
    expect(mail.calendarCalls[0].event!.attendees).toEqual(['real.customer@example.com']);
    expect(mail.calendarCalls[0].event!.subject).toMatch(/^\[TEST\]/);
  });

  it('a failed invite is reported on the sent email, never hidden', async () => {
    const ctx = await manager();
    const { job } = await bookedJob(ctx);
    mail.calendarFailWith = 'Microsoft 365 answered 403 (ErrorAccessDenied)';
    const { email } = await sendCustomerEmail(ctx, await input(ctx, 'booking', job.id));
    expect(email.status).toBe('sent');
    expect(email.error).toMatch(/calendar invite was not.*ErrorAccessDenied/);
    expect((await jobOf(ctx, job.id)).calendarInvites).toEqual([]);
  });
});

describe('scope of work (Joe, Dec 2026)', () => {
  it('is saved under the quote, frozen into each estimate, and shown in the estimate email and its PDF', async () => {
    const ctx = await manager();
    const job = await newJob(ctx);
    await saveScopeOfWork(ctx, job.id, '  About 30 boxes and a piano.\r\nThird-floor walk-up.  ');
    const first = await sendEstimate(ctx, job.id);
    expect(first.snapshot.scopeOfWork).toBe('About 30 boxes and a piano.\nThird-floor walk-up.');

    const d = await emailDraft(ctx, 'estimate', first.id);
    expect(d.body).toContain('Scope of work:\nAbout 30 boxes and a piano.\nThird-floor walk-up.\n\n');
    expect(d.body).not.toContain('{{scopeOfWork}}');
    const pdf = pdfText((await draftAttachment(ctx, 'estimate', first.id, 'estimate')).bytes);
    expect(pdf).toContain(hexOf('About 30 boxes and a piano.'));

    // A later change is for the next estimate: this one keeps its words.
    await saveScopeOfWork(ctx, job.id, 'Two boxes.');
    expect((await emailDraft(ctx, 'estimate', first.id)).body).toContain('About 30 boxes and a piano.');
  });

  it('is optional: with none, the email has no scope of work part', async () => {
    const ctx = await manager();
    const job = await newJob(ctx);
    await saveScopeOfWork(ctx, job.id, '   ');
    const estimate = await sendEstimate(ctx, job.id);
    expect(estimate.snapshot.scopeOfWork).toBeNull();
    const d = await emailDraft(ctx, 'estimate', estimate.id);
    expect(d.body).not.toMatch(/Scope of work/);
    expect(d.body).not.toMatch(/\n\n\n/);
  });

  it('refuses text that is too long, and staff without write access', async () => {
    const ctx = await manager();
    const job = await newJob(ctx);
    await expect(saveScopeOfWork(ctx, job.id, 'x'.repeat(SCOPE_OF_WORK_MAX + 1))).rejects.toThrow(/under 8000 characters/);
    await expect(saveScopeOfWork(await ctxFor(USERS.executive, 'hhmc'), job.id, 'Boxes')).rejects.toThrow();
  });
});
