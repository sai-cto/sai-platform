/**
 * The BRSS Microsoft 365 sender, against a fake fetch: Microsoft is never called. Checks that it
 * signs in once, sends as brss@ with our tracking id, reports refusals, finds a send that timed
 * out in the Sent folder, and that the client secret never appears in what it returns.
 */
import { describe, expect, it } from 'vitest';
import { graphMailChannel, graphMailConfigFromEnv, htmlOf } from './graph';

type Call = { url: string; init: RequestInit };

function fakeGraph(answers: { send?: () => Response | Promise<Response>; sent?: string | null } = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url.includes('login.microsoftonline.com')) return Response.json({ access_token: 'token-abc', expires_in: 3600 });
    if (url.endsWith('/sendMail')) return answers.send ? answers.send() : new Response(null, { status: 202 });
    if (url.includes('/messages?')) return Response.json({ value: answers.sent ? [{ internetMessageId: answers.sent }] : [] });
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const config = { tenantId: 'tenant-1', clientId: 'client-1', clientSecret: 'very-secret-value', from: 'brss@example.com' };
const message = { from: 'brss@example.com', to: 'brss.test.inbox@example.com', subject: 'Hello', text: 'Line one\n\nSee https://example.com/x?a=1&b=2', trackingId: 'brss-123' };

describe('BRSS Microsoft 365 sender', () => {
  it('reads its settings from the environment only when all four are set', () => {
    expect(graphMailConfigFromEnv({ MICROSOFT_TENANT_ID: 't', BRSS_MAIL_CLIENT_ID: 'c' } as never)).toBeNull();
    expect(graphMailConfigFromEnv({ MICROSOFT_TENANT_ID: 't', BRSS_MAIL_CLIENT_ID: 'c', BRSS_MAIL_CLIENT_SECRET: 's' } as never)).toBeNull();
    expect(graphMailConfigFromEnv({ MICROSOFT_TENANT_ID: 't', BRSS_MAIL_CLIENT_ID: 'c', BRSS_MAIL_CLIENT_SECRET: 's', BRSS_MAIL_FROM: 'brss@example.com' } as never)).toEqual({ tenantId: 't', clientId: 'c', clientSecret: 's', from: 'brss@example.com' });
  });

  it('sends as the BRSS mailbox with the tracking id, signs in once, and finds the Message-ID', async () => {
    const graph = fakeGraph({ sent: '<abc@outlook>' });
    const channel = graphMailChannel(config, graph.fetchImpl, 0);
    expect(await channel.send(message)).toEqual({ ok: true, messageId: '<abc@outlook>' });
    await channel.send({ ...message, trackingId: 'brss-124' });
    expect(graph.calls.filter((c) => c.url.includes('login.microsoftonline.com'))).toHaveLength(1);
    const send = graph.calls.find((c) => c.url.endsWith('/sendMail'))!;
    expect(send.url).toBe('https://graph.microsoft.com/v1.0/users/brss%40example.com/sendMail');
    const body = JSON.parse(String(send.init.body));
    expect(body.message.toRecipients).toEqual([{ emailAddress: { address: 'brss.test.inbox@example.com' } }]);
    expect(body.message.internetMessageHeaders).toEqual([{ name: 'X-SAI-Email-Id', value: 'brss-123' }]);
    expect(body.saveToSentItems).toBe(true);
    expect(body.message.body.content).toContain('<a href="https://example.com/x?a=1&amp;b=2">');
  });

  it('reports a refusal as not sent, without the secret', async () => {
    const graph = fakeGraph({ send: () => Response.json({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, { status: 403 }) });
    const result = await graphMailChannel(config, graph.fetchImpl, 0).send(message);
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/403 \(ErrorAccessDenied: Access is denied\.\)\. Nothing was sent\./) });
    expect(JSON.stringify(result)).not.toContain('very-secret-value');
  });

  it('after a timeout, looks in Sent: found is sent; not found may have gone', async () => {
    const timeout = () => Promise.reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    expect(await graphMailChannel(config, fakeGraph({ send: timeout, sent: '<found@outlook>' }).fetchImpl, 0).send(message)).toEqual({ ok: true, messageId: '<found@outlook>' });
    expect(await graphMailChannel(config, fakeGraph({ send: timeout }).fetchImpl, 0).send(message)).toMatchObject({ ok: false, maybeSent: true });
  });

  it('makes simple, escaped HTML', () => {
    expect(htmlOf('a <b>\nc\n\nd')).toContain('<p style="margin:0 0 12px">a &lt;b&gt;<br>c</p><p style="margin:0 0 12px">d</p>');
  });
});
