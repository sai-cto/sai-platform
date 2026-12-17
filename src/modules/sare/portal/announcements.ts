/** Building news: managers write it, everyone who lives in the building gets it. */
import { and, desc, eq, gte, inArray, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { archiveRecord, createRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { isDay } from '../billing-rules';
import { P } from '../permissions';
import { sareLeaseParties, sareLeases, sareProperties, sareUnits } from '../schema';
import { today } from '../services/portfolio';
import type { Resident } from './access';
import { announcementEntity } from './entities';
import { notify } from './notices';
import { sareAnnouncements, type AnnouncementKind } from './schema';

export type Announcement = typeof sareAnnouncements.$inferSelect;
export const ANNOUNCEMENT_KINDS: { key: AnnouncementKind; label: string }[] = [
  { key: 'general', label: 'News' },
  { key: 'maintenance', label: 'Building work' },
  { key: 'event', label: 'Event' },
  { key: 'urgent', label: 'Urgent' },
];

/** People living in a property now (or in any property), never co-signers. */
export async function peopleLivingIn(s: Scope, propertyId: string | null): Promise<string[]> {
  const rows = await s.db
    .selectDistinct({ personId: sareLeaseParties.personId })
    .from(sareLeaseParties)
    .innerJoin(sareLeases, and(eq(sareLeases.id, sareLeaseParties.leaseId), isNull(sareLeases.archivedAt)))
    .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
    .where(and(s.where(sareLeaseParties), inArray(sareLeases.status, ['current', 'notice']), inArray(sareLeaseParties.role, ['resident', 'occupant']), propertyId ? eq(sareUnits.propertyId, propertyId) : undefined));
  return rows.map((r) => r.personId);
}

const input = z.object({
  title: z.string().trim().min(3, 'Give it a title').max(120, 'Use a shorter title'),
  body: z.string().trim().min(5, 'Write what residents should know').max(5000, 'That is too long for an announcement'),
  kind: z.enum(['general', 'maintenance', 'urgent', 'event'], { message: 'Choose a kind' }),
  propertyId: z.union([z.literal(''), z.uuid()]),
  showUntil: z.string().refine((d) => d === '' || isDay(d), 'Choose a date'),
  email: z.boolean(),
});

export async function publishAnnouncement(ctx: BusinessContext, raw: unknown): Promise<{ announcement: Announcement; people: number }> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const { title, body, kind, showUntil, email } = parsed.data;
  const propertyId = parsed.data.propertyId || null;
  if (showUntil && showUntil < today()) throw new ValidationError('The last day to show it has passed already.');
  return withScope(ctx, P.portalWrite, async (s) => {
    if (propertyId) {
      const found = await s.db.$count(sareProperties, and(s.where(sareProperties), eq(sareProperties.id, propertyId)));
      if (!found) throw new ValidationError('Choose a property from the list.');
    }
    const announcement = await createRecord(s, announcementEntity, { title, body, kind, propertyId, publishedAt: new Date(), showUntil: showUntil || null });
    const people = await notify(s, { personIds: await peopleLivingIn(s, propertyId), kind: 'announcement', title, body, path: `messages/news/${announcement.id}`, dedupeKey: `news:${announcement.id}`, email });
    return { announcement, people };
  });
}

export function withdrawAnnouncement(ctx: BusinessContext, id: string): Promise<void> {
  return withScope(ctx, P.portalWrite, (s) => archiveRecord(s, announcementEntity, id));
}

export function listAnnouncements(s: Scope) {
  return s.db
    .select({ announcement: sareAnnouncements, property: sareProperties.name })
    .from(sareAnnouncements)
    .leftJoin(sareProperties, eq(sareProperties.id, sareAnnouncements.propertyId))
    .where(s.where(sareAnnouncements))
    .orderBy(desc(sareAnnouncements.publishedAt))
    .limit(100);
}

function forResident(r: Resident) {
  const properties = [...new Set(r.leases.filter((l) => l.livesThere && l.status !== 'past').map((l) => l.property.id))];
  return properties.length ? or(isNull(sareAnnouncements.propertyId), inArray(sareAnnouncements.propertyId, properties)) : null;
}

/** News for this resident, newest first; `current` leaves out what is past its last day. */
export async function newsFor(r: Resident, options: { current?: boolean; limit?: number } = {}): Promise<Announcement[]> {
  const mine = forResident(r);
  if (!mine) return [];
  return withScope(r.ctx, P.portalRead, (s) =>
    s.db.select().from(sareAnnouncements).where(and(s.where(sareAnnouncements), mine, options.current ? or(isNull(sareAnnouncements.showUntil), gte(sareAnnouncements.showUntil, today())) : undefined)).orderBy(desc(sareAnnouncements.publishedAt)).limit(options.limit ?? 50),
  );
}
