/** The Microsoft 365 (Graph) mail channel, against a mocked fetch: nothing leaves the machine. */
import { describe, expect, it } from 'vitest';
import { graphMailChannel, TRACKING_PROPERTY } from '@/modules/hhmc/services/email/graph';

const config = { tenantId: 'tenant', clientId: 'client', clientSecret: 'not-a-real-secret', from: 'hiredhands@studentagencies.com' };
const message = { from: config.from, to: ['test.inbox@example.com'], cc: [], subject: '[TEST] Hi', html: '<p>Hi</p>', attachments: [{ filename: 'a.pdf', contentType: 'application/pdf', bytes: new Uint8Array([37, 80, 68, 70]) }], trackingId: '11111111-2222-3333-4444-555555555555' };

function mockFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.includes('/oauth2/v2.0/token')) return Response.json({ access_token: 'token', expires_in: 3600 });
    return handler(url, init);
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('Graph mail channel', () => {
  it('sends as the mailbox with attachments, saves to Sent, and finds the Message-ID', async () => {
    const { f, calls } = mockFetch((url) =>
      url.includes('/sendMail') ? new Response(null, { status: 202 }) : Response.json({ value: [{ internetMessageId: '<abc@mail.example>' }] }),
    );
    const result = await graphMailChannel(config, f).send(message);
    expect(result).toEqual({ ok: true, messageId: '<abc@mail.example>' });
    const send = calls.find((c) => c.url.endsWith('/users/hiredhands%40studentagencies.com/sendMail'))!;
    const body = JSON.parse(String(send.init.body));
    expect(body.saveToSentItems).toBe(true);
    expect(body.message.toRecipients).toEqual([{ emailAddress: { address: 'test.inbox@example.com' } }]);
    expect(body.message.attachments[0]).toMatchObject({ name: 'a.pdf', contentType: 'application/pdf', contentBytes: 'JVBERg==' });
    expect(body.message.singleValueExtendedProperties).toEqual([{ id: TRACKING_PROPERTY, value: message.trackingId }]);
    expect((send.init.headers as Record<string, string>).Authorization).toBe('Bearer token');
  }, 15_000);

  it('reports a refusal as a failure that says nothing was sent (and never the secret)', async () => {
    const { f } = mockFetch(() => Response.json({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, { status: 403 }));
    const result = await graphMailChannel(config, f).send(message);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/403.*ErrorAccessDenied.*Nothing was sent/);
      expect(result.error).not.toContain(config.clientSecret);
    }
  });

  it('matches a bounce in the inbox to the email it is about', async () => {
    const { f } = mockFetch((url) =>
      !url.includes("/Inbox/")
        ? Response.json({ value: [] })
        : Response.json({ value: [{ subject: 'Undeliverable: [TEST] Hi', body: { content: `Delivery has failed to these recipients.\nX-SAI-Email-Id: ${message.trackingId}` } }] }),
    );
    const reports = await graphMailChannel(config, f).check!([{ trackingId: message.trackingId, messageId: null, sentAt: new Date() }]);
    expect(reports.get(message.trackingId)?.status).toBe('bounced');
  });

  it('creates the move day as an event on the mailbox calendar with the customer invited, and cancels it', async () => {
    const { f, calls } = mockFetch((url) => (url.endsWith('/events') ? Response.json({ id: 'evt-1' }, { status: 201 }) : new Response(null, { status: 202 })));
    const channel = graphMailChannel(config, f);
    const event = { subject: 'Your move', html: '<p>Hi</p>', start: '2026-12-12T08:00:00', end: '2026-12-12T12:00:00', timeZone: 'America/New_York', location: '1 Test St', attendees: ['test.inbox@example.com'], trackingId: 'track-1' };
    expect(await channel.calendar!.create(event)).toEqual({ ok: true, eventId: 'evt-1' });
    const create = calls.find((c) => c.url.endsWith('/users/hiredhands%40studentagencies.com/events'))!;
    const body = JSON.parse(String(create.init.body));
    expect(body).toMatchObject({ start: { dateTime: '2026-12-12T08:00:00', timeZone: 'America/New_York' }, transactionId: 'track-1', attendees: [{ emailAddress: { address: 'test.inbox@example.com' }, type: 'required' }] });
    expect(await channel.calendar!.cancel('evt-1', 'Cancelled')).toEqual({ ok: true });
    expect(calls.some((c) => c.url.endsWith('/events/evt-1/cancel'))).toBe(true);
  });
});
