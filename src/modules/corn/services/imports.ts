/**
 * Bringing data in: the Dedication Orders sheet, the dedication form's answers and Shopify orders.
 *
 * Safe to run as often as anyone likes. Rows are recognised by order number (sheet, orders) or by
 * time and order number (form answers), so the same file twice changes nothing. An import fills in
 * what the source knows and never touches people's work: the stage, assignee, due date, page and
 * notes stay as they are, except that a dedication still at "Paid" moves to "Form submitted" the
 * first time its form is known to have arrived. Nothing is ever archived because a row is missing.
 */
import { and, desc, inArray, isNull } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { can } from '@/core/rbac/permissions';
import { createRecord, updateRecord } from '@/core/records/records';
import type { Patch } from '@/core/records/types';
import type { BusinessContext } from '@/core/tenancy/context';
import { adEntity, dedicationEntity, formResponseEntity, importEntity, orderEntity } from '../entities';
import { hasRemoved, isCalledOff, isSold, parseForm, parseOrders, parseSheet, workIn, type ParsedResponse, type SheetDedication, type SourceOrder } from '../import-parse';
import { matchResponse } from '../matching';
import { P } from '../permissions';
import { isHoodie, localDay, pairAds, pairUnits } from '../rules';
import { cornAds, cornDedications, cornFormResponses, cornImports, cornOrders } from '../schema';
import { loadSettings } from '../settings';
import type { ImportCounts, ImportKind, ImportProblem } from '../types';

type Dedication = typeof cornDedications.$inferSelect;
type Order = typeof cornOrders.$inferSelect;
type Ad = typeof cornAds.$inferSelect;

/** How many problem rows are kept with the import (the rest are only counted on screen). */
const MAX_PROBLEMS = 50;

const emptyCounts = (rowsRead: number, problems: ImportProblem[] = []): ImportCounts => ({ rowsRead, created: 0, updated: 0, unchanged: 0, problems });
type Outcome = 'created' | 'updated' | 'unchanged';
const count = (counts: ImportCounts, outcome: Outcome): ImportCounts => ({ ...counts, [outcome]: counts[outcome] + 1 });

/** Only the values a source actually gave: an empty cell never blanks out what is known. */
const known = <T extends Record<string, unknown>>(values: T): Partial<T> => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== undefined && v !== '')) as Partial<T>;

/** One import at a time, so two people pressing the button cannot both create the same order. */
export const lockImports = (s: Scope) => takeLock(s, 'corn.imports');

function groupByOrder<T extends { orderNumber: string }>(rows: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(row.orderNumber, [...(groups.get(row.orderNumber) ?? []), row]);
  return groups;
}

// Archived rows are read too: their order number is taken, and an import must not bring them back.
const dedicationsByOrder = async (s: Scope) => groupByOrder<Dedication>(await s.db.select().from(cornDedications).where(s.where(cornDedications, 'include')));
const adsByOrder = async (s: Scope) => groupByOrder<Ad>(await s.db.select().from(cornAds).where(s.where(cornAds, 'include')));

/** Updates a row and says whether anything really changed. Archived rows are left alone. */
async function patchDedication(s: Scope, row: Dedication, patch: Patch<typeof cornDedications>): Promise<Outcome> {
  if (row.archivedAt) return 'unchanged';
  const after = await updateRecord(s, dedicationEntity, row.id, patch);
  return after.updatedAt.getTime() === row.updatedAt.getTime() ? 'unchanged' : 'updated';
}

/** The form arrived: remember it, and move a dedication still at "Paid" on. */
function formArrived(row: Pick<Dedication, 'stage' | 'formSubmitted' | 'formSubmittedOn'>, on: string | null): Patch<typeof cornDedications> {
  return {
    formSubmitted: true,
    formSubmittedOn: row.formSubmittedOn ?? on,
    stage: !row.formSubmitted && row.stage === 'paid' ? 'form_submitted' : row.stage,
  };
}

// ---- the sheet -------------------------------------------------------------------------------------

