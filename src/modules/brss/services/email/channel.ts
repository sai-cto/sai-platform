/**
 * How BRSS customer emails leave the building (docs/brss/emails.md). One channel per server,
 * chosen from the environment, never from the browser:
 *
 *   BRSS_MAIL_PROVIDER  "graph": Microsoft 365, as the BRSS mailbox (graph.ts). The Sent
 *                       folder keeps a copy and replies go to that mailbox.
 *                       "fake": records emails in memory and sends nothing (tests, e2e, local).
 *                       unset: no channel; emails are held ("email is not set up here").
 *   BRSS_MAIL_CLIENT_ID, BRSS_MAIL_CLIENT_SECRET (Secrets Manager), MICROSOFT_TENANT_ID,
 *   BRSS_MAIL_FROM: the BRSS mailbox's address. Set on the server only (scripts/aws/brss-mail-setup.sh):
 *   no business address is written in the code (docs/brss/decision-log.md, 45). Unset: emails are held.
 *
 * Who actually gets each email is decided in ../outbox.ts (recipientFor): the customer only in
 * Live with BRSS_MAIL_CUSTOMERS=on AND Settings › "Email customers" on; otherwise the test inbox.
 */
import { graphMailChannel, graphMailConfigFromEnv } from './graph';

export type MailMessage = {
  from: string;
  to: string;
  subject: string;
  /** Plain text; the channel builds the HTML. */
  text: string;
  /** Our id for this email, in a header, so the Sent copy and bounces can be matched to it. */
  trackingId: string;
};

export type SendResult = { ok: true; messageId: string | null } | { ok: false; error: string; maybeSent?: boolean };

export interface MailChannel {
  name: string;
  send(message: MailMessage): Promise<SendResult>;
}

/** Records emails instead of sending them. Set `failWith` to make every send fail. */
export function fakeMailChannel() {
  const sent: MailMessage[] = [];
  const channel: MailChannel & { sent: MailMessage[]; failWith: string | null } = {
    name: 'fake',
    sent,
    failWith: null,
    async send(message) {
      if (channel.failWith) return { ok: false, error: channel.failWith };
      sent.push(message);
      return { ok: true, messageId: `<${message.trackingId}@fake.local>` };
    },
  };
  return channel;
}

/** The address emails are sent from; '' when the server has none (then nothing is sent). */
export function mailFrom(env: NodeJS.ProcessEnv = process.env): string {
  return env.BRSS_MAIL_FROM?.trim() ?? '';
}

export function mailChannelFromEnv(env: NodeJS.ProcessEnv = process.env): MailChannel | null {
  const provider = env.BRSS_MAIL_PROVIDER?.trim();
  if (provider === 'graph') {
    const config = graphMailConfigFromEnv(env);
    return config ? graphMailChannel(config) : null;
  }
  if (provider === 'fake') return sharedFake();
  return null;
}

// One fake per server, so the e2e tests' server can show what it "sent".
let fake: ReturnType<typeof fakeMailChannel> | null = null;
function sharedFake() {
  fake ??= fakeMailChannel();
  return fake;
}

let override: MailChannel | null | undefined;

export function mailChannel(): MailChannel | null {
  return override !== undefined ? override : mailChannelFromEnv();
}

/** Tests: use this channel (null = not set up; undefined = back to the environment's). */
export function setMailChannelForTests(next: MailChannel | null | undefined): void {
  override = next;
}
