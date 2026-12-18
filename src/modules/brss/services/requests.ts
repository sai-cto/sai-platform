/**
 * What visitors of the customer website send without an order: questions from the Contact page and
 * campus move requests from the Services page. Both land in the console for the managers (Messages,
 * Campus moves), and both email the managers; a move request also sends the customer a copy.
 */
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { customers } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError } from '@/core/errors';
import { nextRecordNumber } from '@/core/records/numbering';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { messageEntity, moveRequestEntity } from '../entities';
import { P } from '../permissions';
import { brssMessages, brssMoveRequests } from '../schema';
import { PAGE_SIZE, blankToNull, isUuid, oneOf } from './common';
import { alertManagers, deliver } from './outbox';

export const MESSAGE_STATUSES = ['new', 'answered', 'closed'] as const;
export const MESSAGE_STATUS_LABELS: Record<(typeof MESSAGE_STATUSES)[number], string> = { new: 'New', answered: 'Answered', closed: 'Closed' };

/** At most this many requests from one email address in an hour; a double click counts once. */
const PER_HOUR = 3;
const HOUR = 3_600_000;

async function customerWithEmail(s: Scope, email: string): Promise<string | null> {
  const [row] = await s.db.select({ id: customers.id }).from(customers).where(and(s.where(customers), eq(sql`lower(trim(${customers.email}))`, email.toLowerCase()))).orderBy(desc(customers.createdAt)).limit(1);
  return row?.id ?? null;
}

export type NewMessage = { name: string; email: string; subject: string; body: string };
export type Saved = { status: 'saved'; number: string } | { status: 'too-many' };

export function saveMessage(ctx: BusinessContext, input: NewMessage, now = new Date()): Promise<Saved> {
  return withScope(ctx, P.movesManage, async (s) => {
    await takeLock(s, `brss-message:${input.email.toLowerCase()}`);
    const recent = await s.db.select().from(brssMessages).where(and(s.where(brssMessages), eq(sql`lower(${brssMessages.email})`, input.email.toLowerCase()), gt(brssMessages.createdAt, new Date(now.getTime() - HOUR))));
    const same = recent.find((m) => m.subject === input.subject && m.body === input.body);
    if (same) return { status: 'saved', number: same.messageNumber };
    if (recent.length >= PER_HOUR) return { status: 'too-many' };
    const [messageNumber] = await nextRecordNumber(s, messageEntity, brssMessages.messageNumber, 'WM');
    await createRecord(s, messageEntity, { messageNumber, customerId: await customerWithEmail(s, input.email), ...input });
    await alertManagers(s, `Website message ${messageNumber}: ${input.subject}`, `A question came in from the Contact page.\n\nFrom: ${input.name}\nEmail: ${input.email}\nSubject: ${input.subject}\n\n${input.body}`);
    return { status: 'saved', number: messageNumber };
  });
}

export function listMessages(ctx: BusinessContext, f: { status?: string; page: number }) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const status = MESSAGE_STATUSES.find((value) => value === f.status);
    const where = and(s.where(brssMessages), status ? eq(brssMessages.status, status) : undefined);
    const rows = await s.db.select().from(brssMessages).where(where).orderBy(desc(brssMessages.createdAt)).limit(PAGE_SIZE).offset((f.page - 1) * PAGE_SIZE);
    return { rows, total: await s.db.$count(brssMessages, where) };
  });
}

export function getMessage(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.ordersRead, async (s) => {
    if (!isUuid(id)) throw new NotFoundError();
    const [row] = await s.db.select().from(brssMessages).where(and(s.where(brssMessages), eq(brssMessages.id, id))).limit(1);
    if (!row) throw new NotFoundError();
    return row;
  });
}

export function updateMessage(ctx: BusinessContext, id: string, raw: { status?: string; notes?: string }) {
  return withScope(ctx, P.movesManage, (s) => updateRecord(s, messageEntity, id, { status: oneOf(raw.status, MESSAGE_STATUSES, 'a status'), notes: blankToNull(raw.notes, 2000) }));
}

// ---- campus moves --------------------------------------------------------------------------------------

export type WebMoveRequest = {
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  fromPlace: string;
  toPlace: string;
  moveDate: string;
  /** What is moving, the boxes wanted and the time window, one line each. */
  details: [string, string][];
  notes: string | null;
  customerId: string | null;
};

const longDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

export function saveMoveRequest(ctx: BusinessContext, input: WebMoveRequest, now = new Date()): Promise<Saved> {
  return withScope(ctx, P.movesManage, async (s) => {
    const email = input.contactEmail.toLowerCase();
    await takeLock(s, `brss-move-request:${email}`);
    const recent = await s.db.select().from(brssMoveRequests).where(and(s.where(brssMoveRequests), eq(sql`lower(${brssMoveRequests.contactEmail})`, email), gt(brssMoveRequests.createdAt, new Date(now.getTime() - HOUR))));
    const whatIsMoving = input.details.map(([label, value]) => `${label}: ${value}`).join('\n');
    const same = recent.find((m) => m.moveDate === input.moveDate && m.fromBuilding === input.fromPlace && m.toBuilding === input.toPlace && m.whatIsMoving === whatIsMoving);
    if (same) return { status: 'saved', number: same.requestNumber };
    if (recent.length >= PER_HOUR) return { status: 'too-many' };
    const [requestNumber] = await nextRecordNumber(s, moveRequestEntity, brssMoveRequests.requestNumber, 'MR');
    const customerId = input.customerId ?? (await customerWithEmail(s, email));
    await createRecord(s, moveRequestEntity, {
      requestNumber,
      customerId,
      contactName: input.contactName,
      contactEmail: input.contactEmail,
      contactPhone: input.contactPhone,
      fromBuilding: input.fromPlace,
      toBuilding: input.toPlace,
      moveDate: input.moveDate,
      whatIsMoving,
      notes: input.notes ? `From the customer: ${input.notes}` : null,
    });
    const date = longDate.format(new Date(`${input.moveDate}T12:00:00Z`));
    const rows: [string, string][] = [['Move date', date], ...input.details, ['From', input.fromPlace], ['To', input.toPlace], ['Name', input.contactName], ['Email', input.contactEmail], ['Phone', input.contactPhone], ['Anything else', input.notes ?? '-']];
    const list = (mark: string) => rows.map(([label, value]) => `${mark}${label}: ${value}`).join('\n');
    await alertManagers(s, `New campus move request ${requestNumber}: ${date}`, `A new campus move request came in from the website.\n\nRequest: ${requestNumber}\n\n${list('')}\nExisting customer: ${customerId ? 'yes' : 'no match for this email'}\n\nNext: contact the customer, then set the Status in the console (Campus moves).`);
    // Anyone can type anybody's address here, so a visitor who is not logged in gets an answer with
    // none of their own words in it: our mailbox must not carry strangers' messages.
    const known = input.customerId !== null;
    const summary = known ? list('- ') : rows.slice(0, 2).map(([label, value]) => `- ${label}: ${value}`).join('\n');
    await deliver(s, {
      channel: 'email',
      template: 'Campus move request received',
      to: input.contactEmail,
      subject: `We got your campus move request (${requestNumber})`,
      body: `Hi ${known ? input.contactName.split(/\s+/)[0] : 'there'},\n\nThanks for your campus move request. We'll contact you within 1 business day with a quote. Nothing is booked or charged yet.\n\nYour request number is ${requestNumber}.\n\nWhat you asked for\n${summary}\n\nNeed to change something? Reply to this email, or call or text us at (607) 524-3130.`,
    });
    return { status: 'saved', number: requestNumber };
  });
}