async function saveSheetRow(s: Scope, row: SheetDedication, existing: Dedication | null, ordinal: number, answered: ReadonlySet<string>): Promise<Outcome> {
  const source = known({
    paidOn: row.paidOn,
    buyerName: row.buyerName,
    buyerEmail: row.buyerEmail,
    product: row.product,
    size: row.size,
    designHelp: row.designHelp,
    emailSentOn: row.emailSentOn,
    reminderSentOn: row.reminderSentOn,
  });
  // A column the file does not have says nothing; one it has is the sheet's word, yes or no.
  const marks = known({ emailSent: row.emailSent ?? undefined, reminderSent: row.reminderSent ?? undefined, sheetSaysSubmitted: row.sheetSaysSubmitted });
  const blank = { stage: 'paid' as const, formSubmitted: false, formSubmittedOn: null };
  if (!existing) {
    const arrived = row.sheetSaysSubmitted ? formArrived(blank, row.formSubmittedOn) : {};
    await createRecord(s, dedicationEntity, { orderNumber: row.orderNumber, ordinal, ...source, ...marks, ...arrived });
    return 'created';
  }
  // The sheet may be corrected back to "not submitted"; a matched form answer still counts.
  const submitted = row.sheetSaysSubmitted || answered.has(existing.id);
  const arrived = submitted ? formArrived(existing, row.formSubmittedOn) : { formSubmitted: false };
  return patchDedication(s, existing, { ...source, ...marks, ...arrived });
}

export async function applySheet(s: Scope, rows: SheetDedication[], problems: ImportProblem[]): Promise<ImportCounts> {
  const saved = await dedicationsByOrder(s);
  const answered = await answeredIds(s);
  let counts = emptyCounts(rows.length, problems);
  for (const [orderNumber, group] of groupByOrder(rows)) {
    const existing = saved.get(orderNumber) ?? [];
    let ordinal = Math.max(0, ...existing.map((d) => d.ordinal));
    for (const pair of pairUnits(group, existing)) {
      if (!pair.existing) ordinal += 1;
      counts = count(counts, await saveSheetRow(s, pair.incoming, pair.existing, pair.existing?.ordinal ?? ordinal, answered));
    }
  }
  return counts;
}

// ---- form answers ----------------------------------------------------------------------------------

async function answeredIds(s: Scope): Promise<Set<string>> {
  const rows = await s.db.select({ id: cornFormResponses.dedicationId }).from(cornFormResponses).where(s.where(cornFormResponses));
  return new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
}

/** Matches every answer nobody has matched yet. Run after each import: either side may come first. */
export async function matchWaitingResponses(s: Scope): Promise<number> {
  const waiting = await s.db
    .select()
    .from(cornFormResponses)
    // "By hand" with no dedication means a person took it off: never put it back automatically.
    .where(and(s.where(cornFormResponses), isNull(cornFormResponses.dedicationId), isNull(cornFormResponses.matchedBy)))
    .orderBy(cornFormResponses.submittedAt, cornFormResponses.id);
  if (!waiting.length) return 0;
  const dedications = new Map((await s.db.select().from(cornDedications).where(s.where(cornDedications))).map((d) => [d.id, d]));
  const answered = await answeredIds(s);
  let matched = 0;
  for (const response of waiting) {
    const match = matchResponse(response, [...dedications.values()], answered);
    if (!match) continue;
    await updateRecord(s, formResponseEntity, response.id, match);
    const target = dedications.get(match.dedicationId)!;
    const after = await updateRecord(s, dedicationEntity, target.id, formArrived(target, response.submittedAt ? localDay(response.submittedAt, s.ctx.business.timeZone) : null));
    dedications.set(after.id, after);
    answered.add(after.id);
    matched += 1;
  }
  return matched;
}

export async function applyForm(s: Scope, rows: ParsedResponse[], problems: ImportProblem[]): Promise<ImportCounts> {
  const saved = new Map((await s.db.select().from(cornFormResponses).where(s.where(cornFormResponses, 'include'))).map((r) => [r.responseKey, r]));
  const seen = new Set<string>();
  let counts = emptyCounts(rows.length, problems);
  for (const row of rows) {
    const { responseKey, submittedAt, orderNumberTyped, orderNumber, email, answers } = row;
    const values = { responseKey, submittedAt, orderNumberTyped, orderNumber, email, answers };
    const existing = saved.get(values.responseKey);
    if (existing || seen.has(values.responseKey)) {
      counts = count(counts, 'unchanged');
      continue;
    }
    seen.add(values.responseKey);
    await createRecord(s, formResponseEntity, values);
    counts = count(counts, 'created');
  }
  return counts;
}

