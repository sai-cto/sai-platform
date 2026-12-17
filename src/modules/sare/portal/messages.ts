/** Messages between a resident and the office: one conversation per question or work order. */
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { sareLeaseParties, sareLeases, sarePeople, sareUnits } from '../schema';
import { ownPersonIds, type Resident } from './access';
import { conversationEntity, messageEntity } from './entities';
import { notify, tellOffice } from './notices';
import { sareConversations, sareMessages, type MessageAuthor } from './schema';

export type Conversation = typeof sareConversations.$inferSelect;
export type Message = typeof sareMessages.$inferSelect;

const MAX_BODY = 4000;
/** A person can write this many messages an hour; a stuck script cannot fill the inbox. */
const MESSAGES_PER_HOUR = 30;

function cleanBody(raw: string): string {
  const body = raw.trim();
  if (!body) throw new ValidationError('Write a message first.');
  if (body.length > MAX_BODY) throw new ValidationError('That message is too long. Please shorten it.');
  return body;
}

async function addMessage(s: Scope, conversation: Conversation, author: MessageAuthor, body: string): Promise<void> {
  const now = new Date();
  await createRecord(s, messageEntity, { conversationId: conversation.id, author, authorName: s.ctx.actor.name, body });
  await updateRecord(s, conversationEntity, conversation.id, { lastMessageAt: now, status: 'open', ...(author === 'resident' ? { residentReadAt: now } : { staffReadAt: now }) });
}

async function slowDown(s: Scope, personIds: string[]): Promise<void> {
  const [row] = await s.db
    .select({ n: sql<number>`count(*)::int` })
    .from(sareMessages)
    .innerJoin(sareConversations, eq(sareConversations.id, sareMessages.conversationId))
    .where(and(s.where(sareMessages), inArray(sareConversations.personId, personIds), eq(sareMessages.author, 'resident'), gt(sareMessages.createdAt, sql`now() - interval '1 hour'`)));
  if (row.n >= MESSAGES_PER_HOUR) throw new ValidationError('You’ve sent a lot of messages in a short time. Please call the office if it’s urgent.');
}

// ---- the resident's side ----------------------------------------------------------------------

// Written out with their table: inside a select list Drizzle drops the table's name, and "id" would mean the message's.
const conv = { id: sql.raw('"sare_conversations"."id"'), residentReadAt: sql.raw('"sare_conversations"."resident_read_at"'), staffReadAt: sql.raw('"sare_conversations"."staff_read_at"') };
const unreadForResident = sql<boolean>`exists (select 1 from sare_messages m where m.conversation_id = ${conv.id} and m.archived_at is null and m.author = 'staff' and (${conv.residentReadAt} is null or m.created_at > ${conv.residentReadAt}))`;
const unreadForStaff = sql<boolean>`exists (select 1 from sare_messages m where m.conversation_id = ${conv.id} and m.archived_at is null and m.author = 'resident' and (${conv.staffReadAt} is null or m.created_at > ${conv.staffReadAt}))`;
const lastBody = sql<string | null>`(select m.body from sare_messages m where m.conversation_id = ${conv.id} and m.archived_at is null order by m.created_at desc limit 1)`;

export function listConversations(r: Resident) {
  return withScope(r.ctx, P.portalRead, (s) =>
    s.db.select({ conversation: sareConversations, unread: unreadForResident, lastBody }).from(sareConversations).where(and(s.where(sareConversations), inArray(sareConversations.personId, ownPersonIds(r)))).orderBy(desc(sareConversations.lastMessageAt)).limit(100),
  );
}

export async function unreadMessages(r: Resident): Promise<number> {
  return withScope(r.ctx, P.portalRead, (s) => s.db.$count(sareConversations, and(s.where(sareConversations), inArray(sareConversations.personId, ownPersonIds(r)), unreadForResident)));
}

async function ownConversation(s: Scope, r: Resident, id: string): Promise<Conversation> {
  const [row] = isUuid(id) ? await s.db.select().from(sareConversations).where(and(s.where(sareConversations), eq(sareConversations.id, id), inArray(sareConversations.personId, ownPersonIds(r)))) : [];
  if (!row) throw new NotFoundError('That conversation was not found.');
  return row;
}

const messagesOf = (s: Scope, conversationId: string): Promise<Message[]> => s.db.select().from(sareMessages).where(and(s.where(sareMessages), eq(sareMessages.conversationId, conversationId))).orderBy(asc(sareMessages.createdAt));

