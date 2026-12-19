/**
 * Everything a customer does on the website that a card pays for, in one shape:
 *
 *   1. prepare  in one transaction: check it all, save what will be charged (the orders and visits,
 *               or the extra lines) and write the checkout down, "open"
 *   2. charge   each order's lines on the chosen card (services/payments.ts)
 *   3. finish   paid: the orders appear, the term or the visit changes, the emails are queued.
 *               Refused: everything from step 1 is taken away again, as on the old site: "Nothing has
 *               been changed."
 *
 * The customer waits for all three. If the server stops, or the card processor does not answer, the
 * checkout stays open: the scheduled sweep (settleOpenCheckouts) finishes or undoes it once the
 * charge's outcome is known. A form's one-time key makes a double click do it once.
 */
import { and, eq, inArray, lt } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { customers } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { appointmentEntity, orderEntity, orderItemEntity, siteCheckoutEntity } from '../entities';
import { P } from '../permissions';
import { isClosedStatus } from '../rules';
import { brssAppointments, brssPayments, brssSiteCheckouts, type CardAttemptPurpose, type SiteCheckoutKind } from '../schema';
import { announceAppointment, findAppointment } from '../services/appointments';
import { activeLines, announceOrder, findOrder, recalcOrder } from '../services/orders';
import { alertManagers, deliver, templates } from '../services/outbox';
import { chargeLines, chargeStatus, refundPayment } from '../services/payments';
import { zoneOf } from '../services/catalog';
import type { SiteCustomer } from './accounts';
import { slotText, usd } from './html';

export type Checkout = typeof brssSiteCheckouts.$inferSelect;
export type Charge = { orderId: string; lineIds: string[] };

export type MovePayload = { appointmentId: string; fromDay: string | null; fromWindow: string | null; day?: string; timeWindow?: string; notes?: string | null; late: boolean; feeCents: number; totalCents: number };
export type ExtendPayload = { orderId: string; months: number; prearrival: boolean };
export type ShipPayload = { orderId: string; name: string | null; address1: string | null; address2: string | null; city: string | null; state: string | null; zip: string; phone: string | null; date: string | null };

/** A booking's orders, the ones with nothing due today included. */
export type OrderPayload = { orderIds: string[] };

/** What step 1 saved: the lines to charge, and what finishing needs to know. */
export type Prepared = { charges: Charge[]; payload: OrderPayload | MovePayload | ExtendPayload | ShipPayload };

export type CheckoutResult = { status: 'done'; checkout: Checkout } | { status: 'failed'; reason: string } | { status: 'waiting' };

export const WAITING_TEXT = 'Your bank has not answered yet. Please do not try again: we will email you as soon as the payment is confirmed, or call us at (607) 524-3130.';

const SWEEP_AFTER_MINUTES = 12;

const purposeOf = (kind: SiteCheckoutKind): CardAttemptPurpose => (kind === 'reschedule' || kind === 'cancel' ? 'fee' : 'payment');
const chargeKey = (checkout: Checkout, charge: Charge) => `site:${checkout.id}:${charge.orderId}`;

async function checkoutByKey(s: Scope, key: string): Promise<Checkout | null> {
  const [row] = await s.db.select().from(brssSiteCheckouts).where(and(s.where(brssSiteCheckouts, 'include'), eq(brssSiteCheckouts.key, key))).limit(1);
  return row ?? null;
}

async function checkoutById(s: Scope, id: string): Promise<Checkout> {
  const [row] = await s.db.select().from(brssSiteCheckouts).where(and(s.where(brssSiteCheckouts, 'include'), eq(brssSiteCheckouts.id, id))).limit(1);
  if (!row) throw new Error(`Website checkout ${id} is gone.`);
  return row;
}

