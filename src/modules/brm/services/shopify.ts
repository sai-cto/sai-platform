/**
 * Big Red Mailroom's store: how its orders become packages to expect. Read only; see _shared/shop.
 *
 * Every package bought is one row. Reading an order again refreshes what Shopify decides and the
 * details nobody has touched; it never changes where a package is.
 */
import { and, asc, eq } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { createRecord, updateRecord } from '@/core/records/records';
import { shopAdmin } from '../../_shared/shop/admin-links';
import { pairUnits } from '../../_shared/shop/pairing';
import type { Shop } from '../../_shared/shop/sync';
import type { ShopOrder } from '../../_shared/shop/tables';
import type { Package } from '../board';
import { orderEntity, packageEntity, syncEntity } from '../entities';
import { P } from '../permissions';
import { packagesIn, type OrderedPackage } from '../rules';
import { brmPackages } from '../schema';
import { loadSettings } from '../settings';
import { lockPackages } from './packages';
import { heldWith, joinPackages } from './receive';

export const admin = shopAdmin('big-red-mailroom-2');

const detailsOn = (order: ShopOrder, p: OrderedPackage) => ({ recipient: order.buyerName, phone: order.buyerPhone, email: order.buyerEmail, carrier: p.carrier, tracking: p.tracking, trackingKey: p.trackingKey, building: p.building, room: p.room });

/** A file knows nothing about dorms and numbers, so it never empties what is already there. */
const onlyKnown = <T extends Record<string, unknown>>(values: T): Partial<T> => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) as Partial<T>;

/** Which packages an order keeps when some of it is refunded: handled ones before ones that never came. */
const STILL_THEIRS: Record<Package['status'], number> = { delivered: 5, out: 4, here: 3, expected: 2, returned: 1, canceled: 0 };

export async function applyOrder(s: Scope, order: ShopOrder): Promise<boolean> {
  await lockPackages(s);
  const saved = await s.db.select().from(brmPackages).where(and(s.where(brmPackages, 'include'), eq(brmPackages.orderId, order.id))).orderBy(asc(brmPackages.ordinal));
  const { pairs, left } = pairUnits<OrderedPackage, Package>(packagesIn(order), saved, [(p, row) => Boolean(p.trackingKey) && p.trackingKey === row.trackingKey, (p, row) => p.lineKey === row.lineKey], (row) => STILL_THEIRS[row.status]);
  let next = Math.max(0, ...saved.map((r) => r.ordinal)) + 1;
  let changed = false;

  for (const { incoming: p, existing } of pairs) {
    if (existing?.archivedAt) continue;
    const source = { customerId: order.customerId, orderedAt: order.placedAt, service: p.service, paidSize: p.paidSize, priceCents: p.priceCents, lineKey: p.lineKey, canceledInShopify: false };
    if (existing) {
      const after = await updateRecord(s, packageEntity, existing.id, { ...source, ...(existing.detailsEdited ? {} : onlyKnown(detailsOn(order, p))) });
      changed ||= after.updatedAt.getTime() !== existing.updatedAt.getTime();
      if (after.status === 'expected' && after.trackingKey && after.trackingKey !== existing.trackingKey) changed = (await joinHeld(s, after)) || changed;
      continue;
    }
    // Marked fulfilled in Shopify before the app ever saw it: that is its delivery record.
    const done = order.fulfillmentStatus === 'fulfilled' && order.fulfilledAt;
    const row = await createRecord(s, packageEntity, { ...source, ...detailsOn(order, p), orderId: order.id, orderNumber: order.orderNumber, ordinal: next, ...(done ? { status: 'delivered' as const, deliveredAt: order.fulfilledAt, recordedLater: true } : {}) });
    if (!done && row.trackingKey) await joinHeld(s, row);
    next += 1;
    changed = true;
  }
  for (const row of left) {
    if (row.canceledInShopify || row.archivedAt) continue;
    await updateRecord(s, packageEntity, row.id, { canceledInShopify: true });
    changed = true;
  }
  return changed;
}

/** "Package hasn't arrived yet? Order anyway": and the other way round, a held package finds its order by itself. */
async function joinHeld(s: Scope, expected: Package): Promise<boolean> {
  const held = await heldWith(s, expected.trackingKey!);
  if (!held) return false;
  await joinPackages(s, held, expected, await loadSettings(s.ctx));
  return true;
}

export const shop: Shop = { slug: 'brm', envPrefix: 'BRM', defaultStore: '3f1gf6-9c', orders: orderEntity, syncs: syncEntity, permission: P.importsWrite, writes: [P.packagesWrite, 'customers.read', 'customers.write'], applyOrder };
