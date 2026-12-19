/**
 * BRSS customer emails (Part 3), against the real database with a FAKE mail channel: nothing is
 * ever emailed. What is checked:
 *   - automatic emails wait before they go; the scheduled task sends what is due
 *   - while customers are not switched on, every email goes to the test inbox, marked [TEST];
 *     a customer is emailed only in Live with BOTH the server's switch and the Settings switch on
 *   - no test inbox, no channel or the demo site: held, never sent
 *   - managers skip, change, send now, write and send again; crew can do none of it
 *   - reminders are queued once, and a reminder for a visit that moved is skipped
 *   - storage-end notices; a cancelled visit's waiting emails are skipped
 * Fake people only (example.com).
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withScope } from '@/core/db/scope';
import { ForbiddenError, ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { orderEntity } from '@/modules/brss/entities';
import { P } from '@/modules/brss/permissions';
import { addDays } from '@/modules/brss/rules';
import { brssAppointments, brssOutbox } from '@/modules/brss/schema';
import { cancelAppointment, createAppointment, rescheduleAppointment, setAppointmentStatus } from '@/modules/brss/services/appointments';
import { today } from '@/modules/brss/services/common';
import { fakeMailChannel, setMailChannelForTests } from '@/modules/brss/services/email/channel';
import { createOrder } from '@/modules/brss/services/orders';
import { composeEmail, editEmail, getOutboxMessage, listOutbox, recipientFor, sendAgain, sendDueEmails, sendEmailNow, skipEmail } from '@/modules/brss/services/outbox';
import { queueReminderEmails } from '@/modules/brss/services/reminders';
import { loadSettings, saveSettings } from '@/modules/brss/services/settings';
import { DEFAULT_SETTINGS } from '@/modules/brss/settings';
import { USERS, ctxFor } from './helpers';

const INBOX = 'brss.test.inbox@example.com';
const ENV_KEYS = ['BRSS_MAIL_CUSTOMERS', 'BRSS_MAIL_TEST_TO', 'BRSS_MAIL_FROM', 'DEMO_MODE'] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
let mail = fakeMailChannel();

const admin = () => ctxFor(USERS.brssAdmin, 'brss', 'sandbox');
const liveAdmin = () => ctxFor(USERS.brssAdmin, 'brss', 'live');
const crew = () => ctxFor(USERS.brssStaff, 'brss', 'live');

beforeAll(async () => {
  for (const ctx of [await admin(), await liveAdmin()]) await saveSettings(ctx, { testInboxEmail: INBOX, emailCustomers: false, emailDelayMinutes: 10 });
});
beforeEach(() => {
  mail = fakeMailChannel();
  setMailChannelForTests(mail);
  delete process.env.BRSS_MAIL_CUSTOMERS;
  delete process.env.BRSS_MAIL_TEST_TO;
  delete process.env.DEMO_MODE;
  process.env.BRSS_MAIL_FROM = 'brss@example.com';
});
afterEach(() => setMailChannelForTests(undefined));
afterAll(async () => {
  for (const key of ENV_KEYS)
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  for (const ctx of [await admin(), await liveAdmin()]) await saveSettings(ctx, { testInboxEmail: '', emailCustomers: false, emailDelayMinutes: DEFAULT_SETTINGS.emailDelayMinutes, sendReminderEmails: true, sendStorageEndEmails: true });
});

let counter = 0;
const tag = () => `${Date.now().toString(36)}e${(counter += 1)}`;
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

/**
 * Sends every email due by `at`. One run sends at most 100, oldest first (outbox.ts), and other test
 * files queue emails in the same Test mode data meanwhile, so this runs again while a run was full,
 * as the scheduled task would over its next runs.
 */
async function sendAllDue(ctx: BusinessContext, at: Date): Promise<string> {
  let result = '';
  for (let run = 0; run < 50; run += 1) {
    result = await sendDueEmails(ctx, at);
    if (!result.startsWith('due 100,')) break;
  }
  return result;
}

