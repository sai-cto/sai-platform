/**
 * Real Estate's own mailbox, for everything the resident portal emails: sign-in codes, notices and the
 * office's alerts. Sent through Microsoft 365 as that mailbox, so replies reach the office.
 *
 *   SARE_MAIL_CLIENT_ID, SARE_MAIL_CLIENT_SECRET   the "SAI Real Estate Mail" app registration
 *   SARE_MAIL_FROM                                 the mailbox it sends as
 *   SARE_MAIL_TENANT_ID                            only if it is not MICROSOFT_TENANT_ID
 *   SARE_MAIL_RESIDENTS                            "true" = may email real residents. The owner's decision
 *
 * Until SARE_MAIL_RESIDENTS is on, only EMAIL_ALLOWED_RECIPIENTS get email (nobody, when it is empty), and
 * everyone else's is only written down (core notifications.ts). Test mode never emails anyone
 * outside that list.
 */
import { and, eq, gt, inArray } from 'drizzle-orm';
import { notifications } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { graphEmailChannel, type GraphMailbox } from '@/core/notifications/graph';
import { sendNotification, type NotificationChannel } from '@/core/notifications/notifications';
import { authorize } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { portalCodeEntity, residentNoticeEntity } from './entities';

const DAY_MS = 86_400_000;
export const FAILED_DAYS = 7;

export function residentMailbox(env: NodeJS.ProcessEnv = process.env): GraphMailbox | null {
  const tenantId = (env.SARE_MAIL_TENANT_ID || env.MICROSOFT_TENANT_ID || '').trim();
  const [clientId, clientSecret, from] = [env.SARE_MAIL_CLIENT_ID, env.SARE_MAIL_CLIENT_SECRET, env.SARE_MAIL_FROM].map((v) => v?.trim() ?? '');
  return tenantId && clientId && clientSecret && from ? { tenantId, clientId, clientSecret, from } : null;
}

const residentsOn = (env: NodeJS.ProcessEnv): boolean => env.SARE_MAIL_RESIDENTS === 'true';

/** What still has to happen before residents get email, for the managers. */
export function mailSteps(env: NodeJS.ProcessEnv = process.env): { label: string; done: boolean }[] {
  return [
    { label: 'The Real Estate mailbox is connected', done: residentMailbox(env) !== null },
    { label: 'Emailing real residents is switched on, with the owner’s approval', done: residentsOn(env) },
  ];
}

let channel: { key: string; value: NotificationChannel } | undefined;
let forTests: NotificationChannel | undefined;

/** Kept between emails, so its Microsoft sign-in is reused; made again when a setting changes. */
export function residentMail(): NotificationChannel | undefined {
  if (forTests) return forTests;
  const mailbox = residentMailbox();
  if (!mailbox) return undefined;
  const key = JSON.stringify([mailbox, residentsOn(process.env)]);
  if (channel?.key !== key) channel = { key, value: { ...graphEmailChannel(mailbox), reachesEveryone: residentsOn(process.env) } };
  return channel.value;
}

/** How every portal email is sent: through the mailbox, and before approval only to the allowed addresses. */
export function residentMailOptions(): { channel?: NotificationChannel; allowedOnly: boolean } {
  return { channel: residentMail(), allowedOnly: !residentsOn(process.env) };
}

export function setResidentMailForTests(fake: NotificationChannel | undefined): void {
  forTests = fake;
}

/** A manager checks that the mailbox works: one email, to their own address. */
export async function sendTestEmail(ctx: BusinessContext): Promise<string> {
  authorize(ctx, P.portalWrite);
  if (ctx.environment !== 'live') throw new ValidationError('Test mode does not send email. Switch to Live to try it.');
  const mail = residentMail();
  if (!mail) throw new ValidationError('The Real Estate mailbox is not connected yet.');
  const { email: recipient } = ctx.actor;
  if (!recipient) throw new ValidationError('Your account has no email address.');
  const row = await withScope({ ...ctx, permissions: new Set([...ctx.permissions, 'notifications.write']) }, 'notifications.write', (s) =>
    sendNotification(
      s,
      { recipient, subject: 'Test from Student Agencies Real Estate', body: 'This is a test from the Real Estate console. If you can read it, emails to residents will arrive the same way, from this address.', subjectType: residentNoticeEntity.key },
      // Only ever to the person who pressed the button, so the list of allowed addresses is not needed.
      { channel: { ...mail, reachesEveryone: true } },
    ),
  );
  if (row.status !== 'sent') throw new ValidationError(`It could not be sent. ${row.error ?? ''}`.trim());
  if (row.adapter !== mail.name) throw new ValidationError('This copy of the console does not send email.');
  return `Sent to ${recipient}.`;
}

/** Emails about the portal that could not be sent lately. */
export async function failedEmails(s: Scope): Promise<number> {
  authorize(s.ctx, P.portalRead);
  return s.db.$count(notifications, and(s.where(notifications), eq(notifications.status, 'failed'), inArray(notifications.subjectType, [residentNoticeEntity.key, portalCodeEntity.key]), gt(notifications.createdAt, new Date(Date.now() - FAILED_DAYS * DAY_MS))));
}
