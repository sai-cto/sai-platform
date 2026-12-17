/**
 * Telling residents things: a notice in the portal (the bell), and an email beside it when they want
 * that kind of email. Emails go out after the change is saved, one by one, so a slow or failed email
 * never holds up or undoes what it is about.
 *
 * While the portal is switched off nobody is told anything, so managers can work as before.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { isUuid } from '@/core/ids';
import { afterCommit, withScope, type Scope } from '@/core/db/scope';
import { siteUrl } from '@/core/demo/pilot';
import { sendNotification } from '@/core/notifications/notifications';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { sarePeople } from '../schema';
import { loadSettings } from '../settings';
import { cleanEmail } from './auth';
import { ownPersonIds, type Account, type Resident } from './access';
import { portalUrl } from './config';
import { residentNoticeEntity } from './entities';
import { residentMail } from './mail';
import { sarePortalAccounts, sareResidentNotices, type NoticeKind } from './schema';

export type Notice = {
  personIds: string[];
  kind: NoticeKind;
  title: string;
  body?: string;
  path?: string;
  /** With a key, each person gets it at most once. */
  dedupeKey?: string;
  /** false = only in the portal. */
  email?: boolean;
};

const WANTS: Record<NoticeKind, keyof Account | null> = {
  rent: 'emailRent', payment: 'emailRent', maintenance: 'emailMaintenance', message: 'emailMessages', announcement: 'emailAnnouncements', document: 'emailAnnouncements', lease: null,
};

/**
 * Telling the resident is part of the change itself: a manager who may schedule a repair or refund a
 * payment may not also need the permission to write to residents. Only notify() uses this.
 */
function asMessenger(s: Scope): Scope {
  return { ...s, ctx: { ...s.ctx, permissions: new Set([...s.ctx.permissions, P.portalRead, P.portalWrite, 'notifications.write']) } };
}

/** Returns how many people were told (already-told ones are not counted). */
export async function notify(caller: Scope, notice: Notice): Promise<number> {
  const s = asMessenger(caller);
  const settings = await loadSettings(s.ctx);
  const personIds = [...new Set(notice.personIds)];
  if (!settings.residentPortal || !personIds.length) return 0;
  const told = notice.dedupeKey
    ? await s.db.select({ personId: sareResidentNotices.personId }).from(sareResidentNotices).where(and(s.where(sareResidentNotices, 'include'), eq(sareResidentNotices.dedupeKey, notice.dedupeKey), inArray(sareResidentNotices.personId, personIds)))
    : [];
  const fresh = personIds.filter((id) => !told.some((t) => t.personId === id));
  for (const personId of fresh) {
    await createRecord(s, residentNoticeEntity, { personId, kind: notice.kind, title: notice.title, body: notice.body ?? '', path: notice.path ?? '', dedupeKey: notice.dedupeKey ?? null });
  }
  if (notice.email !== false && fresh.length) {
    const addresses = await addressesFor(s, fresh, notice.kind);
    if (addresses.length) afterCommit(s, () => emailAll(s.ctx, addresses, notice));
  }
  return fresh.length;
}

/** Only people who use the portal get its emails, and only the kinds they left on. */
async function addressesFor(s: Scope, personIds: string[], kind: NoticeKind): Promise<string[]> {
  const people = await s.db.select({ email: sarePeople.email }).from(sarePeople).where(and(s.where(sarePeople), inArray(sarePeople.id, personIds)));
  const emails = [...new Set(people.map((p) => cleanEmail(p.email ?? '')).filter((e): e is string => e !== null))];
  if (!emails.length) return [];
  const accounts = await s.db.select().from(sarePortalAccounts).where(and(s.where(sarePortalAccounts), inArray(sarePortalAccounts.email, emails), isNull(sarePortalAccounts.disabledAt)));
  const wants = WANTS[kind];
  return accounts.filter((a) => wants === null || a[wants] === true).map((a) => a.email);
}

/** A few at a time: Microsoft 365 takes four at once per mailbox, and each holds a database connection. */
const AT_ONCE = 3;

async function emailAll(ctx: BusinessContext, addresses: string[], notice: Notice): Promise<void> {
  for (let i = 0; i < addresses.length; i += AT_ONCE) await Promise.all(addresses.slice(i, i + AT_ONCE).map((recipient) => emailOne(ctx, recipient, notice)));
}

async function emailOne(ctx: BusinessContext, recipient: string, notice: Notice): Promise<void> {
  const body = `${notice.body ? `${notice.body}\n\n` : ''}Open it in your resident portal:\n${portalUrl(notice.path)}\n\nStudent Agencies Real Estate\n\nYou can choose which emails you get under Profile in the portal.`;
  try {
    await withScope(ctx, 'notifications.write', (s) => sendNotification(s, { recipient, subject: notice.title, body, subjectType: residentNoticeEntity.key }, { channel: residentMail() }));
  } catch (error) {
    console.error('A resident email could not be sent:', error instanceof Error ? error.message : error);
  }
}

/**
 * An email to the office address in Settings: a new repair request or message, so nobody has to keep
 * the console open to notice one. Without an address there, the console is the only place it shows.
 */
export async function tellOffice(caller: Scope, news: { subject: string; body: string; path: string }): Promise<void> {
  const s = asMessenger(caller);
  const { officeEmail } = await loadSettings(s.ctx);
  if (!officeEmail) return;
  const link = `${siteUrl()}/console/${s.ctx.business.slug}/${s.ctx.environment}/app/${news.path}`;
  afterCommit(s, async () => {
    try {
      await withScope(s.ctx, 'notifications.write', (inner) => sendNotification(inner, { recipient: officeEmail, subject: news.subject, body: `${news.body}\n\nOpen it in the console:\n${link}`, subjectType: residentNoticeEntity.key }, { channel: residentMail() }));
    } catch (error) {
      console.error('The office could not be emailed:', error instanceof Error ? error.message : error);
    }
  });
}

export async function listNotices(r: Resident, limit = 40) {
  return withScope(r.ctx, P.portalRead, async (s) => {
    const mine = and(s.where(sareResidentNotices), inArray(sareResidentNotices.personId, ownPersonIds(r)));
    const [rows, unread] = await Promise.all([
      s.db.select().from(sareResidentNotices).where(mine).orderBy(desc(sareResidentNotices.createdAt)).limit(limit),
      s.db.$count(sareResidentNotices, and(mine, isNull(sareResidentNotices.readAt))),
    ]);
    return { rows, unread };
  });
}

/** Opens one notice: marks it read and says where it leads. */
export async function openNotice(r: Resident, id: string): Promise<string> {
  if (!isUuid(id)) return '';
  return withScope(r.ctx, P.portalWrite, async (s) => {
    const [row] = await s.db.select().from(sareResidentNotices).where(and(s.where(sareResidentNotices), eq(sareResidentNotices.id, id), inArray(sareResidentNotices.personId, ownPersonIds(r))));
    if (!row) return '';
    if (!row.readAt) await updateRecord(s, residentNoticeEntity, row.id, { readAt: new Date() });
    return row.path;
  });
}

export async function markNoticesRead(r: Resident): Promise<void> {
  await withScope(r.ctx, P.portalWrite, async (s) => {
    const rows = await s.db.select({ id: sareResidentNotices.id }).from(sareResidentNotices).where(and(s.where(sareResidentNotices), inArray(sareResidentNotices.personId, ownPersonIds(r)), isNull(sareResidentNotices.readAt)));
    for (const row of rows) await updateRecord(s, residentNoticeEntity, row.id, { readAt: new Date() });
  });
}
