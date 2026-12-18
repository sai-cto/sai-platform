/** Beds owned, where they are, and the ones out of use. Where a bed is comes from the rentals; only the number owned is typed in. */
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { check, requireId, textField } from '../../_shared/kit/services';
import type { Bed } from '../board';
import { rentalEntity, stockChangeEntity, stockEntity } from '../entities';
import { P } from '../permissions';
import { SIZES, conditionLabel, sizeLabel, stockLeft, type BedSize } from '../rules';
import { cbbStock, cbbStockChanges } from '../schema';
import { getBed, todayIn } from './beds';

export type StockItem = typeof cbbStock.$inferSelect;
export type SizeStock = { size: BedSize; label: string; item: StockItem | null; withStudents: number; toDeliver: number; outOfUse: number; /** Null until somebody has counted. */ onHand: number | null; free: number | null };

const items = (s: Scope): Promise<StockItem[]> => s.db.select().from(cbbStock).where(s.where(cbbStock)).orderBy(cbbStock.name);

/** Delivery not recorded counts as with the student: the bed is certainly not in storage. */
export function stockBySize(beds: Bed[], owned: StockItem[]): SizeStock[] {
  return SIZES.map(({ key, label }) => {
    const mine = beds.filter((b) => b.rental.size === key);
    const item = owned.find((i) => i.size === key) ?? null;
    const withStudents = mine.filter((b) => b.group === 'with_student' || b.likelyDelivered).length;
    const toDeliver = mine.filter((b) => b.group === 'to_deliver' && !b.likelyDelivered).length;
    const outOfUse = mine.filter((b) => b.outOfUse).length;
    const left = item ? stockLeft({ owned: item.owned, outOfUse, withStudents, toDeliver }) : null;
    return { size: key, label, item, withStudents, toDeliver, outOfUse, onHand: left?.onHand ?? null, free: left?.free ?? null };
  });
}

export async function loadStock(s: Scope, beds: Bed[]) {
  const all = await items(s);
  const changes = await s.db.select({ change: cbbStockChanges, name: cbbStock.name }).from(cbbStockChanges).innerJoin(cbbStock, eq(cbbStock.id, cbbStockChanges.stockId)).where(s.where(cbbStockChanges)).orderBy(desc(cbbStockChanges.createdAt)).limit(20);
  return { sizes: stockBySize(beds, all), others: all.filter((i) => !i.size), changes };
}

const countField = z.string().trim().regex(/^\d{1,5}$/, 'Type a whole number, like 120.').transform(Number);
const reasonField = z.string().trim().min(1, 'Say why the number changes, for example “counted in storage”.').max(200, 'That is too long (at most 200 characters).');

async function saveCount(s: Scope, item: StockItem, owned: number, reason: string): Promise<void> {
  await updateRecord(s, stockEntity, item.id, { owned, countedOn: todayIn(s) });
  await createRecord(s, stockChangeEntity, { stockId: item.id, ownedBefore: item.owned, ownedAfter: owned, reason, byName: s.ctx.actor.name });
}

/** How many of one bed size the business owns, wherever they are. */
export async function setBedCount(ctx: BusinessContext, size: string, raw: Record<string, string>): Promise<void> {
  const known = SIZES.find((x) => x.key === size);
  if (!known) throw new ValidationError('Choose the bed size.');
  const [owned, reason] = [check(countField, raw.owned), check(reasonField, raw.reason)];
  await withScope(ctx, P.stockWrite, async (s) => {
    await takeLock(s, 'cbb.stock');
    const item = (await items(s)).find((i) => i.size === known.key) ?? (await createRecord(s, stockEntity, { name: sizeLabel(known.key), size: known.key }));
    await saveCount(s, item, owned, reason);
  });
}

export async function addItem(ctx: BusinessContext, raw: Record<string, string>): Promise<void> {
  const name = check(textField('The name', 80), raw.name);
  if (!name) throw new ValidationError('Name the item, for example “Sheet sets”.');
  const owned = check(countField, raw.owned);
  await withScope(ctx, P.stockWrite, async (s) => {
    await takeLock(s, 'cbb.stock');
    if ((await items(s)).some((i) => i.name.toLowerCase() === name.toLowerCase())) throw new ValidationError('That item is already on the list.');
    await saveCount(s, await createRecord(s, stockEntity, { name }), owned, 'First count');
  });
}

export async function setItemCount(ctx: BusinessContext, id: string, raw: Record<string, string>): Promise<void> {
  requireId(id, 'item');
  const [owned, reason] = [check(countField, raw.owned), check(reasonField, raw.reason)];
  await withScope(ctx, P.stockWrite, async (s) => {
    await takeLock(s, 'cbb.stock');
    const [item] = await s.db.select().from(cbbStock).where(and(s.where(cbbStock), eq(cbbStock.id, id))).limit(1);
    if (!item) throw new ValidationError('That item was not found.');
    await saveCount(s, item, owned, reason);
  });
}

/** A damaged, dirty or missing bed: usable again, or gone for good (which takes it off the count). */
export async function settleCondition(ctx: BusinessContext, rentalId: string, outcome: string): Promise<void> {
  if (outcome !== 'back_in_use' && outcome !== 'written_off') throw new ValidationError('Choose what became of the bed.');
  await withScope(ctx, P.stockWrite, async (s) => {
    await takeLock(s, 'cbb.stock');
    const bed = await getBed(s, rentalId);
    if (!bed.outOfUse) throw new ValidationError('This bed was already dealt with. Refresh the page.');
    await updateRecord(s, rentalEntity, rentalId, { conditionOutcome: outcome, conditionSettledOn: todayIn(s) });
    const item = (await items(s)).find((i) => i.size === bed.rental.size);
    if (outcome === 'written_off' && item && item.owned > 0) await saveCount(s, item, item.owned - 1, `Written off: ${conditionLabel(bed.rental.condition).toLowerCase()}, order #${bed.rental.orderNumber}`);
  });
}