/** Steps 1 to 3. `cardId` is one of the customer's saved cards (a typed card is saved first). */
export async function runCheckout(me: SiteCustomer, input: { key: string; kind: SiteCheckoutKind; cardId: string | null; prepare: (s: Scope) => Promise<Prepared> }): Promise<CheckoutResult> {
  if (!/^[\w-]{16,100}$/.test(input.key)) throw new ValidationError('Please reload the page and try again.');
  const key = `${me.customer.id}:${input.key}`;
  const checkout = await withScope(me.ctx, P.ordersWrite, async (s) => {
    await takeLock(s, `brss-site-checkout:${key}`);
    const earlier = await checkoutByKey(s, key);
    if (earlier) return earlier;
    const prepared = await input.prepare(s);
    return createRecord(s, siteCheckoutEntity, { customerId: me.customer.id, key, kind: input.kind, charges: prepared.charges, payload: { ...prepared.payload, cardId: input.cardId } });
  });
  if (checkout.status === 'done') return { status: 'done', checkout };
  if (checkout.status === 'failed') return { status: 'failed', reason: checkout.reason ?? 'Nothing was charged.' };
  return chargeAll(me.ctx, checkout, false);
}

/** Step 2, for every order of the checkout. One already charged with its key is never charged again. */
async function chargeAll(ctx: BusinessContext, checkout: Checkout, customerWaited: boolean): Promise<CheckoutResult> {
  const { cardId = null } = checkout.payload as { cardId?: string | null };
  for (const charge of checkout.charges) {
    const result = await chargeLines(ctx, P.paymentsWrite, { ...charge, purpose: purposeOf(checkout.kind), key: chargeKey(checkout, charge), savedCardId: cardId });
    if (result.status === 'failed') return undo(ctx, checkout.id, result.reason, customerWaited);
    if (result.status === 'unknown') return { status: 'waiting' };
  }
  return finish(ctx, checkout.id);
}

// ---- step 3 ----------------------------------------------------------------------------------

async function finish(ctx: BusinessContext, id: string): Promise<CheckoutResult> {
  return withScope(ctx, P.ordersWrite, async (s) => {
    await takeLock(s, `brss-site-finish:${id}`);
    const checkout = await checkoutById(s, id);
    if (checkout.status !== 'open') return checkout.status === 'done' ? { status: 'done', checkout } : { status: 'failed', reason: checkout.reason ?? '' };
    if (checkout.kind === 'order') await releaseOrders(s, checkout);
    else if (checkout.kind === 'extend') await applyExtension(s, checkout.payload as ExtendPayload);
    else if (checkout.kind === 'ship_home') await applyShipHome(s, checkout.payload as ShipPayload);
    else await applyVisitChange(s, checkout.kind, checkout.payload as MovePayload);
    const done = await updateRecord(s, siteCheckoutEntity, id, { status: 'done', finishedAt: new Date() });
    return { status: 'done', checkout: done };
  });
}

async function visitsOf(s: Scope, orderId: string) {
  return s.db.select().from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.orderId, orderId)));
}

/** The card went through: the orders appear in the console and their emails are queued. */
async function releaseOrders(s: Scope, checkout: Checkout): Promise<void> {
  for (const orderId of orderIdsOf(checkout)) {
    const order = await updateRecord(s, orderEntity, orderId, { awaitingPayment: false, isTest: false });
    await announceOrder(s, order);
    for (const visit of await visitsOf(s, orderId)) await announceAppointment(s, visit, order.orderNumber);
  }
}

/** Every order of a booking: charged ones and (in the payload) those with nothing due today. */
export function orderIdsOf(checkout: Checkout): string[] {
  const listed = (checkout.payload as { orderIds?: string[] }).orderIds ?? [];
  return [...new Set([...listed, ...checkout.charges.map((c) => c.orderId)])];
}

async function applyExtension(s: Scope, p: ExtendPayload): Promise<void> {
  const order = await findOrder(s, p.orderId);
  await updateRecord(s, orderEntity, order.id, { storageTermMonths: (order.storageTermMonths ?? 0) + p.months, prearrival: p.prearrival });
  await recalcOrder(s, order.id); // moves the storage end date
}

async function applyShipHome(s: Scope, p: ShipPayload): Promise<void> {
  const order = await findOrder(s, p.orderId);
  await updateRecord(s, orderEntity, order.id, {
    types: order.types.includes('ship_to_home') ? order.types : [...order.types, 'ship_to_home'],
    shipHomeName: p.name,
    shipHomeAddress1: p.address1,
    shipHomeAddress2: p.address2,
    shipHomeCity: p.city,
    shipHomeState: p.state,
    shipHomeZip: p.zip,
    shipHomePhone: p.phone,
    shipHomeDate: p.date,
    shipHomeZone: await zoneOf(s, p.zip),
  });
  await alertManagers(s, `Ship stored items: order ${order.orderNumber}`, `A customer asked online for the items stored on order ${order.orderNumber} to be shipped${p.date ? ` on ${p.date}` : ''}, and paid for it.\n\nTo: ${[p.name, p.address1, p.address2, p.city, p.state, p.zip].filter(Boolean).join(', ')}\nPhone: ${p.phone ?? ''}`, { orderId: order.id });
}