/** Opens a conversation and marks it read. */
export function openConversation(r: Resident, id: string): Promise<{ conversation: Conversation; messages: Message[] }> {
  return withScope(r.ctx, P.portalWrite, async (s) => {
    const conversation = await ownConversation(s, r, id);
    const messages = await messagesOf(s, id);
    if (messages.some((m) => m.author === 'staff' && (!conversation.residentReadAt || m.createdAt > conversation.residentReadAt))) await updateRecord(s, conversationEntity, id, { residentReadAt: new Date() });
    return { conversation, messages };
  });
}

const tellOfficeAbout = (s: Scope, conversation: Conversation, body: string): Promise<void> =>
  tellOffice(s, { subject: `Message from ${s.ctx.actor.name}: ${conversation.subject}`, body, path: conversation.workOrderId ? `maintenance/${conversation.workOrderId}` : `portal/messages/${conversation.id}` });

export async function startConversation(r: Resident, input: { subject: string; body: string }): Promise<string> {
  const subject = input.subject.trim();
  if (subject.length < 2 || subject.length > 120) throw new ValidationError('Give your message a short subject.');
  const body = cleanBody(input.body);
  return withScope(r.ctx, P.portalWrite, async (s) => {
    await slowDown(s, ownPersonIds(r));
    const conversation = await createRecord(s, conversationEntity, { personId: r.person.id, subject, lastMessageAt: new Date() });
    await addMessage(s, conversation, 'resident', body);
    await tellOfficeAbout(s, conversation, body);
    return conversation.id;
  });
}

export async function replyAsResident(r: Resident, conversationId: string, raw: string): Promise<void> {
  const body = cleanBody(raw);
  await withScope(r.ctx, P.portalWrite, async (s) => {
    await slowDown(s, ownPersonIds(r));
    const conversation = await ownConversation(s, r, conversationId);
    await addMessage(s, conversation, 'resident', body);
    await tellOfficeAbout(s, conversation, body);
  });
}

/** The resident's conversation about one of their work orders; made with the first message. */
export async function workOrderConversation(s: Scope, personId: string, workOrderId: string): Promise<Conversation | null> {
  const [row] = await s.db.select().from(sareConversations).where(and(s.where(sareConversations), eq(sareConversations.workOrderId, workOrderId), eq(sareConversations.personId, personId)));
  return row ?? null;
}

async function ensureWorkOrderConversation(s: Scope, personId: string, order: { id: string; number: string | null }): Promise<Conversation> {
  return (await workOrderConversation(s, personId, order.id)) ?? createRecord(s, conversationEntity, { personId, workOrderId: order.id, subject: `Request #${order.number ?? ''}`.trim(), lastMessageAt: new Date() });
}

/** Inside a scope that already checked the order is this resident's (maintenance.ts). */
export async function messageAboutOrder(s: Scope, personId: string, order: { id: string; number: string | null }, raw: string): Promise<void> {
  const body = cleanBody(raw);
  await slowDown(s, [personId]);
  const conversation = await ensureWorkOrderConversation(s, personId, order);
  await addMessage(s, conversation, 'resident', body);
  await tellOfficeAbout(s, conversation, body);
}

export async function conversationMessages(s: Scope, conversation: Conversation | null, readAs: MessageAuthor | null): Promise<Message[]> {
  if (!conversation) return [];
  const messages = await messagesOf(s, conversation.id);
  const readAt = readAs === 'staff' ? conversation.staffReadAt : conversation.residentReadAt;
  if (readAs && messages.some((m) => m.author !== readAs && (!readAt || m.createdAt > readAt))) {
    await updateRecord(s, conversationEntity, conversation.id, readAs === 'staff' ? { staffReadAt: new Date() } : { residentReadAt: new Date() });
  }
  return messages;
}

// ---- the office's side ------------------------------------------------------------------------

export function officeInbox(s: Scope, filter: 'open' | 'closed' | 'unread') {
  const shown = filter === 'unread' ? unreadForStaff : eq(sareConversations.status, filter);
  return s.db
    .select({ conversation: sareConversations, unread: unreadForStaff, lastBody, firstName: sarePeople.firstName, lastName: sarePeople.lastName })
    .from(sareConversations)
    .innerJoin(sarePeople, eq(sarePeople.id, sareConversations.personId))
    .where(and(s.where(sareConversations), shown))
    .orderBy(desc(unreadForStaff), desc(sareConversations.lastMessageAt))
    .limit(200);
}

export const officeUnread = (s: Scope): Promise<number> => s.db.$count(sareConversations, and(s.where(sareConversations), unreadForStaff));

export async function officeConversation(s: Scope, id: string) {
  const [row] = isUuid(id) ? await s.db.select({ conversation: sareConversations, person: sarePeople }).from(sareConversations).innerJoin(sarePeople, eq(sarePeople.id, sareConversations.personId)).where(and(s.where(sareConversations), eq(sareConversations.id, id))) : [];
  if (!row) throw new NotFoundError('That conversation was not found.');
  return { ...row, messages: await messagesOf(s, id) };
}

