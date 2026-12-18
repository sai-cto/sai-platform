/**
 * What a customer can do with stored items from the order page: extend the storage (BRSS_ExtendStorage),
 * have them delivered (BRSS_DeliverStoredArticles) or shipped (BRSS_ShipHomeStoredArticles), say they
 * are not needed, or cancel the order. Which buttons show and whether the change is allowed is the same
 * function, asked again inside the transaction that makes the change.
 */
import { and, eq } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { updateRecord } from '@/core/records/records';
import { orderEntity } from '../entities';
import { P } from '../permissions';
import { addDays, computeAmounts, isClosedStatus, isStillStored, lateChangeFor, shipHomeLines, storageLine } from '../rules';
import { brssSiteCheckouts } from '../schema';
import { createAppointmentInScope } from '../services/appointments';
import { loadRates, zoneOf } from '../services/catalog';
import { today } from '../services/common';
import { addLine, recalcOrder, setOrderStatusInScope, type NewLine } from '../services/orders';
import { alertManagers } from '../services/outbox';
import type { SiteCustomer } from './accounts';
import type { ShipPayload } from './checkout';
import type { ShipDraft, VisitDraft } from './forms';
import { mediumDay, parseUsDay, usDay } from './html';
import { deliveryScheduled, loadOwnOrder, type OwnOrder } from './my-orders';
import { latestPickup, toAppointment } from './visit-rules';

/** "I don't need my items" shows from this many days before the storage ends. */
const DISCARD_FROM_DAYS = 7;

export type Allowed = { cancel: boolean; extend: boolean; deliver: boolean; ship: boolean; discard: boolean };

export function allowedChanges({ order, visits, articles, settings }: OwnOrder, now = new Date()): Allowed {
  const live = visits.filter((v) => !isClosedStatus(v.status));
  const nearest = visits.filter((v) => v.status !== 'cancelled' && v.day)[0]?.day ?? null;
  // Inside the late window a cancellation is charged, so it goes through "Reschedule or cancel".
  const anyLate = live.some((v) => lateChangeFor({ now, day: v.day, window: v.timeWindow, lateHours: settings.lateChangeHours, feeCents: 0 }).late);
  const storedHere = order.types.includes('storage') && (order.status === 'open' || order.status === 'activated') && articles.length > 0 && !deliveryScheduled(order, visits) && !order.deliveredOn && !order.itemsDiscardedOn;
  return {
    cancel: order.status === 'open' && (nearest === null || nearest > today(now)) && !anyLate,
    extend: storedHere,
    deliver: storedHere && !order.prearrival && !order.types.includes('ship_to_home'),
    ship: storedHere && !order.types.includes('ship_to_home') && articles.some((a) => a.type === 'standard_box'),
    discard: isStillStored(order) && articles.length > 0 && today(now) >= addDays(order.storageExpirationDate!, -DISCARD_FROM_DAYS),
  };
}

const NOT_NOW = 'This can no longer be done online for this order. Please reload the page, or call us at (607) 524-3130.';
const STILL_OPEN = 'Another change to this order is still being processed. Please wait a few minutes and reload the page.';

/** The order again, locked and fresh, with nothing else of the customer's under way on it. */
export async function lockOwnOrder(s: Scope, me: SiteCustomer, orderId: string): Promise<OwnOrder> {
  await takeLock(s, `brss-site-order:${orderId}`);
  const data = await loadOwnOrder(s, me, orderId);
  if (!data) throw new ValidationError('Order not found');
  const open = await s.db.select({ charges: brssSiteCheckouts.charges }).from(brssSiteCheckouts).where(and(s.where(brssSiteCheckouts), eq(brssSiteCheckouts.customerId, me.customer.id), eq(brssSiteCheckouts.status, 'open')));
  if (open.some((row) => row.charges.some((c) => c.orderId === orderId))) throw new ValidationError(STILL_OPEN);
  return data;
}

async function lockFor(s: Scope, me: SiteCustomer, orderId: string, change: keyof Allowed): Promise<OwnOrder> {
  const data = await lockOwnOrder(s, me, orderId);
  if (!allowedChanges(data)[change]) throw new ValidationError(NOT_NOW);
  return data;
}

