import { describe, expect, it, vi } from 'vitest';
import { graphEmailChannel } from './graph';

const mailbox = { tenantId: 'tenant', clientId: 'app', clientSecret: 'made-up', from: 'office@example.org' };
const message = { recipient: 'a@example.com', subject: 'Hi', body: 'Line 1\nLine 2' };
const json = (status: number, body: object, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

/** Answers the sign-in, then each send with the next of `answers`. */
function graph(...answers: (Response | Error)[]) {
  const sends: { url: string; body: string }[] = [];
  let signIns = 0;
  const fake = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes('login.microsoftonline.com')) {
      signIns += 1;
      return json(200, { access_token: 'token', expires_in: 3600 });
    }
    sends.push({ url, body: String(init.body) });
    const answer = answers.shift()!;
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const sleep = vi.fn(async () => undefined);
  return { channel: graphEmailChannel(mailbox, { fetch: fake as unknown as typeof fetch, sleep }), sends, sleep, signIns: () => signIns };
}
const accepted = () => new Response(null, { status: 202 });

describe('email through Microsoft 365', () => {
  it('sends plain text as the mailbox and signs in once', async () => {
    const g = graph(accepted(), accepted());
    expect(await g.channel.send(message)).toEqual({ ok: true });
    expect(await g.channel.send(message)).toEqual({ ok: true });
    expect(g.signIns()).toBe(1);
    expect(g.sends[0].url).toContain('/users/office%40example.org/sendMail');
    expect(JSON.parse(g.sends[0].body)).toMatchObject({ message: { subject: 'Hi', body: { contentType: 'Text', content: 'Line 1\nLine 2' }, toRecipients: [{ emailAddress: { address: 'a@example.com' } }] }, saveToSentItems: true });
  });

  it('waits and tries again when Microsoft 365 is busy, but not forever', async () => {
    const busy = () => json(429, { error: { code: 'TooManyRequests', message: 'Slow down' } }, { 'retry-after': '120' });
    const once = graph(busy(), accepted());
    expect(await once.channel.send(message)).toEqual({ ok: true });
    expect(once.sleep).toHaveBeenCalledWith(10_000);
    const always = graph(busy(), busy(), busy());
    expect(await always.channel.send(message)).toEqual({ ok: false, error: 'Microsoft 365 answered 429 (TooManyRequests: Slow down)' });
    expect(always.sends).toHaveLength(3);
  });

  it('never sends twice when there was no answer, and reports a refusal', async () => {
    const silent = graph(Object.assign(new Error('late'), { name: 'TimeoutError' }));
    expect(await silent.channel.send(message)).toMatchObject({ ok: false, error: expect.stringContaining('Sent folder') });
    expect(silent.sends).toHaveLength(1);
    const refused = graph(json(403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }));
    expect(await refused.channel.send(message)).toEqual({ ok: false, error: 'Microsoft 365 answered 403 (ErrorAccessDenied: Access is denied.)' });
  });

  it('reports a failed sign-in without the secret', async () => {
    const channel = graphEmailChannel(mailbox, { fetch: (async () => json(401, { error: 'invalid_client', error_description: 'The secret has expired.' })) as unknown as typeof fetch });
    const result = await channel.send(message);
    expect(result).toEqual({ ok: false, error: 'Could not sign in to Microsoft 365. Microsoft 365 answered 401 (The secret has expired.)' });
    expect(JSON.stringify(result)).not.toContain('made-up');
  });
});
