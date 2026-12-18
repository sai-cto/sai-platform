/**
 * The reminder emails (docs/brss/emails.md), queued by the scheduled task brss.email-reminders:
 *
 *   - a week before each confirmed visit ("In one week: ...");
 *   - the day before ("Tomorrow: ...", or for a pickup "less than 24 hours away");
 *   - storage ending: a notice 14 to 8 days before the end and a final one in the last 2 days,
 *     unless a delivery is booked (rules.ts storageEndDue).
 *
 * Each is queued once only (its dedupe key), to go from 9 AM New York time, and waits in Emails
 * like every automatic email. A visit reminder is checked again when it is sent: if the visit
 * moved, was cancelled or is done, it is skipped.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { withScope } from '@/core/db/scope';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { addDays, appointmentStart } from '../rules';
import { brssAppointments, brssOrders } from '../schema';
import { today } from './common';
import { deliver, templates } from './outbox';
import { storageEnding } from './reports';
import { loadSettings } from './settings';

/** Reminders go out from this time of the morning (New York). */
const MORNING = '9 AM';

export function reminderKey(which: 'week' | 'day', appointmentId: string, day: string): string {
  return `reminder-${which}:${appointmentId}:${day}`;
}

export async function queueReminderEmails(ctx: BusinessContext, now: Date = new Date()): Promise<string> {
  return withScope(ctx, P.ordersWrite, async (s) => {
    const settings = await loadSettings(s);
    const day = today(now);
    const morning = appointmentStart(day, MORNING)!.getTime();
    const sendAt = new Date(Math.max(now.getTime() + settings.emailDelayMinutes * 60_000, morning));
    let week = 0;
    let dayBefore = 0;
    let storage = 0;

    if (settings.sendReminderEmails) {
      const visits = await s.db
        .select({ visit: brssAppointments, orderNumber: brssOrders.orderNumber })
        .from(brssAppointments)
        .innerJoin(brssOrders, eq(brssOrders.id, brssAppointments.orderId))
        .where(and(s.where(brssAppointments), s.where(brssOrders), eq(brssAppointments.status, 'confirmed'), inArray(brssAppointments.day, [addDays(day, 1), addDays(day, 7)]), inArray(brssOrders.status, ['open', 'activated'])))
        .limit(2000);
      for (const { visit, orderNumber } of visits) {
        const which = visit.day === addDays(day, 7) ? 'week' : 'day';
        const text = which === 'week' ? templates.reminderWeek(visit, orderNumber) : templates.reminderDay(visit, orderNumber);
        const queued = await deliver(s, { channel: 'email', to: visit.contactEmail, orderId: visit.orderId, appointmentId: visit.id, dedupeKey: reminderKey(which, visit.id, visit.day!), sendAt, ...text });
        if (queued && which === 'week') week += 1;
        else if (queued) dayBefore += 1;
      }
    }

    if (settings.sendStorageEndEmails) {
      for (const row of await storageEnding(s, day)) {
        if (row.due !== 'notice' && row.due !== 'final_warning') continue;
        const end = row.order.storageExpirationDate!;
        const final = row.due === 'final_warning';
        const firstName = row.customer.split(' ')[0] || null;
        const queued = await deliver(s, { channel: 'email', to: row.email, orderId: row.order.id, dedupeKey: `storage-${final ? 'final' : 'notice'}:${row.order.id}:${end}`, sendAt, ...templates.storageEnding(row.order.orderNumber, end, final, firstName) });
        if (queued) storage += 1;
      }
    }
    return `queued: week ${week}, day before ${dayBefore}, storage end ${storage}`;
  });
}
