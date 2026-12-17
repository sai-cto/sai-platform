/**
 * Email through Microsoft 365 (Microsoft Graph), as one mailbox: a copy lands in its Sent folder and
 * replies go to it. The app registration must be limited to that mailbox in Exchange (RBAC for
 * Applications), never given Graph's own Mail.Send, which reaches every mailbox.
 *
 * Plain text only, like ses.ts. The secret and the access token are never logged or returned.
 */
import type { NotificationChannel } from './notifications';

export type GraphMailbox = { tenantId: string; clientId: string; clientSecret: string; from: string };

const GRAPH = 'https://graph.microsoft.com/v1.0';
/** Graph answers these when it is busy; it has not sent anything, so trying again is safe. */
const BUSY = [429, 503];
const TRIES = 3;
const LONGEST_WAIT_SECONDS = 10;
/** A token is renewed a little before it ends. */
const TOKEN_MARGIN_MS = 60_000;

async function problem(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } | string; error_description?: string } | null;
  const error = typeof body?.error === 'object' ? `${body.error.code ?? ''}: ${body.error.message ?? ''}` : (body?.error_description ?? '');
  return `Microsoft 365 answered ${response.status}${error ? ` (${error.split('\n')[0].slice(0, 300)})` : ''}`;
}

const waitSeconds = (response: Response): number => Math.min(Math.max(Number(response.headers.get('retry-after')) || 1, 0), LONGEST_WAIT_SECONDS);

export function graphEmailChannel(mailbox: GraphMailbox, deps: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): NotificationChannel {
  const call = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  let token: { value: string; until: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && token.until > Date.now() + TOKEN_MARGIN_MS) return token.value;
    const response = await call(`https://login.microsoftonline.com/${encodeURIComponent(mailbox.tenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: mailbox.clientId, client_secret: mailbox.clientSecret, scope: 'https://graph.microsoft.com/.default' }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Could not sign in to Microsoft 365. ${await problem(response)}`);
    const body = (await response.json()) as { access_token: string; expires_in: number };
    token = { value: body.access_token, until: Date.now() + body.expires_in * 1000 };
    return token.value;
  }

  async function sendMail(payload: string): Promise<Response> {
    return call(`${GRAPH}/users/${encodeURIComponent(mailbox.from)}/sendMail`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(30_000),
    });
  }

  return {
    name: 'graph',
    async send(message) {
      const payload = JSON.stringify({
        message: { subject: message.subject, body: { contentType: 'Text', content: message.body }, toRecipients: [{ emailAddress: { address: message.recipient } }] },
        saveToSentItems: true,
      });
      try {
        let response = await sendMail(payload);
        for (let tries = 1; BUSY.includes(response.status) && tries < TRIES; tries++) {
          await sleep(waitSeconds(response) * 1000);
          response = await sendMail(payload);
        }
        return response.status === 202 ? { ok: true } : { ok: false, error: await problem(response) };
      } catch (error) {
        const e = error as Error;
        // No answer in time: it may have gone out, so it is not tried again.
        if (e.name === 'TimeoutError' || e.name === 'AbortError') return { ok: false, error: 'Microsoft 365 did not answer in time. Check the mailbox’s Sent folder.' };
        return { ok: false, error: e.message };
      }
    },
  };
}