/** Moves or cancels the visit. Also used directly when there is no fee to charge. */
export async function applyVisitChange(s: Scope, kind: 'reschedule' | 'cancel', p: MovePayload): Promise<void> {
  const before = await findAppointment(s, p.appointmentId);
  const order = before.orderId ? await findOrder(s, before.orderId) : null;
  const was = slotText(p.fromDay, p.fromWindow);
  const { late } = p;
  const place = [before.region, before.building, before.room, before.address1, before.city].filter(Boolean).join(', ');
  const facts = `Appointment: ${before.appointmentNumber} (${before.type})\nOrder: ${order?.orderNumber ?? ''}\nCustomer phone: ${before.contactPhone ?? ''}\nPlace: ${place}`;
  const fee = p.feeCents > 0 ? `\nFee charged: ${usd(p.totalCents)} (including tax)` : '';
  if (kind === 'reschedule') {
    const after = await updateRecord(s, appointmentEntity, before.id, { day: p.day, timeWindow: p.timeWindow, ...(p.notes === undefined ? {} : { notes: p.notes }), status: 'unconfirmed' });
    const now = slotText(after.day, after.timeWindow);
    await deliver(s, { channel: 'email', to: after.contactEmail, orderId: order?.id, appointmentId: after.id, ...templates.appointmentMoved(after, order?.orderNumber ?? '', p.feeCents, true) });
    if (late) await alertManagers(s, `URGENT: Late reschedule ${before.appointmentNumber}: ${was} -> ${now}`, `A customer rescheduled at the last minute. Please tell the truck.\n\nWas: ${was}\nNow: ${now}${fee}\n\n${facts}`, { orderId: order?.id });
    return;
  }
  const after = await updateRecord(s, appointmentEntity, before.id, { status: 'cancelled', lockedAt: new Date() });
  await deliver(s, { channel: 'email', to: after.contactEmail, orderId: order?.id, appointmentId: after.id, ...templates.appointmentCancelled(after, order?.orderNumber ?? '', p.feeCents, true) });
  if (late) await alertManagers(s, `URGENT: Late cancellation ${before.appointmentNumber}: ${was}`, `A customer cancelled at the last minute. Please tell the truck.\n\nCancelled slot: ${was}${fee}\n\n${facts}`, { orderId: order?.id });
  // Nothing left to come and nothing collected: the order is cancelled too.
  if (order?.status === 'open') {
    const others = (await visitsOf(s, order.id)).filter((v) => v.id !== before.id);
    if (!others.some((v) => !isClosedStatus(v.status)) && !others.some((v) => v.status === 'completed')) await updateRecord(s, orderEntity, order.id, { status: 'cancelled' });
  }
}

// ---- undoing ---------------------------------------------------------------------------------

/**
 * The card was refused: money already taken for this checkout goes back, then step 1 is undone.
 * `tell`: the customer is no longer at the screen (they were asked to wait), so they are emailed.
 */
