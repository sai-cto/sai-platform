/**
 * How HHMC's customer emails leave the building. One channel per server, chosen from the
 * environment (HHMC_MAIL_PROVIDER):
 *
 *   graph – Microsoft 365, as hiredhands@studentagencies.com (graph.ts). Sent emails land in that
 *           mailbox's Sent folder and replies come back to it.
 *   fake  – records every email in memory and sends nothing (automated tests, e2e, local).
 *   unset – no channel: the Send button explains that email is not set up here.
 *
 * Tests swap the channel with setMailChannel().
 */
import { graphMailChannel, graphMailConfigFromEnv } from './graph';

export type MailAttachment = { filename: string; contentType: string; bytes: Uint8Array };

export type MailMessage = {
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  /** The HTML body (built from the plain text the manager edited). */
  html: string;
  attachments: MailAttachment[];
  /** Our id for this email: put in a header so bounces and the Sent folder copy can be matched. */
  trackingId: string;
};

export type SendResult = { ok: true; messageId: string | null } | { ok: false; error: string };

/** What the provider says later about emails it accepted. */
export type StatusReport = { status: 'sent' | 'delivered' | 'bounced'; messageId?: string | null; detail?: string | null };

export interface MailChannel {
  /** Stored with each email: "graph", "fake" … */
  name: string;
  send(message: MailMessage): Promise<SendResult>;
  /** Looks up bounces (and the Message-ID when it was not known yet). Missing = no reports. */
  check?(emails: { trackingId: string; messageId: string | null; sentAt: Date }[]): Promise<Map<string, StatusReport>>;
}

/** Records emails instead of sending them. `failWith` makes every send fail (failure tests). */
export function fakeMailChannel(options: { failWith?: string } = {}) {
  const sent: MailMessage[] = [];
  const reports = new Map<string, StatusReport>();
  const channel: MailChannel & { sent: MailMessage[]; reports: Map<string, StatusReport>; failWith: string | undefined } = {
    name: 'fake',
    sent,
    reports,
    failWith: options.failWith,
    async send(message) {
      if (channel.failWith) return { ok: false, error: channel.failWith };
      sent.push(message);
      return { ok: true, messageId: `<${message.trackingId}@fake.local>` };
    },
    async check(emails) {
      const out = new Map<string, StatusReport>();
      for (const e of emails) {
        const r = reports.get(e.trackingId);
        if (r) out.set(e.trackingId, r);
      }
      return out;
    },
  };
  return channel;
}

export function mailChannelFromEnv(): MailChannel | null {
  const provider = process.env.HHMC_MAIL_PROVIDER?.trim();
  if (provider === 'graph') {
    const config = graphMailConfigFromEnv();
    return config ? graphMailChannel(config) : null;
  }
  if (provider === 'fake') return fakeMailChannel();
  return null;
}

let channel: MailChannel | null | undefined;

export function mailChannel(): MailChannel | null {
  if (channel === undefined) channel = mailChannelFromEnv();
  return channel;
}

/** Tests: use this channel (null = not set up). */
export function setMailChannel(next: MailChannel | null): void {
  channel = next;
}

/** The address every HHMC customer email is sent from. */
export function mailFrom(): string {
  return process.env.HHMC_MAIL_FROM?.trim() || 'hiredhands@studentagencies.com';
}

/**
 * Test mode sends ONLY to this one address (server setting HHMC_TEST_EMAIL_TO, kept out of the
 * repository), whatever is typed in To and CC. Not set: Test mode sends nothing.
 */
export function testInbox(): string | null {
  const value = process.env.HHMC_TEST_EMAIL_TO?.trim().toLowerCase() ?? '';
  return /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/.test(value) ? value : null;
}
