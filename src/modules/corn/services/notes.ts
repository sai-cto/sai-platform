/** Notes on a dedication, an ad or a yearbook page. */
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { createRecord, getRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { adEntity, dedicationEntity, noteEntity, pageEntity } from '../entities';
import { P } from '../permissions';
import { cornNotes } from '../schema';
import { check, requireId } from './common';

/** Exactly one of the three. */
export type NoteSubject = { dedicationId: string } | { adId: string } | { pageId: string };
export type NoteRow = typeof cornNotes.$inferSelect;

export function notesFor(s: Scope, subject: NoteSubject): Promise<NoteRow[]> {
  const on = 'dedicationId' in subject ? eq(cornNotes.dedicationId, subject.dedicationId) : 'adId' in subject ? eq(cornNotes.adId, subject.adId) : eq(cornNotes.pageId, subject.pageId);
  return s.db.select().from(cornNotes).where(and(s.where(cornNotes), on)).orderBy(desc(cornNotes.createdAt)).limit(200);
}

const noteBody = z.string().trim().min(1, 'Write the note first.').max(4000, 'That note is too long (at most 4,000 characters).');

export async function addNote(ctx: BusinessContext, subject: NoteSubject, raw: string): Promise<NoteRow> {
  const body = check(noteBody, raw);
  // Only the one subject that is checked below is stored, whatever else the request carried.
  const [entity, id, about] =
    'dedicationId' in subject
      ? ([dedicationEntity, subject.dedicationId, { dedicationId: subject.dedicationId }] as const)
      : 'adId' in subject
        ? ([adEntity, subject.adId, { adId: subject.adId }] as const)
        : ([pageEntity, subject.pageId, { pageId: subject.pageId }] as const);
  requireId(id, entity.label);
  return withScope(ctx, P.deskWrite, async (s) => {
    // Also checks that this person may see what the note is about.
    await getRecord(s, entity as typeof dedicationEntity, id);
    return createRecord(s, noteEntity, { ...about, body, authorName: ctx.actor.name });
  });
}