// ---- prices ------------------------------------------------------------------------------------

export type Priced = { lines: (NewLine & { item: string; name: string })[]; subtotalCents: number; taxCents: number; totalCents: number };

function priced(lines: Priced['lines'], taxPercent: number): Priced {
  const { subtotalCents, taxCents, totalCents } = computeAmounts({ subtotalCents: lines.reduce((sum, l) => sum + l.unitPriceCents, 0), taxPercent });
  return { lines, subtotalCents, taxCents, totalCents };
}

/** The same price as a new order of that many months, for every item in storage. */
export function extensionPrice({ articles, catalog, settings }: OwnOrder, months: number): Priced {
  const lines = articles.flatMap((article) => {
    const product = article.productId ? catalog.byId.get(article.productId) : null;
    const line = storageLine({
      type: article.type,
      billableWeight: article.billableWeight,
      product: product ? { id: product.id, name: product.name, priceCents: product.priceCents, isOther: product.role === 'other_non_boxed' } : null,
      otherStoragePriceCents: article.otherStoragePriceCents,
      termMonths: months,
      termProducts: catalog.termProducts,
      overweightThresholdLbs: settings.overweightThresholdLbs,
    });
    if (!line) return [];
    // Not "automatic": the pricing rules own the first term's line of each item, not the added months.
    return [{ productId: line.productId, description: `${article.articleNumber}: ${months} more months, ${line.description}`, unitPriceCents: line.unitPriceCents, kind: 'storage' as const, automatic: false, articleId: article.id, item: article.articleNumber, name: (line.productId ? catalog.byId.get(line.productId)?.name : null) ?? line.description }];
  });
  return priced(lines, settings.taxPercent);
}

export async function shippingPrice(s: Scope, { articles, catalog, settings }: OwnOrder, zip: string): Promise<Priced & { error: string | null }> {
  const zone = await zoneOf(s, zip);
  const boxes = articles.filter((a) => a.type === 'standard_box').map((a) => ({ articleId: a.id, billableWeight: a.billableWeight ?? 0, number: a.articleNumber }));
  const result = shipHomeLines({ zone, boxes, rates: await loadRates(s, zone) });
  const product = catalog.byRole.ship_to_home;
  const lines = result.lines.map((line) => {
    const box = boxes.find((b) => b.articleId === line.articleId)!;
    return { productId: product?.id ?? null, description: `${box.number}: Ship to Home, zone ${zone}, ${box.billableWeight} lb`, unitPriceCents: line.unitPriceCents, kind: 'ship_home' as const, automatic: true, articleId: line.articleId, item: box.number, name: product?.name ?? 'Ship to Home' };
  });
  return { ...priced(lines, settings.taxPercent), error: result.error ? 'We can’t work out the price of shipping to this zip code online. Please check the zip code, or call us at (607) 524-3130.' : null };
}

async function addLines(s: Scope, orderId: string, { lines }: Priced): Promise<{ orderId: string; lineIds: string[] }> {
  const ids: string[] = [];
  for (const { productId, description, unitPriceCents, kind, automatic, articleId } of lines) ids.push((await addLine(s, orderId, { productId, description, unitPriceCents, kind, automatic, articleId })).id);
  await recalcOrder(s, orderId);
  return { orderId, lineIds: ids };
}

// ---- the paid changes: step 1 of a checkout (checkout.ts) ------------------------------------------

export const PRICE_CHANGED = 'The price has changed since this page was opened. Please reload the page to see it. Nothing was charged.';

/**
 * The added months would be charged twice if the first term is still to be charged (the pricing rules
 * then price the whole, longer term). Items that came with an imported order are never priced again.
 */
export function extensionMustWait({ lines, newArticleIds }: OwnOrder): string | null {
  const storage = lines.filter((l) => l.kind === 'storage');
  const open = storage.some((l) => l.status !== 'paid') || newArticleIds.some((id) => !storage.some((l) => l.articleId === id));
  return open ? 'The first storage term of this order has not been paid yet. Please call us at (607) 524-3130 to extend it.' : null;
}

