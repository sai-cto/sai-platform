/**
 * HHMC's automatic emails (reminders, receipts, "your estimate is ready") go out from the Hired
 * Hands Microsoft 365 mailbox, like the emails a manager sends by hand, once that mailbox is
 * connected (HHMC_MAIL_PROVIDER=graph). Before that, and in automated tests, they use the
 * platform's email channel as before. The platform's rules still apply either way: Test mode and
 * the demo never send, and an allow-list (EMAIL_ALLOWED_RECIPIENTS) limits who gets real email.
 */
import { randomUUID } from 'node:crypto';
import type { Scope } from '@/core/db/scope';
import { sendNotification, type NotificationChannel, type OutgoingMessage } from '@/core/notifications/notifications';
import { mailChannel, mailFrom, type MailChannel } from './channel';
import { bodyHtml } from './compose';

/** The mailbox as a platform email channel, or null when it is not connected. Fakes never stand in for it. */
export function hhmcNotificationChannel(mail: MailChannel | null = mailChannel()): NotificationChannel | null {
  if (!mail || mail.name === 'fake') return null;
  return {
    name: mail.name,
    async send(message) {
      const result = await mail.send({
        from: mailFrom(),
        to: [message.recipient],
        cc: [],
        subject: message.subject,
        html: bodyHtml(message.body, null),
        attachments: [],
        trackingId: randomUUID(),
      });
      return result.ok ? { ok: true } : { ok: false, error: result.error };
    },
  };
}

/** sendNotification through the Hired Hands mailbox when it is connected. */
export function sendHhmcNotification(s: Scope, input: OutgoingMessage & { subjectType?: string; subjectId?: string }) {
  return sendNotification(s, input, { channel: hhmcNotificationChannel() ?? undefined });
}
