/** Cornell Freshman Register ads: the list, one ad, adding one by hand and moving it along. */
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { adEntity } from '../entities';
import { P } from '../permissions';
import { AD_STEPS, nextStep, orderKey, stepLabel } from '../rules';
import { cornAds, cornOrders, type AdStage } from '../schema';
import { PAGE_SIZE, check, checkAssignee, containsPattern, countAs, dayField, requireId, requireUnchanged, textField, todayFor } from './common';
import { notesFor } from './notes';

export type AdRow = typeof cornAds.$inferSelect;
const t = cornAds;

export const AD_PACKAGES = ['Campus Starter', 'Big Red Growth', 'Cornell Premium Partner'];
export const isAdStage = (value: string | undefined): value is AdStage => AD_STEPS.some((s) => s.key === value);

function showWhere(show: string | undefined): SQL | undefined {
  if (show === 'canceled') return eq(t.canceledInShopify, true);
  const active = eq(t.canceledInShopify, false);
  if (show === 'all') return active;
  return and(active, isAdStage(show) ? eq(t.stage, show) : sql`${t.stage} <> 'placed'`);
}

export async function listAds(s: Scope, filter: { show?: string; q?: string; page: number }) {
  const pattern = filter.q?.trim() ? containsPattern(filter.q.replace(/^\s*#/, '')) : null;
  const where = and(s.where(t), showWhere(filter.show), pattern ? or(ilike(t.orderNumber, pattern), ilike(t.advertiser, pattern), ilike(t.buyerName, pattern), ilike(t.buyerEmail, pattern)) : undefined);
  const rows = await s.db.select().from(t).where(where).orderBy(sql`${t.paidOn} desc nulls last`, desc(t.orderNumber), t.ordinal).limit(PAGE_SIZE).offset((filter.page - 1) * PAGE_SIZE);
  return { rows, total: await s.db.$count(t, where) };
}

export async function adCounts(s: Scope) {
  const groups = await s.db.select(countAs(t.stage)).from(t).where(and(s.where(t), eq(t.canceledInShopify, false))).groupBy(t.stage);
  const byStage = Object.fromEntries(groups.map((g) => [g.key, g.n])) as Partial<Record<AdStage, number>>;
  const all = groups.reduce((sum, g) => sum + g.n, 0);
  return { byStage, all, open: all - (byStage.placed ?? 0), canceled: await s.db.$count(t, and(s.where(t), eq(t.canceledInShopify, true))) };
}

async function findAd(s: Scope, id: string): Promise<AdRow> {
  requireId(id, 'ad');
  const [row] = await s.db.select().from(t).where(and(s.where(t), eq(t.id, id)));
  if (!row) throw new NotFoundError('That ad was not found.');
  return row;
}

export async function getAd(s: Scope, id: string) {
  const ad = await findAd(s, id);
  const [order] = ad.orderId ? await s.db.select({ shopifyId: cornOrders.shopifyId }).from(cornOrders).where(and(s.where(cornOrders), eq(cornOrders.id, ad.orderId))) : [];
  return { ad, shopifyId: order?.shopifyId ?? null, notes: await notesFor(s, { adId: id }) };
}

/** A link to the artwork. Only web links: anything else could run code when clicked. */
const fileLink = textField('The link', 1000).refine((v) => v === null || /^https:\/\/\S+$/.test(v), 'The file link must start with https://');

const newAd = z.object({
  orderNumber: z.string().trim().min(1, 'Type the Shopify order number.').max(40),
  advertiser: textField('The business name'),
  buyerName: textField('The buyer’s name'),
  buyerEmail: textField('The email').refine((v) => v === null || z.string().email().safeParse(v).success, 'That email address does not look right.'),
  packageName: textField('The package'),
  paidOn: dayField,
});

/** For ads sold before Shopify is connected. The sync later recognises it by its order number. */
export async function addAd(ctx: BusinessContext, raw: unknown): Promise<AdRow> {
  const input = check(newAd, raw);
  const orderNumber = orderKey(input.orderNumber);
  if (!orderNumber) throw new ValidationError('Type the Shopify order number.');
  return withScope(ctx, P.adsWrite, async (s) => {
    // The same lock the imports take: both hand out an order's next ad.
    await takeLock(s, 'corn.imports');
    const same = await s.db.select({ ordinal: t.ordinal }).from(t).where(and(s.where(t, 'include'), eq(t.orderNumber, orderNumber)));
    return createRecord(s, adEntity, { ...input, buyerEmail: input.buyerEmail?.toLowerCase() ?? null, orderNumber, ordinal: Math.max(0, ...same.map((a) => a.ordinal)) + 1 });
  });
}

/** The one-click button: see advanceDedication(). */
export async function advanceAd(ctx: BusinessContext, id: string, from: string): Promise<string> {
  return withScope(ctx, P.adsWrite, async (s) => {
    const row = await findAd(s, id);
    if (row.canceledInShopify) throw new ValidationError('This order was cancelled or refunded in Shopify.');
    if (row.stage !== from) throw new ValidationError(`This is already at "${stepLabel(AD_STEPS, row.stage)}". Refresh the page to see it.`);
    const next = nextStep(AD_STEPS, row.stage);
    if (!next) throw new ValidationError('This ad is finished.');
    await updateRecord(s, adEntity, id, { stage: next.key });
    return next.label;
  });
}

const details = z.object({
  stage: z.string().refine(isAdStage, 'Choose a status from the list.'),
  advertiser: textField('The business name'),
  assignee: textField('The name'),
  dueOn: dayField,
  fileLink,
  placedPage: textField('The page', 40),
  seenAt: z.string().optional(),
});

export async function updateAd(ctx: BusinessContext, id: string, raw: unknown): Promise<AdRow> {
  const { seenAt, ...input } = check(details, raw);
  return withScope(ctx, P.adsWrite, async (s) => {
    const row = await findAd(s, id);
    requireUnchanged(row, seenAt);
    return updateRecord(s, adEntity, id, { ...input, assignee: await checkAssignee(ctx, input.assignee, row.assignee) });
  });
}

/** "I contacted the buyer": only remembers that a person did. Nothing is sent. */
export async function markAdvertiserContacted(ctx: BusinessContext, id: string): Promise<AdRow> {
  return withScope(ctx, P.adsWrite, (s) => updateRecord(s, adEntity, id, { contactedOn: todayFor(ctx) }));
}
