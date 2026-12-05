/**
 * Real email (Amazon SES) and who may receive it. Amazon is never called: the SES client's send()
 * is replaced. Until the owner approves real customers, only EMAIL_ALLOWED_RECIPIENTS get real
 * email; everyone else's email is written to the log ("held"), in every mode.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { withScope } from '@/core/db/scope';
import {
  channelFor,
  consoleEmailChannel,
  emailChannelFromEnv,
  sendNotification,
  setEmailChannel,
  type NotificationChannel,
} from '@/core/notifications/notifications';
import { sesEmailChannel } from '@/core/notifications/ses';
import { customerEmailsLive, pilotBannerText } from '@/core/demo/pilot';
import { P } from '@/modules/hhmc/permissions';
import { fakeMailChannel } from '@/modules/hhmc/services/email/channel';
import { hhmcNotificationChannel } from '@/modules/hhmc/services/email/notify';
import { USERS, ctxFor } from './helpers';

const saved = { ...process.env };
const KEYS = ['EMAIL_ALLOWED_RECIPIENTS', 'EMAIL_PROVIDER', 'EMAIL_FROM', 'PILOT_MODE', 'HHMC_MAIL_PROVIDER'];

afterEach(() => {
  for (const key of KEYS)
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  setEmailChannel(consoleEmailChannel);
  vi.restoreAllMocks();
});

function recorder(): NotificationChannel & { sent: string[] } {
  const sent: string[] = [];
  return { name: 'recorder', sent, async send(m) { sent.push(m.recipient); return { ok: true }; } };
}

describe('Amazon SES channel', () => {
  it('sends a plain-text email from the configured address and reports SES errors', async () => {
    const calls: Record<string, unknown>[] = [];
    vi.spyOn(SESv2Client.prototype, 'send').mockImplementation(async (command: unknown) => {
      expect(command).toBeInstanceOf(SendEmailCommand);
      calls.push((command as { input: Record<string, unknown> }).input);
      return { MessageId: 'm-1' };
    });
    const ses = sesEmailChannel({ from: 'Hired Hands <hiredhands@example.org>' });
    expect(await ses.send({ recipient: 'a@example.com', subject: 'Hi', body: 'Line 1\nLine 2' })).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({
      FromEmailAddress: 'Hired Hands <hiredhands@example.org>',
      Destination: { ToAddresses: ['a@example.com'] },
      Content: { Simple: { Subject: { Data: 'Hi', Charset: 'UTF-8' }, Body: { Text: { Data: 'Line 1\nLine 2', Charset: 'UTF-8' } } } },
    });

    vi.spyOn(SESv2Client.prototype, 'send').mockRejectedValue(Object.assign(new Error('Email address is not verified.'), { name: 'MessageRejected' }));
    expect(await ses.send({ recipient: 'b@example.com', subject: 'Hi', body: 'x' })).toEqual({ ok: false, error: 'MessageRejected: Email address is not verified.' });
  });

  it('is chosen from the environment only when EMAIL_PROVIDER=ses and EMAIL_FROM are both set', () => {
    delete process.env.EMAIL_PROVIDER;
    expect(emailChannelFromEnv().name).toBe('console-email');
    process.env.EMAIL_PROVIDER = 'ses';
    delete process.env.EMAIL_FROM;
    expect(emailChannelFromEnv().name).toBe('console-email');
    process.env.EMAIL_FROM = 'hiredhands@example.org';
    expect(emailChannelFromEnv().name).toBe('ses');
  });
});

describe('who gets real email', () => {
  it('only allow-listed recipients, in every mode; everyone else is held in the log', async () => {
    const real = recorder();
    setEmailChannel(real);
    process.env.EMAIL_ALLOWED_RECIPIENTS = 'Tester@Example.com, other@example.com';
    process.env.PILOT_MODE = 'true';
    const live = await ctxFor(USERS.hhmcAdmin, 'hhmc', 'live');
    const test = await ctxFor(USERS.hhmcAdmin, 'hhmc', 'sandbox');
    await withScope(live, P.jobsWrite, async (s) => {
      expect(channelFor(s, 'tester@example.com').name).toBe('recorder');
      expect(channelFor(s, 'customer@example.com').name).toBe('console-email');
    });
    await withScope(test, P.jobsWrite, async (s) => {
      expect(channelFor(s, 'tester@example.com').name).toBe('recorder');
      expect(channelFor(s, 'customer@example.com').name).toBe('console-email');
    });
    // Out of pilot mode the allow-list still holds while it is set.
    delete process.env.PILOT_MODE;
    await withScope(live, P.jobsWrite, async (s) => {
      expect(channelFor(s, 'customer@example.com').name).toBe('console-email');
      const held = await sendNotification(s, { recipient: 'customer@example.com', subject: 'S', body: 'B' });
      expect(held.adapter).toBe('console-email');
      const sent = await sendNotification(s, { recipient: 'TESTER@example.com', subject: 'S', body: 'B' });
      expect(sent.adapter).toBe('recorder');
    });
    expect(real.sent).toEqual(['TESTER@example.com']);
  });

  it('with no allow-list: Live outside pilot mode sends for real; Test mode and the pilot never do', async () => {
    const real = recorder();
    setEmailChannel(real);
    delete process.env.EMAIL_ALLOWED_RECIPIENTS;
    delete process.env.PILOT_MODE;
    const live = await ctxFor(USERS.hhmcAdmin, 'hhmc', 'live');
    const test = await ctxFor(USERS.hhmcAdmin, 'hhmc', 'sandbox');
    await withScope(live, P.jobsWrite, async (s) => expect(channelFor(s, 'customer@example.com').name).toBe('recorder'));
    await withScope(test, P.jobsWrite, async (s) => expect(channelFor(s, 'customer@example.com').name).toBe('console-email'));
    process.env.PILOT_MODE = 'true';
    await withScope(live, P.jobsWrite, async (s) => expect(channelFor(s, 'customer@example.com').name).toBe('console-email'));
  });

  it("the pilot emails customers only from the business's own mailbox, never through SES; Test mode never", async () => {
    const platform = recorder();
    setEmailChannel(platform);
    const own = { ...recorder(), name: 'graph' };
    delete process.env.EMAIL_ALLOWED_RECIPIENTS;
    process.env.PILOT_MODE = 'true';
    const live = await ctxFor(USERS.hhmcAdmin, 'hhmc', 'live');
    const test = await ctxFor(USERS.hhmcAdmin, 'hhmc', 'sandbox');
    await withScope(live, P.jobsWrite, async (s) => {
      expect(channelFor(s, 'customer@example.com', own).name).toBe('graph');
      expect(channelFor(s, 'customer@example.com').name).toBe('console-email');
      const sent = await sendNotification(s, { recipient: 'customer@example.com', subject: 'S', body: 'B' }, { channel: own });
      expect(sent.adapter).toBe('graph');
    });
    await withScope(test, P.jobsWrite, async (s) => expect(channelFor(s, 'customer@example.com', own).name).toBe('console-email'));
    // The allow-list still holds for the business's own mailbox too.
    process.env.EMAIL_ALLOWED_RECIPIENTS = 'tester@example.com';
    await withScope(live, P.jobsWrite, async (s) => expect(channelFor(s, 'customer@example.com', own).name).toBe('console-email'));
    expect(own.sent).toEqual(['customer@example.com']);
    expect(platform.sent).toEqual([]);
  });
});

describe('Hired Hands mailbox for automatic emails', () => {
  it('wraps the connected mailbox as an HTML email from hiredhands@; a fake mailbox never stands in', async () => {
    const sent: { to: string[]; from: string; html: string }[] = [];
    const graph = { name: 'graph', async send(m: { to: string[]; from: string; html: string }) { sent.push(m); return { ok: true as const, messageId: null }; } };
    const channel = hhmcNotificationChannel(graph);
    expect(channel?.name).toBe('graph');
    expect(await channel!.send({ recipient: 'pat@example.com', subject: 'Reminder', body: 'Hi Pat,\n\nSee you tomorrow.' })).toEqual({ ok: true });
    expect(sent[0].to).toEqual(['pat@example.com']);
    expect(sent[0].from).toBe('hiredhands@studentagencies.com');
    expect(sent[0].html).toContain('See you tomorrow.');
    expect(hhmcNotificationChannel(fakeMailChannel())).toBeNull();
    expect(hhmcNotificationChannel(null)).toBeNull();
  });
});

describe('pilot banner', () => {
  it('says what is actually switched on', () => {
    expect(pilotBannerText({ emailsReachCustomers: true, realCardPayments: true })).toBe(
      'PILOT – emails reach customers, and card payments are real (Authorize.net live account). Test mode has practice data: no email to customers and no real charge.',
    );
    expect(pilotBannerText({ emailsReachCustomers: false, realCardPayments: false })).toMatch(/no email reaches customers, and card payments run in the Authorize.net sandbox/);
    delete process.env.EMAIL_ALLOWED_RECIPIENTS;
    expect(customerEmailsLive()).toBe(true);
    process.env.EMAIL_ALLOWED_RECIPIENTS = 'tester@example.com';
    expect(customerEmailsLive()).toBe(false);
  });
});