async function undo(ctx: BusinessContext, id: string, reason: string, tell = false): Promise<CheckoutResult> {
  const { checkout, paid } = await withScope(ctx, P.paymentsWrite, async (s) => {
    const row = await checkoutById(s, id);
    const keys = row.charges.map((c) => chargeKey(row, c));
    const payments = keys.length ? await s.db.select().from(brssPayments).where(and(s.where(brssPayments), inArray(brssPayments.idempotencyKey, keys))) : [];
    return { checkout: row, paid: payments };
  });
  if (checkout.status !== 'open') return checkout.status === 'done' ? { status: 'done', checkout } : { status: 'failed', reason: checkout.reason ?? reason };
  for (const payment of paid) {
    const left = payment.amountCents - payment.refundedCents;
    if (left > 0) await refundPayment(ctx, payment.orderId!, payment.id, { amount: (left / 100).toFixed(2), notes: 'The rest of the booking could not be paid, so it was not placed.' });
  }
  return withScope(ctx, P.ordersWrite, async (s) => {
    await takeLock(s, `brss-site-finish:${id}`);
    const fresh = await checkoutById(s, id);
    if (fresh.status !== 'open') return { status: 'failed', reason: fresh.reason ?? reason };
    if (fresh.kind === 'order') for (const orderId of orderIdsOf(fresh)) await dropOrder(s, orderId, paid.some((p) => p.orderId === orderId));
    else
      for (const charge of fresh.charges) {
        for (const line of await activeLines(s, charge.orderId)) if (charge.lineIds.includes(line.id) && line.status !== 'paid') await archiveRecord(s, orderItemEntity, line.id);
        await recalcOrder(s, charge.orderId);
      }
    await updateRecord(s, siteCheckoutEntity, id, { status: 'failed', reason, finishedAt: new Date() });
    if (tell) await tellNotDone(s, fresh, paid.length > 0);
    return { status: 'failed', reason };
  });
}

async function tellNotDone(s: Scope, checkout: Checkout, refunded: boolean): Promise<void> {
  const [customer] = await s.db.select({ email: customers.email, firstName: customers.firstName }).from(customers).where(and(s.where(customers, 'include'), eq(customers.id, checkout.customerId))).limit(1);
  const what = checkout.kind === 'order' ? 'place your order' : 'make the change to your order';
  await deliver(s, {
    channel: 'email',
    template: 'Website: payment not completed',
    to: customer?.email ?? null,
    subject: 'Your payment did not go through',
    body: `Hi ${customer?.firstName || 'there'},\n\nYour bank did not confirm the payment, so we could not ${what}. ${refunded ? 'What was charged has been refunded.' : 'Nothing was charged.'}\n\nPlease try again on our website, or call us at (607) 524-3130.`,
    sendAt: new Date(),
  });
}

/**
 * An order nobody paid for is taken away. One whose payment was refunded is kept, cancelled, for the
 * books, and stays hidden (awaitingPayment): the customer never placed it.
 */
async function dropOrder(s: Scope, orderId: string, keep: boolean): Promise<void> {
  for (const visit of await visitsOf(s, orderId)) {
    await updateRecord(s, appointmentEntity, visit.id, { status: 'cancelled', lockedAt: new Date() });
    if (!keep) await archiveRecord(s, appointmentEntity, visit.id);
  }
  await updateRecord(s, orderEntity, orderId, { status: 'cancelled' });
  if (keep) return;
  for (const line of await activeLines(s, orderId)) await archiveRecord(s, orderItemEntity, line.id);
  await archiveRecord(s, orderEntity, orderId);
}

// ---- the scheduled sweep -----------------------------------------------------------------------

/**
 * Checkouts the customer did not see the end of. Runs after the card catch-up has asked the
 * processor about open charges: all paid = finished; any refused or none started = undone.
 */
export async function settleOpenCheckouts(ctx: BusinessContext, now: Date = new Date()): Promise<string> {
  const open = await withScope(ctx, P.ordersWrite, (s) =>
    s.db.select().from(brssSiteCheckouts).where(and(s.where(brssSiteCheckouts), eq(brssSiteCheckouts.status, 'open'), lt(brssSiteCheckouts.createdAt, new Date(now.getTime() - SWEEP_AFTER_MINUTES * 60_000)))).limit(100),
  );
  let finished = 0;
  let undone = 0;
  for (const checkout of open) {
    const states = await withScope(ctx, P.paymentsWrite, (s) => Promise.all(checkout.charges.map((c) => chargeStatus(s, chargeKey(checkout, c)))));
    // Still open at the processor: the catch-up gives up on those after two hours at most.
    if (states.some((state) => state === 'created' || state === 'waiting')) continue;
    const refused = states.some((state) => state === 'failed' || state === 'cancelled');
    // Some orders of a booking paid and the rest never asked for: asked for now.
    const result = !refused && (states.length === 0 || states.includes('succeeded')) ? await chargeAll(ctx, checkout, true) : await undo(ctx, checkout.id, 'The card was not charged.', true);
    if (result.status === 'done') finished += 1;
    if (result.status === 'failed') undone += 1;
  }
  return `open ${open.length}, finished ${finished}, undone ${undone}`;
}
