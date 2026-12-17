/** Who Real Estate's own mailbox may email. Nothing is really sent: the mailbox is a recorder. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withScope } from '@/core/db/scope';
import { ForbiddenError } from '@/core/errors';
import { sendNotification, type NotificationChannel, type OutgoingMessage } from '@/core/notifications/notifications';
import { P } from '@/modules/sare/permissions';
import { requestCode } from '@/modules/sare/portal/auth';
import { failedEmails, residentMailOptions, sendTestEmail, setResidentMailForTests } from '@/modules/sare/portal/mail';
import { notify } from '@/modules/sare/portal/notices';
import { USERS, ctxFor } from './helpers';
import { cleanUp, household, office, portalCtx, portalSettings, resident } from './sare-portal-helpers';

let sent: OutgoingMessage[] = [];
function mailbox(options: { reachesEveryone?: boolean; error?: string } = {}): NotificationChannel {
  return { name: 'recorder', reachesEveryone: options.reachesEveryone, async send(m) { sent.push(m); return options.error ? { ok: false, error: options.error } : { ok: true }; } };
}
const live = () => ctxFor(USERS.sareAdmin, 'sare', 'live');
const email = async (environment: 'live' | 'sandbox', channel: NotificationChannel) =>
  withScope(await ctxFor(USERS.sareAdmin, 'sare', environment), P.portalWrite, (s) => sendNotification(s, { recipient: 'resident@example.com', subject: 'Hi', body: 'x' }, { channel }));

beforeAll(() => portalSettings());
beforeEach(() => {
  sent = [];
  vi.stubEnv('EMAIL_ALLOWED_RECIPIENTS', 'tester@example.com');
});
afterEach(() => {
  setResidentMailForTests(undefined);
  vi.unstubAllEnvs();
});
afterAll(cleanUp);

describe('sare email', () => {
  it('reaches real residents only once the owner approved it, and never from test mode', async () => {
    expect((await email('live', mailbox())).adapter).toBe('console-email');
    expect((await email('sandbox', mailbox({ reachesEveryone: true }))).adapter).toBe('console-email');
    expect(sent).toHaveLength(0);
    expect((await email('live', mailbox({ reachesEveryone: true }))).adapter).toBe('recorder');
    expect(sent).toHaveLength(1);
  });

  it('reaches nobody before the approval when there is no list of allowed addresses', async () => {
    vi.stubEnv('EMAIL_ALLOWED_RECIPIENTS', '');
    setResidentMailForTests(mailbox());
    const send = async () => withScope(await live(), P.portalWrite, (s) => sendNotification(s, { recipient: 'resident@example.com', subject: 'Hi', body: 'x' }, residentMailOptions()));
    expect((await send()).adapter).toBe('console-email');
    vi.stubEnv('SARE_MAIL_RESIDENTS', 'true');
    expect((await send()).adapter).toBe('recorder');
  });

  it('sends sign-in codes and notices through the mailbox, and keeps no code', async () => {
    const home = await household([{ role: 'resident' }]);
    const person = home.people[0];
    await resident(person.email);
    vi.stubEnv('EMAIL_ALLOWED_RECIPIENTS', person.email);
    setResidentMailForTests(mailbox());
    await requestCode(await portalCtx(), person.email);
    expect(sent[0].subject).toMatch(/^\d{6} is your sign-in code$/);
    await withScope(await office(), P.portalWrite, (s) => notify(s, { personIds: [person.id], kind: 'lease', title: 'Your lease', body: 'News' }));
    expect(sent.map((m) => m.subject)).toEqual([expect.any(String), 'Your lease']);
    expect(sent.every((m) => m.recipient === person.email)).toBe(true);
  });

  it('sends a manager’s test email to that manager only', async () => {
    await expect(sendTestEmail(await live())).rejects.toThrow('not connected');
    setResidentMailForTests(mailbox());
    const ctx = await live();
    expect(await sendTestEmail(ctx)).toBe(`Sent to ${ctx.actor.email}.`);
    expect(sent.map((m) => m.recipient)).toEqual([ctx.actor.email]);
    await expect(sendTestEmail(await office())).rejects.toThrow('Test mode does not send');
    await expect(sendTestEmail(await ctxFor(USERS.sareStaff, 'sare', 'live'))).rejects.toThrow(ForbiddenError);
  });

  it('counts the emails that failed, for the managers', async () => {
    const count = async () => withScope(await live(), P.portalRead, failedEmails);
    const before = await count();
    setResidentMailForTests(mailbox({ error: 'Access is denied.' }));
    await expect(sendTestEmail(await live())).rejects.toThrow('It could not be sent. Access is denied.');
    // The refusal stays in the log, so the status card can show it.
    expect(await count()).toBe(before + 1);
  });
});
