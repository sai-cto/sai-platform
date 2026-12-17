/** Yearbook production: sections, their pages, who has each one and what it still needs. */
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { pageEntity, sectionEntity } from '../entities';
import { P } from '../permissions';
import { PAGE_STEPS, nextStep, stepLabel } from '../rules';
import { cornPages, cornSections, type PageStatus } from '../schema';
import { check, checkAssignee, dayField, requireId, requireUnchanged, textField } from './common';
import { notesFor } from './notes';

export type SectionRow = typeof cornSections.$inferSelect;
export type PageRow = typeof cornPages.$inferSelect;
export type PageWithSection = { page: PageRow; section: string };

/** A common starting point a manager may choose for an empty book; every one can be renamed. */
export const STARTER_SECTIONS = ['Opening', 'Seniors', 'Student life', 'Academics', 'Athletics', 'Organizations', 'Greek life', 'Dedications', 'Closing'];

export const isPageStatus = (value: string | undefined): value is PageStatus => PAGE_STEPS.some((s) => s.key === value);

export const listSections = (s: Scope): Promise<SectionRow[]> => s.db.select().from(cornSections).where(s.where(cornSections)).orderBy(asc(cornSections.position), asc(cornSections.createdAt));

/** Pages in book order: by page number where there is one, then in the order they were added. */
export function listPages(s: Scope, filter: { who?: string } = {}): Promise<PageWithSection[]> {
  return s.db
    .select({ page: cornPages, section: cornSections.name })
    .from(cornPages)
    .innerJoin(cornSections, eq(cornSections.id, cornPages.sectionId))
    .where(and(s.where(cornPages), filter.who === 'nobody' ? sql`${cornPages.assignee} is null` : filter.who ? eq(cornPages.assignee, filter.who) : undefined))
    .orderBy(asc(cornSections.position), sql`nullif(substring(${cornPages.pageNumber} from '[0-9]{1,6}'), '')::int nulls last`, asc(cornPages.position), asc(cornPages.createdAt));
}

async function findSection(s: Scope, id: string): Promise<SectionRow> {
  requireId(id, 'section');
  const [row] = await s.db.select().from(cornSections).where(and(s.where(cornSections), eq(cornSections.id, id)));
  if (!row) throw new NotFoundError('That section was not found.');
  return row;
}

async function findPage(s: Scope, id: string): Promise<PageRow> {
  requireId(id, 'page');
  const [row] = await s.db.select().from(cornPages).where(and(s.where(cornPages), eq(cornPages.id, id)));
  if (!row) throw new NotFoundError('That page was not found.');
  return row;
}

export async function getPage(s: Scope, id: string) {
  const page = await findPage(s, id);
  return { page, sections: await listSections(s), notes: await notesFor(s, { pageId: id }) };
}

// ---- sections --------------------------------------------------------------------------------------

const section = z.object({ name: z.string().trim().min(1, 'Give the section a name.').max(100, 'That name is too long.'), editor: textField('The name'), dueOn: dayField });

const nextPosition = (rows: { position: number }[]) => Math.max(0, ...rows.map((r) => r.position)) + 1;

export async function addSection(ctx: BusinessContext, raw: unknown): Promise<SectionRow> {
  const input = check(section, raw);
  return withScope(ctx, P.productionWrite, async (s) => {
    await takeLock(s, 'corn.sections');
    return createRecord(s, sectionEntity, { ...input, editor: await checkAssignee(ctx, input.editor, null), position: nextPosition(await listSections(s)) });
  });
}

export async function addStarterSections(ctx: BusinessContext): Promise<number> {
  return withScope(ctx, P.productionWrite, async (s) => {
    await takeLock(s, 'corn.sections');
    if ((await listSections(s)).length) throw new ValidationError('The book already has sections.');
    for (const [i, name] of STARTER_SECTIONS.entries()) await createRecord(s, sectionEntity, { name, position: i + 1 });
    return STARTER_SECTIONS.length;
  });
}