export function markReadByOffice(ctx: BusinessContext, id: string): Promise<void> {
  return withScope(ctx, P.portalWrite, async (s) => {
    const { conversation } = await officeConversation(s, id);
    await updateRecord(s, conversationEntity, conversation.id, { staffReadAt: new Date() });
  });
}

async function tellResident(s: Scope, conversation: Conversation, body: string): Promise<void> {
  const path = conversation.workOrderId ? `maintenance/${conversation.workOrderId}` : `messages/${conversation.id}`;
  await notify(s, { personIds: [conversation.personId], kind: 'message', title: conversation.workOrderId ? `New message about ${conversation.subject.toLowerCase()}` : `New message: ${conversation.subject}`, body: body.length > 280 ? `${body.slice(0, 280).trimEnd()}…` : body, path });
}

export async function replyAsOffice(ctx: BusinessContext, conversationId: string, raw: string): Promise<void> {
  const body = cleanBody(raw);
  await withScope(ctx, P.portalWrite, async (s) => {
    const { conversation } = await officeConversation(s, conversationId);
    await addMessage(s, conversation, 'staff', body);
    await tellResident(s, conversation, body);
  });
}

/** A work order's conversation with the resident who asked, for its page in the console. Marks it read. */
export function orderThread(ctx: BusinessContext, order: { id: string; residentId: string | null }): Promise<Message[]> {
  if (!order.residentId) return Promise.resolve([]);
  const personId = order.residentId;
  return withScope(ctx, P.portalWrite, async (s) => conversationMessages(s, await workOrderConversation(s, personId, order.id), 'staff'));
}

export async function writeAboutOrder(ctx: BusinessContext, order: { id: string; number: string | null; residentId: string | null }, raw: string): Promise<void> {
  const body = cleanBody(raw);
  if (!order.residentId) throw new ValidationError('This work order did not come from a resident.');
  const personId = order.residentId;
  await withScope(ctx, P.portalWrite, async (s) => {
    const conversation = await ensureWorkOrderConversation(s, personId, order);
    await addMessage(s, conversation, 'staff', body);
    await tellResident(s, conversation, body);
  });
}

/** A new message from the office to one resident. */
export async function writeToResident(ctx: BusinessContext, input: { personId: string; subject: string; body: string }): Promise<string> {
  const body = cleanBody(input.body);
  const subject = input.subject.trim();
  if (subject.length < 2 || subject.length > 120) throw new ValidationError('Give the message a short subject.');
  return withScope(ctx, P.portalWrite, async (s) => {
    const [person] = isUuid(input.personId) ? await s.db.select({ id: sarePeople.id }).from(sarePeople).where(and(s.where(sarePeople), eq(sarePeople.id, input.personId))) : [];
    if (!person) throw new ValidationError('Choose a resident.');
    const conversation = await createRecord(s, conversationEntity, { personId: person.id, subject, lastMessageAt: new Date() });
    await addMessage(s, conversation, 'staff', body);
    await tellResident(s, conversation, body);
    return conversation.id;
  });
}

export function setConversationStatus(ctx: BusinessContext, id: string, status: 'open' | 'closed'): Promise<void> {
  return withScope(ctx, P.portalWrite, async (s) => {
    const { conversation } = await officeConversation(s, id);
    await updateRecord(s, conversationEntity, conversation.id, { status, staffReadAt: new Date() });
  });
}

/** People on leases running or coming, for "write to" lists: "Ana Lee, A101". */
export async function residentOptions(s: Scope): Promise<{ id: string; label: string }[]> {
  const rows = await s.db
    .select({ id: sarePeople.id, firstName: sarePeople.firstName, lastName: sarePeople.lastName, unit: sareUnits.name, role: sareLeaseParties.role })
    .from(sareLeaseParties)
    .innerJoin(sarePeople, and(eq(sarePeople.id, sareLeaseParties.personId), isNull(sarePeople.archivedAt)))
    .innerJoin(sareLeases, eq(sareLeases.id, sareLeaseParties.leaseId))
    .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
    .where(and(s.where(sareLeaseParties), isNull(sareLeases.archivedAt), or(inArray(sareLeases.status, ['current', 'notice', 'future']))))
    .orderBy(asc(sarePeople.lastName), asc(sarePeople.firstName));
  const seen = new Map<string, string>();
  for (const row of rows) if (!seen.has(row.id)) seen.set(row.id, `${`${row.firstName} ${row.lastName}`.trim()}, ${row.unit}${row.role === 'cosigner' ? ' (co-signer)' : ''}`);
  return [...seen].map(([id, label]) => ({ id, label }));
}
