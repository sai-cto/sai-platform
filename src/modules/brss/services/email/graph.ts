/**
 * Microsoft 365 through Microsoft Graph: sends as brss@studentagencies.com, with an Entra app
 * that Exchange limits to that one mailbox (RBAC for Applications; setup in docs/brss/emails.md).
 * Modelled on HHMC's sender (src/modules/hhmc/services/email/graph.ts).
 *
 * - sendMail keeps a copy in the mailbox's Sent folder; replies go to the mailbox.
 * - Each email carries our id in an X- header and an extended property, so its Sent copy can be
 *   found (the Message-ID) and a send that timed out can be checked before it is sent again.
 * - The client secret and the access token are never logged or returned.
 */
import type { MailChannel, MailMessage } from './channel';

export type GraphMailConfig = { tenantId: string; clientId: string; clientSecret: string; from: string };

const GRAPH = 'https://graph.microsoft.com/v1.0';
const TRACKING_PROPERTY = 'String {00020329-0000-0000-c000-000000000046} Name SaiEmailId';

export function graphMailConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GraphMailConfig | null {
  const tenantId = (env.BRSS_MAIL_TENANT_ID || env.MICROSOFT_TENANT_ID || '').trim();
  const clientId = env.BRSS_MAIL_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.BRSS_MAIL_CLIENT_SECRET?.trim() ?? '';
  const from = env.BRSS_MAIL_FROM?.trim() || 'brss@studentagencies.com';
  return tenantId && clientId && clientSecret ? { tenantId, clientId, clientSecret, from } : null;
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The plain text as simple HTML: paragraphs, line breaks, and links people can click. */
export function htmlOf(text: string): string {
  const linked = (line: string) => escapeHtml(line).replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`);
  const paragraphs = text.trim().split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px">${p.split('\n').map(linked).join('<br>')}</p>`);
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222">${paragraphs.join('')}</div>`;
}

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

/** pollMs: how long to wait before looking for the Sent copy (its Message-ID), twice at most. */
export function graphMailChannel(config: GraphMailConfig, fetchImpl: typeof fetch = fetch, pollMs = 1000): MailChannel {
  let token: { value: string; expires: number } | null = null;
  const mailbox = `${GRAPH}/users/${encodeURIComponent(config.from)}`;

  async function accessToken(): Promise<string> {
    if (token && token.expires > Date.now() + 60_000) return token.value;
    const response = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: config.clientId, client_secret: config.clientSecret, scope: 'https://graph.microsoft.com/.default' }),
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

  return {
    name: 'graph',
    async send(message: MailMessage) {
      const payload = JSON.stringify({
        message: {
          subject: message.subject,
          body: { contentType: 'HTML', content: htmlOf(message.text) },
          toRecipients: [{ emailAddress: { address: message.to } }],
          internetMessageHeaders: [{ name: 'X-SAI-Email-Id', value: message.trackingId }],
          singleValueExtendedProperties: [{ id: TRACKING_PROPERTY, value: message.trackingId }],
        },
        saveToSentItems: true,
      });
      try {
        const response = await graph('/sendMail', { method: 'POST', body: payload });
        if (response.status !== 202) return { ok: false, error: `${await graphError(response)}. Nothing was sent.` };
      } catch (error) {
        const e = error as Error;
        const timedOut = e.name === 'TimeoutError' || e.name === 'AbortError';
        if (!timedOut) return { ok: false, error: `Could not reach Microsoft 365: ${e.message}. Nothing was sent.` };
        // It may have gone: look for it in Sent before anyone sends it again.
        const found = await findSent(message.trackingId).catch(() => null);
        if (found) return { ok: true, messageId: found };
        return { ok: false, maybeSent: true, error: 'Microsoft 365 did not answer in time. It may have gone out: check the Sent folder of the BRSS mailbox before sending it again.' };
      }
      let messageId: string | null = null;
      for (let attempt = 0; attempt < 2 && !messageId; attempt++) {
        await new Promise((r) => setTimeout(r, pollMs));
        messageId = await findSent(message.trackingId).catch(() => null);
      }
      return { ok: true, messageId };
    },
  };
}
