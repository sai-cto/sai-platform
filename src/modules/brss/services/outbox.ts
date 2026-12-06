/**
 * The outbox: emails and texts the app WOULD send. Nothing is sent in this phase.
 *
 * deliver() is the one place a later phase plugs a real email or SMS service into. Today it
 * only saves the message (status "logged") so a manager can read exactly what would go out.
 * There are no API keys and no network calls here.
 */
import { and, desc, eq } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { createRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { APPOINTMENT_TYPE_LABELS } from '../constants';
import { outboxEntity } from '../entities';
import { P } from '../permissions';
import { formatLongDay } from '../rules';
import { brssOutbox, type AppointmentType } from '../schema';
import { PAGE_SIZE } from './common';

export type Message = { channel: 'email' | 'sms'; template: string; to: string | null; subject: string; body: string; orderId?: string | null; appointmentId?: string | null };

const SIGN_OFF = '\n\nBig Red Shipping & Storage\n(607) 524-3130 · brss@studentagencies.com';
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** The later-phase seam: replace the body of this function to really send. */
export async function deliver(s: Scope, message: Message): Promise<void> {
  await createRecord(s, outboxEntity, {
    channel: message.channel,
    template: message.template,
    toAddress: message.to ?? '',
    subject: message.subject,
    body: message.body,
    orderId: message.orderId ?? null,
    appointmentId: message.appointmentId ?? null,
    status: 'logged',
  });
}

type VisitInfo = { type: AppointmentType; day: string | null; timeWindow: string | null; building?: string | null; contactName?: string | null };
const when = (v: VisitInfo) => `${v.day ? formatLongDay(v.day) : 'a date to be set'}${v.timeWindow ? `, ${v.timeWindow}` : ''}`;
const hello = (name?: string | null) => `Hi${name ? ` ${name.split(' ')[0]}` : ''},`;

export const templates = {
  appointmentConfirmed: (v: VisitInfo, orderNumber: string) => ({
    template: 'Appointment confirmed',
    subject: `Your ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} is confirmed: ${when(v)}`,
    body: `${hello(v.contactName)}\n\nYour ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} for order ${orderNumber} is confirmed for ${when(v)}${v.building ? ` at ${v.building}` : ''}. Our crew arrives inside that two-hour window.${SIGN_OFF}`,
  }),
  appointmentBooked: (v: VisitInfo, orderNumber: string) => ({
    template: 'Appointment booked',
    subject: `We received your ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} request: ${when(v)}`,
    body: `${hello(v.contactName)}\n\nWe have your ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} request for order ${orderNumber}: ${when(v)}${v.building ? ` at ${v.building}` : ''}. We will confirm it shortly.${SIGN_OFF}`,
  }),
  appointmentMoved: (v: VisitInfo, orderNumber: string, feeCents: number) => ({
    template: 'Appointment rescheduled',
    subject: `Your ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} moved to ${when(v)}`,
    body: `${hello(v.contactName)}\n\nYour ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} for order ${orderNumber} is now ${when(v)}.${feeCents > 0 ? ` Because the change was made inside 48 hours, a late reschedule fee of ${money(feeCents)} plus tax was added to your order.` : ''}${SIGN_OFF}`,
  }),
  appointmentCancelled: (v: VisitInfo, orderNumber: string, feeCents: number) => ({
    template: 'Appointment cancelled',
    subject: `Your ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} on ${when(v)} was cancelled`,
    body: `${hello(v.contactName)}\n\nYour ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} for order ${orderNumber} on ${when(v)} was cancelled.${feeCents > 0 ? ` Because it was cancelled inside 48 hours, a late cancellation fee of ${money(feeCents)} plus tax was added to your order.` : ''}${SIGN_OFF}`,
  }),
  noShow: (v: VisitInfo, orderNumber: string, feeCents: number) => ({
    template: 'Missed appointment',
    subject: `We missed you: ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} on ${when(v)}`,
    body: `${hello(v.contactName)}\n\nOur crew came for your ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} (order ${orderNumber}) on ${when(v)} and could not reach you.${feeCents > 0 ? ` A missed-appointment fee of ${money(feeCents)} plus tax was added to your order.` : ''} Please call us to rebook.${SIGN_OFF}`,
  }),
  reminder: (v: VisitInfo, orderNumber: string, which: 'in one week' | 'tomorrow') => ({
    template: `Reminder: ${which}`,
    subject: `Reminder: your ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} is ${which} (${when(v)})`,
    body: `${hello(v.contactName)}\n\nA reminder that your ${APPOINTMENT_TYPE_LABELS[v.type].toLowerCase()} for order ${orderNumber} is ${which}: ${when(v)}${v.building ? ` at ${v.building}` : ''}.${SIGN_OFF}`,
  }),
  receipt: (orderNumber: string, lines: { description: string; totalCents: number }[], amountText: string, method: string) => ({
    template: 'Receipt',
    subject: `Your receipt for order ${orderNumber}`,
    body: `Thank you. Here is your receipt for order ${orderNumber}.\n\n${lines.map((l) => `${l.description}: ${money(l.totalCents)}`).join('\n')}\n\n${amountText}\n\nPaid by: ${method}${SIGN_OFF}`,
  }),
  storageEnding: (orderNumber: string, endDay: string, final: boolean) => ({
    template: final ? 'Storage ends: final warning' : 'Storage ends: notice',
    subject: final ? `Final reminder: your storage ends ${formatLongDay(endDay)}` : `Your storage ends ${formatLongDay(endDay)}: schedule your delivery`,
    body: `Hi,\n\nThe storage on order ${orderNumber} ends on ${formatLongDay(endDay)}. Please schedule your delivery, or contact us to extend your storage.${SIGN_OFF}`,
  }),
};

export function listOutbox(ctx: BusinessContext, input: { page: number; orderId?: string }) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const where = and(s.where(brssOutbox), input.orderId ? eq(brssOutbox.orderId, input.orderId) : undefined);
    const rows = await s.db.select().from(brssOutbox).where(where).orderBy(desc(brssOutbox.createdAt)).limit(PAGE_SIZE).offset((input.page - 1) * PAGE_SIZE);
    const total = await s.db.$count(brssOutbox, where);
    return { rows, total };
  });
}

export function getOutboxMessage(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const [row] = await s.db.select().from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.id, id))).limit(1);
    return row ?? null;
  });
}