async function newOrder(ctx: BusinessContext) {
  const t = tag();
  const email = `brss.mail.${t}@example.com`;
  const order = await createOrder(ctx, { firstName: 'Mail', lastName: `Test${t}`, email, types: ['storage'], storageTermMonths: '4' });
  return { order, email };
}

const place = { region: 'North Campus', building: 'Risley', room: '1', timeWindow: '9 AM - 11 AM', override: true };

async function emailsOf(ctx: BusinessContext, orderId: string) {
  return withScope(ctx, P.ordersRead, (s) => s.db.select().from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.orderId, orderId))));
}

// ---- who gets it -------------------------------------------------------------------------------

describe('BRSS emails: who gets them', () => {
  const on = { ...DEFAULT_SETTINGS, testInboxEmail: INBOX, emailCustomers: true };
  const customer = 'someone@example.com';

  it('a customer only in Live, with the server switch AND the Settings switch on', () => {
    expect(recipientFor('live', on, customer, { BRSS_MAIL_CUSTOMERS: 'on' } as never)).toEqual({ ok: true, to: customer, testCopy: false });
    expect(recipientFor('live', on, customer, {} as never)).toEqual({ ok: true, to: INBOX, testCopy: true });
    expect(recipientFor('live', { ...on, emailCustomers: false }, customer, { BRSS_MAIL_CUSTOMERS: 'on' } as never)).toEqual({ ok: true, to: INBOX, testCopy: true });
    // Test mode never emails a customer, whatever is switched on.
    expect(recipientFor('sandbox', on, customer, { BRSS_MAIL_CUSTOMERS: 'on' } as never)).toEqual({ ok: true, to: INBOX, testCopy: true });
  });

  it('no test inbox, or the demo site: nobody', () => {
    expect(recipientFor('sandbox', { ...on, testInboxEmail: '' }, customer, {} as never)).toMatchObject({ ok: false });
    expect(recipientFor('sandbox', { ...on, testInboxEmail: '' }, customer, { BRSS_MAIL_TEST_TO: 'ops@example.com' } as never)).toEqual({ ok: true, to: 'ops@example.com', testCopy: true });
    process.env.DEMO_MODE = 'true';
    expect(recipientFor('live', on, customer, { BRSS_MAIL_CUSTOMERS: 'on' } as never)).toMatchObject({ ok: false, reason: expect.stringMatching(/demo/) });
  });
});

// ---- automatic emails --------------------------------------------------------------------------