export async function prepareExtension(s: Scope, me: SiteCustomer, orderId: string, { months, prearrival }: { months: number; prearrival: boolean }, shownCents: number) {
  const data = await lockFor(s, me, orderId, 'extend');
  const wait = extensionMustWait(data);
  if (wait) throw new ValidationError(wait);
  const price = extensionPrice(data, months);
  if (price.lines.length === 0 || price.totalCents <= 0) throw new ValidationError('We can’t price this extension online. Please call us at (607) 524-3130.');
  if (price.totalCents !== shownCents) throw new ValidationError(PRICE_CHANGED);
  return { charges: [await addLines(s, orderId, price)], payload: { orderId, months, prearrival } };
}

export async function prepareShipping(s: Scope, me: SiteCustomer, orderId: string, ship: ShipDraft, shownCents: number) {
  const data = await lockFor(s, me, orderId, 'ship');
  const price = await shippingPrice(s, data, ship.zip);
  if (price.error || price.lines.length === 0) throw new ValidationError(price.error ?? NOT_NOW);
  if (price.totalCents !== shownCents) throw new ValidationError(PRICE_CHANGED);
  const payload: ShipPayload = { orderId, name: ship.name || null, address1: ship.address1 || null, address2: ship.address2 || null, city: ship.city || null, state: ship.state || null, zip: ship.zip, phone: ship.phone || null, date: parseUsDay(ship.date) };
  return { charges: [await addLines(s, orderId, price)], payload };
}

// ---- the free changes ------------------------------------------------------------------------------

export const deliveryTooEarly = (pickup: string): string => `Your delivery has to be after your pickup on ${usDay(pickup).replace(/\b0/g, '')}. Please pick a later date.`;

export async function scheduleDelivery(me: SiteCustomer, orderId: string, visit: VisitDraft): Promise<void> {
  await withScope(me.ctx, P.ordersWrite, async (s) => {
    const { order } = await lockFor(s, me, orderId, 'deliver');
    const pickup = await latestPickup(s, orderId);
    const day = parseUsDay(visit.date);
    if (pickup && day && day <= pickup) throw new ValidationError(deliveryTooEarly(pickup));
    if (order.storageExpirationDate && day && day > order.storageExpirationDate) throw new ValidationError(`Your storage ends on ${mediumDay(order.storageExpirationDate)}. Please pick an earlier date, or extend your storage first.`);
    await createAppointmentInScope(s, order, toAppointment('delivery', visit, { contactName: me.name, contactEmail: me.customer.email ?? '', classYear: me.profile?.classYear ?? '' }));
  });
}

export const DISCARDED = 'Thank you. We have noted that you no longer need these items, and our team will dispose of them. No more storage charges will be made for this order.';

export async function discardItems(me: SiteCustomer, orderId: string): Promise<void> {
  await withScope(me.ctx, P.ordersWrite, async (s) => {
    const { order, articles } = await lockFor(s, me, orderId, 'discard');
    await updateRecord(s, orderEntity, orderId, { itemsDiscardedOn: today() });
    await alertManagers(
      s,
      `Items not needed: order ${order.orderNumber}`,
      `${me.name} told us on the website that they no longer need the items stored on order ${order.orderNumber}, and that we can throw them away.\n\nItems: ${articles.map((a) => [a.articleNumber, a.description].filter(Boolean).join(' ')).join(', ')}\nStorage ends: ${order.storageExpirationDate ?? ''}\n\nOverdue charges and reminders stop for this order.`,
      { orderId },
    );
  });
}

export async function cancelOrder(me: SiteCustomer, orderId: string): Promise<void> {
  await withScope(me.ctx, P.ordersWrite, async (s) => {
    const { order } = await lockFor(s, me, orderId, 'cancel');
    await setOrderStatusInScope(s, order, 'cancelled');
    // As on the old site nothing is refunded by itself; the managers hear that money was paid.
    if (order.paidCents > 0) await alertManagers(s, `Paid order cancelled online: ${order.orderNumber}`, `${me.name} cancelled order ${order.orderNumber} on the website. $${(order.paidCents / 100).toFixed(2)} was already paid on it. Nothing was refunded automatically: please check whether a refund is due.`, { orderId });
  });
}