// ---- Shopify orders --------------------------------------------------------------------------------

async function saveOrder(s: Scope, order: SourceOrder, existing: Order | undefined): Promise<{ id: string | null; outcome: Outcome }> {
  if (existing?.archivedAt) return { id: null, outcome: 'unchanged' };
  const values = {
    shopifyId: order.shopifyId ?? existing?.shopifyId ?? null,
    placedAt: order.placedAt,
    financialStatus: order.financialStatus,
    canceledAt: order.canceledAt,
    totalCents: order.totalCents,
    refundedCents: order.refundedCents,
    lines: order.lines,
  };
  if (!existing) return { id: (await createRecord(s, orderEntity, { orderNumber: order.orderNumber, ...values })).id, outcome: 'created' };
  const after = await updateRecord(s, orderEntity, existing.id, values);
  return { id: existing.id, outcome: after.updatedAt.getTime() === existing.updatedAt.getTime() ? 'unchanged' : 'updated' };
}

type Work = { orderId: string | null; /** False for orders from before this season: they are sales history. */ addNew: boolean };

const buyerOf = (s: Scope, order: SourceOrder, { orderId }: Work) => known({ orderId, paidOn: localDay(order.placedAt, s.ctx.business.timeZone), buyerName: order.buyerName, buyerEmail: order.buyerEmail });

/** Creates or refreshes the dedications an order holds, and marks the ones that were called off. */
async function saveDedicationsOf(s: Scope, order: SourceOrder, work: Work, existing: Dedication[]): Promise<Outcome[]> {
  const common = buyerOf(s, order, work);
  const pairs = pairUnits(isSold(order) ? workIn(order).dedications : [], existing);
  const withHoodie = order.lines.some((l) => isHoodie(l.title));
  let ordinal = Math.max(0, ...existing.map((d) => d.ordinal));
  const outcomes: Outcome[] = [];
  for (const { incoming, existing: row } of pairs) {
    const values = { ...common, ...known(incoming), withHoodie, canceledInShopify: false };
    if (row) outcomes.push(await patchDedication(s, row, values));
    else if (work.addNew) {
      await createRecord(s, dedicationEntity, { orderNumber: order.orderNumber, ordinal: (ordinal += 1), ...values });
      outcomes.push('created');
    }
  }
  if (!isCalledOff(order) && !hasRemoved(order, 'dedication')) return outcomes;
  const still = new Set(pairs.flatMap((p) => (p.existing ? [p.existing.id] : [])));
  for (const row of existing) if (!still.has(row.id)) outcomes.push(await patchDedication(s, row, { canceledInShopify: true, ...known({ orderId: work.orderId }) }));
  return outcomes;
}

async function patchAd(s: Scope, row: Ad, patch: Patch<typeof cornAds>): Promise<Outcome> {
  if (row.archivedAt) return 'unchanged';
  const after = await updateRecord(s, adEntity, row.id, patch);
  return after.updatedAt.getTime() === row.updatedAt.getTime() ? 'unchanged' : 'updated';
}

async function saveAdsOf(s: Scope, order: SourceOrder, work: Work, existing: Ad[]): Promise<Outcome[]> {
  const common = buyerOf(s, order, work);
  const pairs = pairAds(isSold(order) ? workIn(order).ads : [], existing);
  let ordinal = Math.max(0, ...existing.map((a) => a.ordinal));
  const outcomes: Outcome[] = [];
  for (const { incoming, existing: row } of pairs) {
    const values = { ...common, ...incoming, canceledInShopify: false };
    if (row) outcomes.push(await patchAd(s, row, values));
    else if (work.addNew) {
      await createRecord(s, adEntity, { orderNumber: order.orderNumber, ordinal: (ordinal += 1), ...values });
      outcomes.push('created');
    }
  }
  if (!isCalledOff(order) && !hasRemoved(order, 'ad')) return outcomes;
  const still = new Set(pairs.flatMap((p) => (p.existing ? [p.existing.id] : [])));
  for (const row of existing) if (!still.has(row.id)) outcomes.push(await patchAd(s, row, { canceledInShopify: true }));
  return outcomes;
}