describe('BRSS emails: automatic emails wait, then go to the test inbox', () => {
  it('a new order and a booking queue emails that go only once due, as [TEST] copies to the inbox', async () => {
    const ctx = await admin();
    const { order, email } = await newOrder(ctx);
    await createAppointment(ctx, order.id, { ...place, type: 'pickup', day: addDays(today(), 20) });
    const queued = await emailsOf(ctx, order.id);
    expect(queued.map((m) => m.template).sort()).toEqual(['Appointment booked', 'Order received']);
    expect(queued.every((m) => m.status === 'scheduled' && m.toAddress === email && m.sendAt! > later(9))).toBe(true);

    await sendDueEmails(ctx);
    expect(mail.sent.filter((m) => m.subject.includes(order.orderNumber))).toEqual([]);

    expect(await sendDueEmails(ctx, later(11))).toMatch(/sent [1-9]/);
    await sendAllDue(ctx, later(11));
    const went = await emailsOf(ctx, order.id);
    expect(went.every((m) => m.status === 'sent' && m.testCopy && m.sentTo === INBOX && m.sentAt && m.messageId)).toBe(true);
    const mine = mail.sent.filter((m) => m.text.includes(order.orderNumber));
    expect(mine).toHaveLength(2);
    expect(mine.every((m) => m.to === INBOX && m.from === 'brss@example.com' && m.subject.startsWith('[TEST] ') && m.text.includes(`would have gone to ${email}`))).toBe(true);
    expect(mail.sent.some((m) => m.to === email)).toBe(false);
  });

  it('Live emails the customer only once both switches are on', async () => {
    const live = await liveAdmin();
    const { order, email } = await newOrder(live);
    await sendAllDue(live, later(11));
    expect(mail.sent.find((m) => m.text.includes(order.orderNumber))?.to).toBe(INBOX);

    process.env.BRSS_MAIL_CUSTOMERS = 'on';
    await saveSettings(live, { emailCustomers: true });
    try {
      const second = await newOrder(live);
      await sendAllDue(live, later(11));
      const sent = mail.sent.find((m) => m.text.includes(second.order.orderNumber));
      expect(sent).toMatchObject({ to: second.email, subject: `We received your BRSS order ${second.order.orderNumber}` });
      expect((await emailsOf(live, second.order.id))[0]).toMatchObject({ status: 'sent', testCopy: false, sentTo: second.email });
    } finally {
      await saveSettings(live, { emailCustomers: false });
    }
    expect(email).not.toBe(INBOX);
  });

  it('is held (not lost) with no test inbox or no channel, and goes once that is fixed', async () => {
    const ctx = await admin();
    const { order } = await newOrder(ctx);
    setMailChannelForTests(null);
    await sendAllDue(ctx, later(11));
    const [held] = await emailsOf(ctx, order.id);
    expect(held).toMatchObject({ status: 'held', note: expect.stringMatching(/not set up/) });

    setMailChannelForTests(mail);
    await saveSettings(ctx, { testInboxEmail: '' });
    try {
      expect(await sendEmailNow(ctx, held.id)).toBe('held');
      expect((await getOutboxMessage(ctx, held.id))?.note).toMatch(/no test inbox/);
    } finally {
      await saveSettings(ctx, { testInboxEmail: INBOX });
    }
    expect(await sendEmailNow(ctx, held.id)).toBe('sent');
    expect(mail.sent.at(-1)?.to).toBe(INBOX);
  });

  it('a failure is recorded with the reason, and can be sent again', async () => {
    const ctx = await admin();
    const { order } = await newOrder(ctx);
    mail.failWith = 'Microsoft 365 answered 403. Nothing was sent.';
    await sendAllDue(ctx, later(11));
    const [failed] = await emailsOf(ctx, order.id);
    expect(failed).toMatchObject({ status: 'failed', note: 'Microsoft 365 answered 403. Nothing was sent.' });
    mail.failWith = null;
    const copy = await sendAgain(ctx, failed.id);
    expect(copy.status).toBe('sent');
    expect((await getOutboxMessage(ctx, copy.id))).toMatchObject({ origin: 'custom', subject: failed.subject });
  });

  it('a switched-off group is saved as skipped, and a bad address is held', async () => {
    const ctx = await admin();
    await saveSettings(ctx, { sendAppointmentEmails: false });
    try {
      const { order } = await newOrder(ctx);
      expect((await emailsOf(ctx, order.id))[0]).toMatchObject({ status: 'skipped', note: 'Switched off in Settings.' });
    } finally {
      await saveSettings(ctx, { sendAppointmentEmails: true });
    }
    const { order } = await newOrder(ctx);
    const visit = await createAppointment(ctx, order.id, { ...place, type: 'pickup', day: addDays(today(), 21), contactEmail: 'not-an-address' });
    const booked = (await emailsOf(ctx, order.id)).find((m) => m.appointmentId === visit.id);
    expect(booked).toMatchObject({ status: 'held', note: expect.stringMatching(/not an email address/) });
  });

  it('a cancelled visit: its other waiting emails are skipped, the cancellation goes', async () => {
    const ctx = await admin();
    const { order } = await newOrder(ctx);
    const visit = await createAppointment(ctx, order.id, { ...place, type: 'pickup', day: addDays(today(), 22) });
    await cancelAppointment(ctx, visit.id, { waiveFee: true });
    const mine = (await emailsOf(ctx, order.id)).filter((m) => m.appointmentId === visit.id);
    expect(mine.find((m) => m.template === 'Appointment booked')).toMatchObject({ status: 'skipped', note: 'The visit was cancelled.' });
    expect(mine.find((m) => m.template === 'Appointment cancelled')).toMatchObject({ status: 'scheduled' });
  });
});

