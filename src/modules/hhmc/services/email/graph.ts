/**
 * Microsoft 365 through Microsoft Graph: sends as hiredhands@studentagencies.com with an app
 * registration that Exchange limits to that one mailbox (RBAC for Applications, docs/hhmc-emails.md).
 *
 * - sendMail saves a copy in the mailbox's Sent folder; replies go to the mailbox.
 * - Each email carries our id in an extended property and an X- header, so the Sent copy (its
 *   Message-ID) and any bounce ("Undeliverable: …" in the Inbox) can be matched to it.
 * - Graph does not report delivery: an accepted email stays "sent" unless it bounces.
 *
 * Settings: HHMC_MAIL_CLIENT_ID, HHMC_MAIL_CLIENT_SECRET (Secrets Manager), MICROSOFT_TENANT_ID,
 * HHMC_MAIL_FROM. The secret and the access token are never logged.
 */
import type { CalendarEvent, MailChannel, MailMessage, StatusReport } from './channel';

export type GraphMailConfig = { tenantId: string; clientId: string; clientSecret: string; from: string };

const GRAPH = 'https://graph.microsoft.com/v1.0';
/** A named MAPI property in the PS_PUBLIC_STRINGS set, holding our id for the email. */
export const TRACKING_PROPERTY = 'String {00020329-0000-0000-c000-000000000046} Name SaiEmailId';
const MAX_REQUEST_BYTES = 3_900_000; // Graph refuses a sendMail request over 4 MB.

export function graphMailConfigFromEnv(): GraphMailConfig | null {
  const tenantId = (process.env.HHMC_MAIL_TENANT_ID || process.env.MICROSOFT_TENANT_ID || '').trim();
  const clientId = process.env.HHMC_MAIL_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.HHMC_MAIL_CLIENT_SECRET?.trim() ?? '';
  const from = process.env.HHMC_MAIL_FROM?.trim() || 'hiredhands@studentagencies.com';
  return tenantId && clientId && clientSecret ? { tenantId, clientId, clientSecret, from } : null;
}

type Fetch = typeof fetch;

/** Graph's error message, without anything secret (Graph never echoes the token). */
async function graphError(response: Response): Promise<string> {
  let detail = '';
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string }; error_description?: string };
    detail = body.error?.message ?? body.error_description ?? '';
    if (body.error?.code) detail = `${body.error.code}: ${detail}`;
  } catch {
    // not JSON
  }
  return `Microsoft 365 answered ${response.status}${detail ? ` (${detail.split('\n')[0].slice(0, 300)})` : ''}`;
}

