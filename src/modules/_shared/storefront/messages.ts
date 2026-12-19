/** Questions and email sign-ups from a business's website: saved by the website, answered in the console. */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import type { EntityDef } from '@/core/modules/contract';
import { createRecord, getRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { requireId } from '../kit/services';
import { MAX_MESSAGES_A_DAY, requireRoomToday } from './limits';
import type { MessageKind, WebsiteMessage, WebsiteMessagesTable } from './tables';

export type MessageEntity = EntityDef<WebsiteMessagesTable>;

export const websiteMessageEntity = (moduleKey: string, table: WebsiteMessagesTable): MessageEntity => ({
  key: `${moduleKey}.message`,
  label: 'website message',
  labelPlural: 'Website messages',
  table,
  readPermission: 'customers.read',
  writePermission: 'customers.write',
  logHiddenFields: ['name', 'email', 'phone', 'body'],
  titleOf: (row) => (row.kind === 'subscriber' ? 'Email sign-up' : 'Question from the website'),
  listColumns: [
    { key: 'createdAt', label: 'Sent', format: 'datetime' },
    { key: 'kind', label: 'Kind' },
    { key: 'name', label: 'Name' },
    { key: 'email', label: 'Email' },
    { key: 'answeredAt', label: 'Answered', format: 'datetime' },
  ],
  searchColumns: ['name', 'email', 'body'],
});

export type NewMessage = { kind: MessageKind; name: string | null; email: string; phone: string | null; body: string | null };

/** From the website. Signing up for the emails twice is one sign-up. */
export async function saveMessage(ctx: BusinessContext, entity: MessageEntity, message: NewMessage): Promise<void> {
  const t = entity.table;
  await withScope(ctx, 'customers.write', async (s) => {
    await requireRoomToday(s, t, MAX_MESSAGES_A_DAY);
    if (message.kind === 'subscriber') {
      await takeLock(s, `${entity.key}.subscribe`);
      const [known] = await s.db.select({ id: t.id }).from(t).where(and(s.where(t, 'include'), eq(t.kind, 'subscriber'), eq(t.email, message.email))).limit(1);
      if (known) return;
    }
    await createRecord(s, entity, message);
  });
}

export const MESSAGE_FILTERS = [
  { key: 'open', label: 'To answer' },
  { key: 'all', label: 'All questions' },
  { key: 'subscribers', label: 'Email sign-ups' },
] as const;
export type MessageFilter = (typeof MESSAGE_FILTERS)[number]['key'];
export const messageFilter = (text: string | undefined): MessageFilter => MESSAGE_FILTERS.find((f) => f.key === text)?.key ?? 'open';

const openWhere = (s: Scope, t: WebsiteMessagesTable) => and(s.where(t), eq(t.kind, 'question'), isNull(t.answeredAt));

export async function listMessages(s: Scope, t: WebsiteMessagesTable, filter: MessageFilter, limit = 100): Promise<WebsiteMessage[]> {
  const where = filter === 'open' ? openWhere(s, t) : and(s.where(t), eq(t.kind, filter === 'all' ? 'question' : 'subscriber'));
  return s.db.select().from(t).where(where).orderBy(desc(t.createdAt)).limit(limit);
}

export async function countOpenMessages(s: Scope, t: WebsiteMessagesTable): Promise<number> {
  const [{ n }] = await s.db.select({ n: sql<number>`count(*)::int` }).from(t).where(openWhere(s, t));
  return n;
}

export async function answerMessage(ctx: BusinessContext, entity: MessageEntity, id: string): Promise<void> {
  requireId(id, 'message');
  await withScope(ctx, 'customers.write', async (s) => {
    const row = await getRecord(s, entity, id);
    if (row.answeredAt) return;
    await updateRecord(s, entity, id, { answeredAt: new Date(), answeredBy: ctx.actor.name });
  });
}

/** Made-up messages for test mode. */
export const seedMessages = [
  { kind: 'question' as const, name: 'Jordan Example', email: 'jordan.question@example.com', phone: '(607) 555-0177', body: 'Hi! Can I change my room number after ordering?' },
  { kind: 'subscriber' as const, name: null, email: 'sam.subscriber@example.com', phone: null, body: null },
];
