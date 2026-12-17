/** Dedications: the list, one dedication with the buyer's form, and moving it along. */
import { and, asc, desc, eq, gte, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { dedicationEntity, formResponseEntity } from '../entities';
import { P } from '../permissions';
import { DEDICATION_STEPS, SIZES, localDay, nextStep, stepLabel } from '../rules';
import { cornDedications, cornFormResponses, cornOrders, type DedicationStage, type PageSize } from '../schema';
import { PAGE_SIZE, check, checkAssignee, containsPattern, countAs, dayField, requireId, requireUnchanged, textField, todayFor } from './common';
import { notesFor } from './notes';

export type DedicationRow = typeof cornDedications.$inferSelect;
export type DedicationFilter = { show?: string; size?: string; help?: string; who?: string; q?: string; page: number; /** With show=new: paid on or after this day. */ newSince?: string };

const t = cornDedications;
/** The buyer paid and no form has arrived, by the sheet, a matched answer or a person's say-so. */
export const missingForm = (row: Pick<DedicationRow, 'stage' | 'formSubmitted'>): boolean => row.stage === 'paid' && !row.formSubmitted;
const missingFormSql = and(eq(t.stage, 'paid'), eq(t.formSubmitted, false));

export const isStage = (value: string | undefined): value is DedicationStage => DEDICATION_STEPS.some((s) => s.key === value);
const isSize = (value: string | undefined): value is PageSize => SIZES.some((s) => s.key === value);

/** "New": just paid, and nobody has it yet (Today's first list). */
export const isNewSql = (since: string): SQL | undefined => and(eq(t.canceledInShopify, false), isNull(t.assignee), inArray(t.stage, ['paid', 'form_submitted']), gte(t.paidOn, since));

function showWhere({ show, newSince }: DedicationFilter): SQL | undefined {
  if (show === 'new' && newSince) return isNewSql(newSince);
  if (show === 'canceled') return eq(t.canceledInShopify, true);
  const active = eq(t.canceledInShopify, false);
  if (show === 'missing') return and(active, missingFormSql);
  if (show === 'all') return active;
  if (isStage(show)) return and(active, eq(t.stage, show));
  return and(active, sql`${t.stage} <> 'placed'`);
}

function filterWhere(s: Scope, filter: DedicationFilter): SQL | undefined {
  const pattern = filter.q?.trim() ? containsPattern(filter.q.replace(/^\s*#/, '')) : null;
  return and(
    s.where(t),
    showWhere(filter),
    isSize(filter.size) ? eq(t.size, filter.size) : undefined,
    filter.help === 'yes' || filter.help === 'no' ? eq(t.designHelp, filter.help === 'yes') : undefined,
    filter.who === 'nobody' ? isNull(t.assignee) : filter.who ? eq(t.assignee, filter.who) : undefined,
    pattern ? or(ilike(t.orderNumber, pattern), ilike(t.buyerName, pattern), ilike(t.buyerEmail, pattern)) : undefined,
  );
}

export async function listDedications(s: Scope, filter: DedicationFilter) {
  const where = filterWhere(s, filter);
  const rows = await s.db.select().from(t).where(where).orderBy(sql`${t.paidOn} desc nulls last`, desc(t.orderNumber), asc(t.ordinal)).limit(PAGE_SIZE).offset((filter.page - 1) * PAGE_SIZE);
  return { rows, total: await s.db.$count(t, where) };
}

export type DedicationCounts = { byStage: Partial<Record<DedicationStage, number>>; open: number; all: number; missing: number; canceled: number };

export async function dedicationCounts(s: Scope): Promise<DedicationCounts> {
  const active = and(s.where(t), eq(t.canceledInShopify, false));
  const columns = countAs(t.stage);
  const groups = await s.db.select(columns).from(t).where(active).groupBy(t.stage);
  const byStage = Object.fromEntries(groups.map((g) => [g.key, g.n])) as Partial<Record<DedicationStage, number>>;
  const all = groups.reduce((sum, g) => sum + g.n, 0);
  return { byStage, all, open: all - (byStage.placed ?? 0), missing: await s.db.$count(t, and(active, missingFormSql)), canceled: await s.db.$count(t, and(s.where(t), eq(t.canceledInShopify, true))) };
}

async function findDedication(s: Scope, id: string): Promise<DedicationRow> {
  requireId(id, 'dedication');
  const [row] = await s.db.select().from(t).where(and(s.where(t), eq(t.id, id)));
  if (!row) throw new NotFoundError('That dedication was not found.');
  return row;
}

export async function getDedication(s: Scope, id: string) {
  const dedication = await findDedication(s, id);
  const responses = await s.db.select().from(cornFormResponses).where(and(s.where(cornFormResponses), eq(cornFormResponses.dedicationId, id))).orderBy(desc(cornFormResponses.submittedAt));
  const [order] = dedication.orderId ? await s.db.select({ shopifyId: cornOrders.shopifyId }).from(cornOrders).where(and(s.where(cornOrders), eq(cornOrders.id, dedication.orderId))) : [];
  const sameOrder = await s.db.select().from(t).where(and(s.where(t), eq(t.orderNumber, dedication.orderNumber))).orderBy(asc(t.ordinal));
  return { dedication, responses, shopifyId: order?.shopifyId ?? null, sameOrder: sameOrder.filter((d) => d.id !== id), notes: await notesFor(s, { dedicationId: id }) };
}

// ---- changing one ----------------------------------------------------------------------------------

/**
 * The one-click button: moves a dedication to the step after `from`. `from` is the step the person
 * was looking at, so pressing twice, or pressing on an old page, never skips a step.
 */
export async function advanceDedication(ctx: BusinessContext, id: string, from: string): Promise<string> {
  return withScope(ctx, P.dedicationsWrite, async (s) => {
    const row = await findDedication(s, id);
    if (row.canceledInShopify) throw new ValidationError('This order was cancelled or refunded in Shopify.');
    if (row.stage !== from) throw new ValidationError(`This is already at "${stepLabel(DEDICATION_STEPS, row.stage)}". Refresh the page to see it.`);
    const next = nextStep(DEDICATION_STEPS, row.stage);
    if (!next) throw new ValidationError('This dedication is finished.');
    if (next.key === 'placed' && !row.placedPage) throw new ValidationError('Open the dedication and type the page it is on.');
    await updateRecord(s, dedicationEntity, id, { stage: next.key });
    return next.label;
  });
}

const details = z.object({
  stage: z.string().refine(isStage, 'Choose a status from the list.'),
  assignee: textField('The name'),
  dueOn: dayField,
  placedPage: textField('The page', 40),
  seenAt: z.string().optional(),
});

export async function updateDedication(ctx: BusinessContext, id: string, raw: unknown): Promise<DedicationRow> {
  const { seenAt, ...input } = check(details, raw);
  return withScope(ctx, P.dedicationsWrite, async (s) => {
    const row = await findDedication(s, id);
    requireUnchanged(row, seenAt);
    if (input.stage === 'placed' && !input.placedPage) throw new ValidationError('Type the page it is on in the book.');
    return updateRecord(s, dedicationEntity, id, { ...input, assignee: await checkAssignee(ctx, input.assignee, row.assignee) });
  });
}

/** The last step: an approved dedication goes on its page. */
export async function placeDedication(ctx: BusinessContext, id: string, page: string): Promise<void> {
  const placedPage = check(textField('The page', 40), page);
  if (!placedPage) throw new ValidationError('Type the page it is on in the book.');
  return withScope(ctx, P.dedicationsWrite, async (s) => {
    const row = await findDedication(s, id);
    if (row.canceledInShopify) throw new ValidationError('This order was cancelled or refunded in Shopify.');
    if (row.stage !== 'approved') throw new ValidationError(`This is at "${stepLabel(DEDICATION_STEPS, row.stage)}". Refresh the page to see it.`);
    await updateRecord(s, dedicationEntity, id, { stage: 'placed', placedPage });
  });
}

/** "Assign to me". */
export async function takeDedication(ctx: BusinessContext, id: string): Promise<DedicationRow> {
  return withScope(ctx, P.dedicationsWrite, async (s) => {
    const row = await findDedication(s, id);
    if (row.assignee && row.assignee !== ctx.actor.name) throw new ValidationError(`${row.assignee} already has this one.`);
    return updateRecord(s, dedicationEntity, id, { assignee: ctx.actor.name });
  });
}

/** "I contacted the buyer": only remembers that a person did. Nothing is sent. */
export async function markBuyerContacted(ctx: BusinessContext, id: string): Promise<DedicationRow> {
  return withScope(ctx, P.dedicationsWrite, (s) => updateRecord(s, dedicationEntity, id, { contactedOn: todayFor(ctx) }));
}

// ---- form answers nobody's order number matched -----------------------------------------------------

const unmatchedWhere = (s: Scope) => and(s.where(cornFormResponses), isNull(cornFormResponses.dedicationId));
export const countUnmatched = (s: Scope): Promise<number> => s.db.$count(cornFormResponses, unmatchedWhere(s));

/** The newest ones waiting; as they are matched, the older ones move up. */
export function unmatchedResponses(s: Scope, limit = 50) {
  return s.db.select().from(cornFormResponses).where(unmatchedWhere(s)).orderBy(desc(cornFormResponses.submittedAt)).limit(limit);
}

/** Dedications an answer could belong to, waiting ones first (for the "Match to" list). */
export function matchOptions(s: Scope) {
  return s.db
    .select({ id: t.id, orderNumber: t.orderNumber, ordinal: t.ordinal, buyerName: t.buyerName, size: t.size, formSubmitted: t.formSubmitted })
    .from(t)
    .where(and(s.where(t), eq(t.canceledInShopify, false)))
    .orderBy(asc(t.formSubmitted), desc(t.orderNumber), asc(t.ordinal))
    .limit(1000);
}

async function findResponse(s: Scope, id: string) {
  requireId(id, 'form answer');
  const [row] = await s.db.select().from(cornFormResponses).where(and(s.where(cornFormResponses), eq(cornFormResponses.id, id)));
  if (!row) throw new NotFoundError('That form answer was not found.');
  return row;
}

export async function matchByHand(ctx: BusinessContext, responseId: string, dedicationId: string): Promise<void> {
  if (!dedicationId) throw new ValidationError('Choose the dedication it belongs to.');
  return withScope(ctx, P.dedicationsWrite, async (s) => {
    const response = await findResponse(s, responseId);
    const dedication = await findDedication(s, dedicationId);
    await updateRecord(s, formResponseEntity, response.id, { dedicationId: dedication.id, matchedBy: 'hand' });
    await updateRecord(s, dedicationEntity, dedication.id, {
      formSubmitted: true,
      formSubmittedOn: dedication.formSubmittedOn ?? (response.submittedAt ? localDay(response.submittedAt, ctx.business.timeZone) : null),
      stage: dedication.stage === 'paid' ? 'form_submitted' : dedication.stage,
    });
  });
}

/** Takes an answer off the wrong dedication. It waits in the unmatched list for a person. */
export async function unmatchResponse(ctx: BusinessContext, responseId: string): Promise<void> {
  return withScope(ctx, P.dedicationsWrite, async (s) => {
    const response = await findResponse(s, responseId);
    if (!response.dedicationId) return;
    await updateRecord(s, formResponseEntity, response.id, { dedicationId: null, matchedBy: 'hand' });
    const dedication = await findDedication(s, response.dedicationId);
    const others = await s.db.$count(cornFormResponses, and(s.where(cornFormResponses), eq(cornFormResponses.dedicationId, dedication.id)));
    if (others || dedication.sheetSaysSubmitted) return;
    await updateRecord(s, dedicationEntity, dedication.id, { formSubmitted: false, formSubmittedOn: null, stage: dedication.stage === 'form_submitted' ? 'paid' : dedication.stage });
  });
}
