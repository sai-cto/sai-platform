/**
 * Cornell Bigger Beds' store: how its orders become rentals. Read only; see _shared/shop.
 *
 * Every bed on an order is one rental. Reading an order again refreshes what Shopify decides (term,
 * size, sheets, refunded or not) and an address nobody has touched; it never changes where a bed is.
 */
import { and, asc, eq } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { createRecord, updateRecord } from '@/core/records/records';
import { readPlace } from '../../_shared/campus/dorms';
import { shopAdmin } from '../../_shared/shop/admin-links';
import { localDay } from '../../_shared/shop/days';
import { pairUnits } from '../../_shared/shop/pairing';
import type { Shop } from '../../_shared/shop/sync';
import type { ShopOrder } from '../../_shared/shop/tables';
import { orderEntity, rentalEntity, syncEntity, termEntity, visitEntity } from '../entities';
import { P } from '../permissions';
import { bedsIn, type Bed } from '../rules';
import { cbbRentals, cbbTerms, cbbVisits } from '../schema';

type Rental = typeof cbbRentals.$inferSelect;

export const admin = shopAdmin('cornell-bigger-beds');

async function termIdFor(s: Scope, bed: Bed): Promise<string | null> {
  if (!bed.termKey || !bed.termLabel) return null;
  const [term] = await s.db.select({ id: cbbTerms.id }).from(cbbTerms).where(and(s.where(cbbTerms, 'include'), eq(cbbTerms.key, bed.termKey))).limit(1);
  // A new term starts without dates: the manager sets them. They are never guessed.
  return term?.id ?? (await createRecord(s, termEntity, { key: bed.termKey, label: bed.termLabel })).id;
}

/** Who it is for and where it goes, as far as the order says for certain. */
function placeOn(order: ShopOrder) {
  const to = order.shipTo;
  const { building, room } = readPlace([to?.company, to?.address1, to?.address2]);
  return { studentName: to?.name ?? order.buyerName, phone: to?.phone ?? order.buyerPhone, email: order.buyerEmail, building, room };
}

/** Which beds an order keeps when some of it is refunded: the ones students have, before ones already back. */
const STILL_THEIRS: Record<Rental['stage'], number> = { with_student: 3, to_deliver: 2, returned: 1, canceled: 0 };

async function callOff(s: Scope, rental: Rental): Promise<void> {
  await updateRecord(s, rentalEntity, rental.id, { canceledInShopify: true });
  if (rental.stage !== 'to_deliver') return;
  const planned = await s.db.select().from(cbbVisits).where(and(s.where(cbbVisits), eq(cbbVisits.rentalId, rental.id), eq(cbbVisits.status, 'scheduled')));
  for (const visit of planned) await updateRecord(s, visitEntity, visit.id, { status: 'canceled', outcomeNote: 'Refunded or cancelled in Shopify' });
}

export async function applyOrder(s: Scope, order: ShopOrder): Promise<boolean> {
  const beds = bedsIn(order);
  // Archived rentals too: a sync never brings back one somebody removed.
  const saved = await s.db.select().from(cbbRentals).where(and(s.where(cbbRentals, 'include'), eq(cbbRentals.orderId, order.id))).orderBy(asc(cbbRentals.ordinal));
  const { pairs, left } = pairUnits(beds, saved, [(b, r) => b.lineKey === r.lineKey && b.size === r.size, (b, r) => b.size === r.size], (r) => STILL_THEIRS[r.stage]);
  const timeZone = s.ctx.business.timeZone;
  let next = Math.max(0, ...saved.map((r) => r.ordinal)) + 1;
  let changed = false;

  for (const { incoming: bed, existing } of pairs) {
    if (existing?.archivedAt) continue;
    const source = { customerId: order.customerId, placedOn: localDay(order.placedAt, timeZone), termId: await termIdFor(s, bed), size: bed.size, sheets: bed.sheets, lineKey: bed.lineKey, canceledInShopify: false };
    if (existing) {
      const after = await updateRecord(s, rentalEntity, existing.id, { ...source, ...(existing.placeEdited ? {} : placeOn(order)) });
      changed ||= after.updatedAt.getTime() !== existing.updatedAt.getTime();
      continue;
    }
    // Marked fulfilled in Shopify before the console ever saw it: that is its delivery record.
    const delivered = order.fulfillmentStatus === 'fulfilled' && order.fulfilledAt;
    await createRecord(s, rentalEntity, { ...source, ...placeOn(order), orderId: order.id, orderNumber: order.orderNumber, ordinal: next, ...(delivered ? { stage: 'with_student' as const, deliveredOn: localDay(order.fulfilledAt!, timeZone), recordedLater: true } : {}) });
    next += 1;
    changed = true;
  }
  for (const rental of left) {
    if (rental.canceledInShopify || rental.archivedAt) continue;
    await callOff(s, rental);
    changed = true;
  }
  return changed;
}

export const shop: Shop = { slug: 'cbb', envPrefix: 'CBB', defaultStore: 'nn691r-ff', orders: orderEntity, syncs: syncEntity, permission: P.importsWrite, writes: [P.rentalsWrite, P.visitsWrite, 'customers.read', 'customers.write'], applyOrder };