export async function updateSection(ctx: BusinessContext, id: string, raw: unknown): Promise<SectionRow> {
  const input = check(section, raw);
  return withScope(ctx, P.productionWrite, async (s) => {
    const row = await findSection(s, id);
    return updateRecord(s, sectionEntity, id, { ...input, editor: await checkAssignee(ctx, input.editor, row.editor) });
  });
}

/** Removes an empty section. It is archived, so a manager can bring it back from the Data tab. */
export const removeSection = (ctx: BusinessContext, id: string): Promise<void> => withScope(ctx, P.productionWrite, (s) => archiveRecord(s, sectionEntity, id));

// ---- pages -----------------------------------------------------------------------------------------

const MAX_NEW_PAGES = 60;

/** Adds pages to a section, one per line. "12 Move-in day" gives page 12 the title "Move-in day". */
export async function addPages(ctx: BusinessContext, sectionId: string, text: string): Promise<number> {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw new ValidationError('Type at least one page, one per line.');
  if (lines.length > MAX_NEW_PAGES) throw new ValidationError(`Add at most ${MAX_NEW_PAGES} pages at a time.`);
  if (lines.some((l) => l.length > 200)) throw new ValidationError('Each page title can have at most 200 characters.');
  return withScope(ctx, P.productionWrite, async (s) => {
    const { id } = await findSection(s, sectionId);
    await takeLock(s, 'corn.pages');
    const existing = await s.db.select({ position: cornPages.position }).from(cornPages).where(and(s.where(cornPages), eq(cornPages.sectionId, id)));
    const first = nextPosition(existing);
    for (const [i, line] of lines.entries()) {
      const numbered = /^(\d{1,4}(?:\s*[-–]\s*\d{1,4})?)[.:)]?\s+(.+)$/.exec(line);
      await createRecord(s, pageEntity, { sectionId: id, position: first + i, title: numbered ? numbered[2] : line, pageNumber: numbered ? numbered[1].replace(/\s*-\s*/, '–') : null });
    }
    return lines.length;
  });
}

const photoCount = (label: string) => z.coerce.number({ message: `${label} must be a number.` }).int(`${label} must be a whole number.`).min(0, `${label} cannot be negative.`).max(999, `${label} is too large.`);
const pageDetails = z.object({
  title: z.string().trim().min(1, 'Give the page a title.').max(200, 'That title is too long.'),
  sectionId: z.string(),
  pageNumber: textField('The page number', 20),
  status: z.string().refine(isPageStatus, 'Choose a status from the list.'),
  assignee: textField('The name'),
  dueOn: dayField,
  photosNeeded: photoCount('Photos needed'),
  photosReceived: photoCount('Photos received'),
  contentNeeded: textField('What is missing', 2000),
  seenAt: z.string().optional(),
});

export async function updatePage(ctx: BusinessContext, id: string, raw: unknown): Promise<PageRow> {
  const { seenAt, ...input } = check(pageDetails, raw);
  return withScope(ctx, P.productionWrite, async (s) => {
    const row = await findPage(s, id);
    requireUnchanged(row, seenAt);
    await findSection(s, input.sectionId);
    return updateRecord(s, pageEntity, id, { ...input, assignee: await checkAssignee(ctx, input.assignee, row.assignee) });
  });
}

/** The one-click button: see advanceDedication(). */
export async function advancePage(ctx: BusinessContext, id: string, from: string): Promise<string> {
  return withScope(ctx, P.productionWrite, async (s) => {
    const row = await findPage(s, id);
    if (row.status !== from) throw new ValidationError(`This is already at "${stepLabel(PAGE_STEPS, row.status)}". Refresh the page to see it.`);
    const next = nextStep(PAGE_STEPS, row.status);
    if (!next) throw new ValidationError('This page is done.');
    await updateRecord(s, pageEntity, id, { status: next.key });
    return next.label;
  });
}

export const removePage = (ctx: BusinessContext, id: string): Promise<void> => withScope(ctx, P.productionWrite, (s) => archiveRecord(s, pageEntity, id));