export function graphMailChannel(config: GraphMailConfig, fetchImpl: Fetch = fetch): MailChannel {
  let token: { value: string; expires: number } | null = null;
  const mailbox = `${GRAPH}/users/${encodeURIComponent(config.from)}`;

  async function accessToken(): Promise<string> {
    if (token && token.expires > Date.now() + 60_000) return token.value;
    const response = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: config.clientId,
        client_secret: config.clientSecret,
        scope: 'https://graph.microsoft.com/.default',
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Could not sign in to Microsoft 365. ${await graphError(response)}`);
    const body = (await response.json()) as { access_token: string; expires_in: number };
    token = { value: body.access_token, expires: Date.now() + body.expires_in * 1000 };
    return token.value;
  }

  async function graph(path: string, init: RequestInit = {}): Promise<Response> {
    return fetchImpl(`${mailbox}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(30_000),
    });
  }

  async function findSent(trackingId: string): Promise<string | null> {
    const filter = `singleValueExtendedProperties/Any(ep: ep/id eq '${TRACKING_PROPERTY}' and ep/value eq '${trackingId.replace(/'/g, "''")}')`;
    const response = await graph(`/messages?$filter=${encodeURIComponent(filter)}&$select=internetMessageId&$top=1`);
    if (!response.ok) return null;
    const body = (await response.json()) as { value?: { internetMessageId?: string }[] };
    return body.value?.[0]?.internetMessageId ?? null;
  }

  function eventBody(event: CalendarEvent) {
    return {
      subject: event.subject,
      body: { contentType: 'HTML', content: event.html },
      start: { dateTime: event.start, timeZone: event.timeZone },
      end: { dateTime: event.end, timeZone: event.timeZone },
      location: { displayName: event.location },
      attendees: event.attendees.map((address) => ({ emailAddress: { address }, type: 'required' })),
      allowNewTimeProposals: false,
      responseRequested: true,
      isReminderOn: true,
      reminderMinutesBeforeStart: 24 * 60,
      showAs: 'busy',
    };
  }

  async function calendarCall(path: string, init: RequestInit): Promise<{ ok: true; body: { id?: string } } | { ok: false; error: string }> {
    try {
      const response = await graph(path, init);
      if (!response.ok) return { ok: false, error: await graphError(response) };
      const text = await response.text();
      return { ok: true, body: text ? (JSON.parse(text) as { id?: string }) : {} };
    } catch (error) {
      return { ok: false, error: `Could not reach Microsoft 365: ${(error as Error).message}` };
    }
  }

  return {
    name: 'graph',

    calendar: {
      async create(event) {
        // transactionId: a retried create returns the same event instead of a second invite.
        const r = await calendarCall('/events', { method: 'POST', body: JSON.stringify({ ...eventBody(event), transactionId: event.trackingId }) });
        if (!r.ok) return r;
        return r.body.id ? { ok: true, eventId: r.body.id } : { ok: false, error: 'Microsoft 365 did not return the event.' };
      },
      async update(eventId, event) {
        const r = await calendarCall(`/events/${encodeURIComponent(eventId)}`, { method: 'PATCH', body: JSON.stringify(eventBody(event)) });
        return r.ok ? { ok: true, eventId } : r;
      },
      async cancel(eventId, comment) {
        const r = await calendarCall(`/events/${encodeURIComponent(eventId)}/cancel`, { method: 'POST', body: JSON.stringify({ comment }) });
        return r.ok ? { ok: true } : r;
      },
    },

    async send(message: MailMessage) {
      const payload = JSON.stringify({
        message: {
          subject: message.subject,
          body: { contentType: 'HTML', content: message.html },
          toRecipients: message.to.map((address) => ({ emailAddress: { address } })),
          ccRecipients: message.cc.map((address) => ({ emailAddress: { address } })),
          attachments: message.attachments.map((a) => ({
            '@odata.type': '#microsoft.graph.fileAttachment',
            name: a.filename,
            contentType: a.contentType,
            contentBytes: Buffer.from(a.bytes).toString('base64'),
          })),
          internetMessageHeaders: [{ name: 'X-SAI-Email-Id', value: message.trackingId }],
          singleValueExtendedProperties: [{ id: TRACKING_PROPERTY, value: message.trackingId }],
        },
        saveToSentItems: true,
      });
      if (payload.length > MAX_REQUEST_BYTES)
        return { ok: false, error: 'The attachments are too large to email (over about 3 MB together). Nothing was sent.' };
      try {
        const response = await graph('/sendMail', { method: 'POST', body: payload });
        if (response.status !== 202) return { ok: false, error: `${await graphError(response)}. Nothing was sent.` };
      } catch (error) {
        const e = error as Error;
        const timedOut = e.name === 'TimeoutError' || e.name === 'AbortError';
        return {
          ok: false,
          error: timedOut
            ? 'Microsoft 365 did not answer in time. The email may or may not have gone out: check the Sent folder of hiredhands@ before sending again.'
            : `Could not reach Microsoft 365: ${e.message}. Nothing was sent.`,
        };
      }
      // The Sent copy (and its Message-ID) usually appears within a few seconds.
      let messageId: string | null = null;
      for (let attempt = 0; attempt < 5 && !messageId; attempt++) {
        await new Promise((r) => setTimeout(r, 2000));
        messageId = await findSent(message.trackingId).catch(() => null);
      }
      return { ok: true, messageId };
    },

    async check(emails) {
      const out = new Map<string, StatusReport>();
      if (emails.length === 0) return out;
      for (const e of emails) {
        if (!e.messageId) {
          const id = await findSent(e.trackingId).catch(() => null);
          if (id) out.set(e.trackingId, { status: 'sent', messageId: id });
        }
      }
      // Bounces come back to the mailbox as "Undeliverable: …" (or "Delivery has failed …").
      const since = new Date(Math.min(...emails.map((e) => e.sentAt.getTime()))).toISOString();
      const response = await graph(
        `/mailFolders/Inbox/messages?$filter=${encodeURIComponent(`receivedDateTime ge ${since}`)}&$select=subject,body,receivedDateTime&$top=100&$orderby=receivedDateTime desc`,
        { headers: { Prefer: 'outlook.body-content-type="text"' } },
      );
      if (!response.ok) throw new Error(await graphError(response));
      const body = (await response.json()) as { value?: { subject?: string; body?: { content?: string } }[] };
      for (const m of body.value ?? []) {
        const subject = m.subject ?? '';
        if (!/^(undeliverable|delivery has failed|mail delivery failed|returned mail|delivery status notification \(failure\))/i.test(subject)) continue;
        const content = m.body?.content ?? '';
        for (const e of emails) {
          const messageId = out.get(e.trackingId)?.messageId ?? e.messageId;
          if (content.includes(e.trackingId) || (messageId && content.includes(messageId))) {
            const reason = content.split('\n').map((l) => l.trim()).find((l) => l.length > 20) ?? subject;
            out.set(e.trackingId, { status: 'bounced', messageId, detail: reason.slice(0, 300) });
          }
        }
      }
      return out;
    },
  };
}
