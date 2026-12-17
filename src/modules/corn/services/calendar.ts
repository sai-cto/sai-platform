/**
 * Every date in one place: dedications, ads, yearbook sections and pages with a due date, the
 * team's own deadlines, and the last day for the dedication form. The Calendar shows a month of
 * them; Today shows what is late and what is due this week. Each kind appears only to people who
 * may see it.
 */
import { and, eq, gte, isNotNull, lte, ne, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { createRecord, updateRecord } from '@/core/records/records';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { deadlineEntity } from '../entities';
import { P } from '../permissions';
import { AD_STEPS, AREA_LABELS, DEDICATION_STEPS, PAGE_STEPS, isDay, stepLabel } from '../rules';
import { cornAds, cornDeadlines, cornDedications, cornPages, cornSections, type DeadlineArea } from '../schema';
import { loadSettings } from '../settings';
import { check, checkAssignee, textField, todayFor } from './common';
import { dedicationCounts } from './dedications';

export type DatedItem = {
  key: string;
  area: DeadlineArea;
  date: string;
  title: string;
  detail: string;
  done: boolean;
  /** Path inside the app; null = nothing to open. */
  path: string | null;
  /** A deadline the team typed in: it can be ticked off in place. */
  deadlineId: string | null;
};

export const AREAS = Object.keys(AREA_LABELS) as DeadlineArea[];
export const isArea = (value: string | undefined): value is DeadlineArea => AREAS.includes(value as DeadlineArea);

type Range = { from: string | null; to: string };
const within = (column: AnyPgColumn, { from, to }: Range): SQL | undefined => and(isNotNull(column), from ? gte(column, from) : undefined, lte(column, to));

const who = (name: string | null) => name ?? 'nobody assigned';

async function dedicationDates(s: Scope, range: Range): Promise<DatedItem[]> {
  const t = cornDedications;
  const rows = await s.db.select().from(t).where(and(s.where(t), eq(t.canceledInShopify, false), within(t.dueOn, range)));
  return rows.map((d) => ({ key: `dedication:${d.id}`, area: 'dedications', date: d.dueOn!, title: `#${d.orderNumber} ${d.buyerName ?? ''}`.trim(), detail: `${stepLabel(DEDICATION_STEPS, d.stage)} · ${who(d.assignee)}`, done: d.stage === 'placed', path: `dedications/${d.id}`, deadlineId: null }));
}

async function adDates(s: Scope, range: Range): Promise<DatedItem[]> {
  const t = cornAds;
  const rows = await s.db.select().from(t).where(and(s.where(t), eq(t.canceledInShopify, false), within(t.dueOn, range)));
  return rows.map((a) => ({ key: `ad:${a.id}`, area: 'ads', date: a.dueOn!, title: `Ad: ${a.advertiser ?? a.buyerName ?? `#${a.orderNumber}`}`, detail: `${stepLabel(AD_STEPS, a.stage)} · ${who(a.assignee)}`, done: a.stage === 'placed', path: `ads/${a.id}`, deadlineId: null }));
}

async function productionDates(s: Scope, range: Range): Promise<DatedItem[]> {
  const pages = await s.db.select({ page: cornPages, section: cornSections.name }).from(cornPages).innerJoin(cornSections, eq(cornSections.id, cornPages.sectionId)).where(and(s.where(cornPages), within(cornPages.dueOn, range)));
  const sections = await s.db.select().from(cornSections).where(and(s.where(cornSections), within(cornSections.dueOn, range)));
  const open = new Set((await s.db.selectDistinct({ id: cornPages.sectionId }).from(cornPages).where(and(s.where(cornPages), ne(cornPages.status, 'done')))).map((r) => r.id));
  const started = new Set((await s.db.selectDistinct({ id: cornPages.sectionId }).from(cornPages).where(s.where(cornPages))).map((r) => r.id));
  return [
    ...pages.map(({ page, section }): DatedItem => ({ key: `page:${page.id}`, area: 'production', date: page.dueOn!, title: page.title, detail: `${section} · ${stepLabel(PAGE_STEPS, page.status)} · ${who(page.assignee)}`, done: page.status === 'done', path: `production/pages/${page.id}`, deadlineId: null })),
    // A section is finished when it has pages and every one is done.
    ...sections.map((r): DatedItem => ({ key: `section:${r.id}`, area: 'production', date: r.dueOn!, title: `${r.name} section`, detail: `Whole section · ${who(r.editor)}`, done: started.has(r.id) && !open.has(r.id), path: 'production', deadlineId: null })),
  ];
}

async function ownDeadlines(s: Scope, range: Range): Promise<DatedItem[]> {
  const rows = await s.db.select().from(cornDeadlines).where(and(s.where(cornDeadlines), within(cornDeadlines.dueOn, range)));
  return rows.map((d) => ({ key: `deadline:${d.id}`, area: d.area, date: d.dueOn, title: d.title, detail: who(d.assignee), done: d.doneOn !== null, path: null, deadlineId: d.id }));
}

/** Everything dated in a range this person may see, by date. No `from` = everything up to `to`. */
export async function datedItems(s: Scope, range: Range): Promise<DatedItem[]> {
  const { formDeadline } = await loadSettings(s.ctx);
  const showForm = isDay(formDeadline) && (!range.from || formDeadline >= range.from) && formDeadline <= range.to && can(s.ctx, P.dedicationsRead);
  // Past the date, it is only over once every buyer has sent the form.
  const waiting = showForm ? (await dedicationCounts(s)).missing : 0;
  const form: DatedItem[] = showForm ? [{ key: 'form', area: 'dedications', date: formDeadline, title: 'Last day for the dedication form', detail: waiting ? `${waiting} ${waiting === 1 ? 'buyer has' : 'buyers have'} not sent it` : 'Every buyer has sent it', done: waiting === 0 && formDeadline < todayFor(s.ctx), path: 'dedications?show=missing', deadlineId: null }] : [];
  const lists = [
    form,
    can(s.ctx, P.dedicationsRead) ? await dedicationDates(s, range) : [],
    can(s.ctx, P.adsRead) ? await adDates(s, range) : [],
    can(s.ctx, P.productionRead) ? await productionDates(s, range) : [],
    await ownDeadlines(s, range),
  ];
  return lists.flat().sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

// ---- the team's own deadlines ------------------------------------------------------------------------

const newDeadline = z.object({
  title: z.string().trim().min(2, 'Say what is due.').max(200, 'That is too long (at most 200 characters).'),
  dueOn: z.string().trim().refine(isDay, 'Choose the date it is due.'),
  area: z.string().refine(isArea, 'Choose what it is for.'),
  assignee: textField('The name'),
});

export async function addDeadline(ctx: BusinessContext, raw: unknown) {
  const input = check(newDeadline, raw);
  return withScope(ctx, P.deskWrite, async (s) => createRecord(s, deadlineEntity, { ...input, assignee: await checkAssignee(ctx, input.assignee, null) }));
}

/** Ticks a deadline off, or opens it again. */
export async function setDeadlineDone(ctx: BusinessContext, id: string, done: boolean) {
  return withScope(ctx, P.deskWrite, (s) => updateRecord(s, deadlineEntity, id, { doneOn: done ? todayFor(ctx) : null }));
}