// ---- what managers do --------------------------------------------------------------------------

describe('BRSS emails: managers', () => {
  it('change a waiting email, skip one, and cannot change or skip one that went', async () => {
    const ctx = await admin();
    const { order } = await newOrder(ctx);
    const [m] = await emailsOf(ctx, order.id);
    await editEmail(ctx, m.id, { to: 'brss.other@example.com', subject: 'Changed subject', body: 'Changed text', sendAt: later(60) });
    expect(await getOutboxMessage(ctx, m.id)).toMatchObject({ toAddress: 'brss.other@example.com', subject: 'Changed subject', body: 'Changed text', status: 'scheduled' });
    await expect(editEmail(ctx, m.id, { to: 'nope', subject: 'x', body: 'y' })).rejects.toBeInstanceOf(ValidationError);

    await sendAllDue(ctx, later(30));
    expect((await getOutboxMessage(ctx, m.id))?.status).toBe('scheduled');
    expect(await sendEmailNow(ctx, m.id)).toBe('sent');
    expect(mail.sent.at(-1)).toMatchObject({ to: INBOX, subject: '[TEST] Changed subject' });
    await expect(skipEmail(ctx, m.id)).rejects.toThrow(/already gone/);
    await expect(editEmail(ctx, m.id, { to: 'a@example.com', subject: 'x', body: 'y' })).rejects.toThrow(/already gone/);

    const second = await newOrder(ctx);
    const [n] = await emailsOf(ctx, second.order.id);
    await skipEmail(ctx, n.id);
    await sendAllDue(ctx, later(11));
    expect(await getOutboxMessage(ctx, n.id)).toMatchObject({ status: 'skipped', sentAt: null });
    expect(mail.sent.some((x) => x.text.includes(second.order.orderNumber))).toBe(false);
  });

  it('write an email: sent at once, or saved for later', async () => {
    const ctx = await admin();
    const { order, email } = await newOrder(ctx);
    const now = await composeEmail(ctx, { to: email, subject: 'About your boxes', body: 'Hi,\n\nYour boxes are ready.', orderId: order.id });
    expect(now.status).toBe('sent');
    expect(mail.sent.at(-1)).toMatchObject({ to: INBOX, subject: '[TEST] About your boxes' });
    const saved = await composeEmail(ctx, { to: email, subject: 'Later', body: 'Later text', orderId: order.id, sendAt: later(120) });
    expect(saved.status).toBe('scheduled');
    expect(await getOutboxMessage(ctx, saved.id)).toMatchObject({ origin: 'custom', template: 'Written by a manager' });
    await expect(composeEmail(ctx, { to: email, subject: '', body: 'x' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('crew can neither see nor manage emails', async () => {
    const ctx = await admin();
    const staff = await crew();
    const { order } = await newOrder(ctx);
    const [m] = await emailsOf(ctx, order.id);
    await expect(listOutbox(staff, { page: 1 })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getOutboxMessage(staff, m.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(skipEmail(staff, m.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(editEmail(staff, m.id, { to: 'a@example.com', subject: 'x', body: 'y' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(sendEmailNow(staff, m.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(sendAgain(staff, m.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(composeEmail(staff, { to: 'a@example.com', subject: 'x', body: 'y' })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

// ---- reminders ---------------------------------------------------------------------------------

describe('BRSS emails: reminders', () => {
  it('a week before and the day before, once each; a visit that moved is skipped at send time', async () => {
    const ctx = await admin();
    const { order } = await newOrder(ctx);
    const week = await createAppointment(ctx, order.id, { ...place, type: 'delivery', day: addDays(today(), 7) });
    const tomorrow = await createAppointment(ctx, order.id, { ...place, type: 'pickup', day: addDays(today(), 1) });
    const unconfirmed = await createAppointment(ctx, order.id, { ...place, type: 'supplies', day: addDays(today(), 7) });
    await setAppointmentStatus(ctx, week.id, 'confirmed');
    await setAppointmentStatus(ctx, tomorrow.id, 'confirmed');

    await queueReminderEmails(ctx);
    await queueReminderEmails(ctx);
    const reminders = (await emailsOf(ctx, order.id)).filter((m) => m.dedupeKey?.startsWith('reminder-'));
    expect(reminders).toHaveLength(2);
    expect(reminders.find((m) => m.appointmentId === week.id)?.subject).toMatch(/^In one week: your BRSS delivery/);
    expect(reminders.find((m) => m.appointmentId === tomorrow.id)?.subject).toBe('Your BRSS Pickup is less than 24 hours away!');
    expect(reminders.some((m) => m.appointmentId === unconfirmed.id)).toBe(false);

    await rescheduleAppointment(ctx, week.id, { day: addDays(today(), 9), timeWindow: place.timeWindow, override: true, waiveFee: true });
    await sendAllDue(ctx, later(24 * 60));
    const after = (await emailsOf(ctx, order.id)).filter((m) => m.dedupeKey?.startsWith('reminder-'));
    expect(after.find((m) => m.appointmentId === week.id)).toMatchObject({ status: 'skipped', note: expect.stringMatching(/visit changed/) });
    expect(after.find((m) => m.appointmentId === tomorrow.id)).toMatchObject({ status: 'sent' });
    const [visit] = await withScope(ctx, P.ordersRead, (s) => s.db.select().from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.id, tomorrow.id))));
    expect(visit).toMatchObject({ lastReminderType: 'Email: tomorrow', lastReminderSentAt: expect.any(Date) });
  });

  it('nothing is queued while reminders are switched off', async () => {
    const ctx = await admin();
    const { order } = await newOrder(ctx);
    const visit = await createAppointment(ctx, order.id, { ...place, type: 'delivery', day: addDays(today(), 7) });
    await setAppointmentStatus(ctx, visit.id, 'confirmed');
    await saveSettings(ctx, { sendReminderEmails: false });
    try {
      await queueReminderEmails(ctx);
      expect((await emailsOf(ctx, order.id)).some((m) => m.dedupeKey)).toBe(false);
    } finally {
      await saveSettings(ctx, { sendReminderEmails: true });
    }
  });

  it('storage ending: a notice 14 to 8 days before, a final one in the last 2 days, once each', async () => {
    const ctx = await admin();
    const { order } = await newOrder(ctx);
    const end = addDays(today(), 10);
    await withScope(ctx, P.ordersWrite, (s) => updateRecord(s, orderEntity, order.id, { storageExpirationDate: end }));
    await queueReminderEmails(ctx);
    await queueReminderEmails(ctx);
    const notices = (await emailsOf(ctx, order.id)).filter((m) => m.dedupeKey?.startsWith('storage-'));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ dedupeKey: `storage-notice:${order.id}:${end}`, subject: 'BRSS Reminder: 2 Weeks Left to Schedule Your Delivery', status: 'scheduled' });
    await queueReminderEmails(ctx, new Date(Date.parse(`${addDays(end, -1)}T15:00:00Z`)));
    expect((await emailsOf(ctx, order.id)).find((m) => m.dedupeKey === `storage-final:${order.id}:${end}`)).toMatchObject({ subject: 'BRSS Reminder: 2 Days Left to Schedule Your Delivery' });
    expect((await loadSettingsOf(ctx)).sendStorageEndEmails).toBe(true);
  });
});

function loadSettingsOf(ctx: BusinessContext) {
  return withScope(ctx, P.ordersRead, (s) => loadSettings(s));
}