/**
 * Does a file know less than what is saved? Either the Shopify connection already reads this order
 * (it saves product links, files have none), or the file is from before a refund or cancellation,
 * which Shopify never takes back. Using it would put cancelled work back on the lists.
 */
function isOutOfDate(order: SourceOrder, saved: Order | undefined): boolean {
  if (!saved) return false;
  return saved.lines.some((l) => l.productId) || (saved.canceledAt !== null && order.canceledAt === null) || saved.refundedCents > order.refundedCents;
}

export async function applyOrders(s: Scope, read: SourceOrder[], problems: ImportProblem[], source: 'orders' | 'shopify'): Promise<ImportCounts> {
  // An order that changes while Shopify is being read comes twice: the later one counts.
  const orders = [...new Map(read.map((o) => [o.orderNumber, o])).values()];
  let counts = emptyCounts(orders.length, problems);
  if (!orders.length) return counts;
  const { seasonStart } = await loadSettings(s.ctx);
  const numbers = orders.map((o) => o.orderNumber);
  const savedOrders = new Map((await s.db.select().from(cornOrders).where(and(s.where(cornOrders, 'include'), inArray(cornOrders.orderNumber, numbers)))).map((o) => [o.orderNumber, o]));
  const [dedications, ads] = [await dedicationsByOrder(s), await adsByOrder(s)];
  for (const order of orders) {
    const saved = savedOrders.get(order.orderNumber);
    if (source === 'orders' && isOutOfDate(order, saved)) {
      counts = count(counts, 'unchanged');
      continue;
    }
    const { id, outcome } = await saveOrder(s, order, saved);
    const work = { orderId: id, addNew: localDay(order.placedAt, s.ctx.business.timeZone) >= seasonStart };
    const changed = [...(await saveDedicationsOf(s, order, work, dedications.get(order.orderNumber) ?? [])), ...(await saveAdsOf(s, order, work, ads.get(order.orderNumber) ?? []))];
    // An order that stayed the same but whose dedications or ads did not has changed for the people using it.
    counts = count(counts, outcome === 'unchanged' && changed.some((c) => c !== 'unchanged') ? 'updated' : outcome);
  }
  return counts;
}

// ---- what the Update data page calls ---------------------------------------------------------------

export type ImportResult = ImportCounts & { matched: number };

const READERS = {
  sheet: async (s: Scope, text: string) => {
    const { rows, problems } = parseSheet(text);
    return applySheet(s, rows, problems);
  },
  form: async (s: Scope, text: string) => {
    const { rows, problems } = parseForm(text);
    return applyForm(s, rows, problems);
  },
  orders: async (s: Scope, text: string) => {
    const { rows, problems } = parseOrders(text);
    return applyOrders(s, rows, problems, 'orders');
  },
} satisfies Record<Exclude<ImportKind, 'shopify'>, (s: Scope, text: string) => Promise<ImportCounts>>;

export type FileKind = keyof typeof READERS;

/** Reads one pasted or uploaded file, saves it, matches form answers and records the import. */
export async function importText(ctx: BusinessContext, kind: FileKind, text: string): Promise<ImportResult> {
  // Said before anything is read, not halfway through.
  if (can(ctx, P.importsWrite) && !(can(ctx, P.dedicationsWrite) && can(ctx, P.adsWrite))) throw new ValidationError('Updating data also changes dedications and ads, and your access does not include both. Ask a manager to switch them on for you.');
  return withScope(ctx, P.importsWrite, async (s) => {
    await lockImports(s);
    const counts = await READERS[kind](s, text);
    const matched = await matchWaitingResponses(s);
    await createRecord(s, importEntity, { kind, byName: ctx.actor.name, ...counts, problems: counts.problems.slice(0, MAX_PROBLEMS) });
    return { ...counts, matched };
  });
}

/** The latest imports, newest first (a sync's own row is refreshed instead of repeated). */
export function latestImports(s: Scope, limit = 20) {
  return s.db.select().from(cornImports).where(s.where(cornImports)).orderBy(desc(cornImports.updatedAt)).limit(limit);
}
