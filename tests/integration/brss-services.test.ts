/**
 * BRSS services, end to end against the real database and the seeded demo price list
 * (the same fake data test mode has): a manager's day and a crew member's day, the fee rules, and what BRSS Staff
 * are refused. Demo prices: storage $1.30 a pound for a 4-month term, Couch $37.50 a month,
 * peak fee $25, packing $125 an hour ($175 in May), tax 8%.
 * Fake people only (example.com). Nothing here sends an email or charges a card.
 */
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { withScope } from '@/core/db/scope';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '@/modules/brss/permissions';
import { addDays, addMonths, appointmentStart } from '@/modules/brss/rules';
import { brssOutbox, brssPayments } from '@/modules/brss/schema';
import {
  addBlockedDate,
  cancelAppointment,
  createAppointment,
  getAppointmentDetail,
  listAppointments,
  markNoShow,
  rescheduleAppointment,
  setAppointmentStatus,
} from '@/modules/brss/services/appointments';
import { createProduct, getCatalog, saveZipZone, saveZoneRate, setProductPrice } from '@/modules/brss/services/catalog';
import { today } from '@/modules/brss/services/common';
import {
  addVisitItems,
  addVisitLine,
  answerPacking,
  completeVisit,
  crewEnRoute,
  crewNoShow,
  getVisit,
  markDelivered,
  recordVisitPayment,
  removeVisitItem,
  removeVisitLine,
  reportIssue,
  reviewCharges,
  setVisitLocations,
  visitsOn,
} from '@/modules/brss/services/crew';
import { createCustomer, getCustomer, listCustomers, updateCustomer } from '@/modules/brss/services/customers';
import { staffExports } from '@/modules/brss/services/exports';
import { getItem, listItems, setOrderItemsStatus, updateItem } from '@/modules/brss/services/items';
import { applyHousing, createMoveRequest, dashboard, listIssues, listMoveRequests, previewHousing, updateMoveRequest } from '@/modules/brss/services/manager';
import {
  addOrderLine,
  createOrder,
  getOrderDetail,
  listOrders,
  recordPayment,
  recordRefund,
  removeOrderLine,
  setOrderStatus,
  updateOrder,
  type OrderInput,
} from '@/modules/brss/services/orders';
import { listOutbox } from '@/modules/brss/services/outbox';
import { setAppointmentCrew } from '@/modules/brss/services/crew-assignments';
import { paidByYear, runReport, unpaidOrders } from '@/modules/brss/services/reports';
import { searchBrss } from '@/modules/brss/services/search';
import { getSettings, saveSettings } from '@/modules/brss/services/settings';
import { USERS, ctxFor, logFor } from './helpers';

const admin = () => ctxFor(USERS.brssAdmin, 'brss');
const staff = () => ctxFor(USERS.brssStaff, 'brss');

let counter = 0;
const tag = () => `${Date.now().toString(36)}b${(counter += 1)}`;
const key = () => `test-${tag()}`;
const W9 = '9 AM - 11 AM';
const W1 = '1 PM - 3 PM';
/** A day well clear of the seeded blocked dates (today + 40, 47, 48) and of other tests. */
/**
 * Far-off visit days, 100 + n days ahead (n up to 75), kept out of May as a block: May holds the
 * peak fee (May 8 to 22) and the peak packing month, which would add charges these tests do not
 * expect. Without this the tests failed every year from mid-December (100 + 42 days = May 8).
 * Tests about the peak use mayDay().
 */
const FAR_BASE = (() => {
  const base = addDays(today(), 100);
  const end = addDays(base, 75);
  for (const year of new Set([base.slice(0, 4), end.slice(0, 4)]))
    if (base <= `${year}-05-31` && end >= `${year}-05-01`) return `${year}-06-01`;
  return base;
})();
const farDay = (n: number) => addDays(FAR_BASE, n);
/** May 10 of next year: inside the peak window (May 8 to 22) and the peak packing month. */
const mayDay = (day = 10) => `${Number(today().slice(0, 4)) + 1}-05-${String(day).padStart(2, '0')}`;

function person(): Pick<OrderInput, 'firstName' | 'lastName' | 'email' | 'phone'> {
  const t = tag();
  return { firstName: 'Test', lastName: `Customer${t}`, email: `brss.${t}@example.com`, phone: '607-555-0142' };
}

async function storageOrder(ctx: BusinessContext, extra: Partial<OrderInput> = {}) {
  return createOrder(ctx, { ...person(), types: ['storage'], storageTermMonths: '4', ...extra });
}

/** A visit booked by a manager, minimum notice and blocked dates overridden. */
async function visit(ctx: BusinessContext, orderId: string, type: string, day: string, window: string = W9) {
  return createAppointment(ctx, orderId, { type, day, timeWindow: window, region: 'North Campus', building: 'Risley', room: '101', override: true });
}

/** The same, with the BRSS Staff test user on its crew (crew see only visits they are on). */
async function crewVisit(ctx: BusinessContext, orderId: string, type: string, day: string, window: string = W9) {
  const booked = await visit(ctx, orderId, type, day, window);
  await setAppointmentCrew(ctx, booked.id, [(await staff()).actor.id!]);
  return booked;
}

const detail = async (orderId: string) => getOrderDetail(await admin(), orderId);
const lineKinds = (lines: { kind: string }[]) => lines.map((l) => l.kind).sort();
const product = async (name: string) => {
  const found = (await getCatalog(await admin())).products.find((p) => p.name === name);
  if (!found) throw new Error(`No demo product ${name}`);
  return found;
};

// ================================================================ a manager's storage order

describe('BRSS: a storage order from booking to delivery (manager)', () => {
  it('creates an order, books the pickup, prices the items, records the payment once, stores and delivers', async () => {
    const ctx = await admin();
    const order = await storageOrder(ctx);
    expect(order).toMatchObject({ status: 'open', types: ['storage'], storageTermMonths: 4, storageEffectiveDate: null, totalCents: 0 });
    expect(order.orderNumber).toMatch(/^\d{8}$/);

    const pickup = await visit(ctx, order.id, 'pickup', mayDay(10));
    expect(pickup).toMatchObject({ status: 'unconfirmed', type: 'pickup', timeWindow: W9, building: 'Risley' });
    expect((await detail(order.id)).order.campusCategory).toBe('On-Campus');

    // Unconfirmed → Confirmed → Truck En Route.
    expect((await setAppointmentStatus(ctx, pickup.id, 'confirmed')).status).toBe('confirmed');
    await crewEnRoute(ctx, pickup.id);
    await expect(setAppointmentStatus(ctx, pickup.id, 'cancelled')).rejects.toThrow(/Use Cancel or No-show/);

    // Items: a 30 lb box, an 80 lb box, a couch, an "Other" at $75.
    const couch = await product('Couch');
    const other = await product('Other');
    await addVisitItems(ctx, pickup.id, { type: 'standard_box', weight: '30' });
    await addVisitItems(ctx, pickup.id, { type: 'standard_box', weight: '10', length: '20', width: '20', height: '28' }); // 11,200 ÷ 139 = 80.6 → 81 lb
    await addVisitItems(ctx, pickup.id, { type: 'non_boxed', productId: couch.id });
    await addVisitItems(ctx, pickup.id, { type: 'non_boxed', productId: other.id, description: 'Surfboard', otherPrice: '75' });
    await expect(addVisitItems(ctx, pickup.id, { type: 'non_boxed', productId: other.id, description: 'No price' })).rejects.toThrow(/needs its storage price/);
    await expect(addVisitItems(ctx, pickup.id, { type: 'standard_box', weight: '151' })).rejects.toThrow('Billable weight must be within 1-150 lbs range.');
    await expect(addVisitItems(ctx, pickup.id, { type: 'standard_box', weight: '20', quantity: '51' })).rejects.toThrow('Quantity must be a whole number from 1 to 50.');

    let d = await detail(order.id);
    expect(d.articles).toHaveLength(4);
    const price = (kind: string, match: (description: string) => boolean = () => true) => d.lines.filter((l) => l.kind === kind && match(l.description)).map((l) => l.totalCents);
    // storage × term: 30 lb × $1.30 = $39; 81 lb × $1.30 = $105.30; Couch $37.50 × 4 = $150; Other $75 once.
    expect(price('storage').sort((a, b) => a - b)).toEqual([3900, 7500, 10530, 15000]);
    // The peak fee ($25) is on the order once, however many items were added.
    expect(price('peak_fee')).toEqual([2500]);
    expect(d.order.subtotalCents).toBe(3900 + 7500 + 10530 + 15000 + 2500);
    expect(d.order.taxCents).toBe(Math.round(d.order.subtotalCents * 0.08));
    expect(d.order.unpaidItems).toBe(5);

    // The packing question must be answered before the visit can be charged or completed.
    await expect(completeVisit(ctx, pickup.id)).rejects.toThrow('Please answer the packing question: did you pack for the customer?');
    await expect(recordVisitPayment(ctx, pickup.id, { method: 'cash', key: key() })).rejects.toThrow(/packing question/);
    await expect(answerPacking(ctx, pickup.id, { answer: 'yes' })).rejects.toThrow(/how many hours/);
    await answerPacking(ctx, pickup.id, { answer: 'yes', hours: '1.2' });
    d = await detail(order.id);
    // 1.2 h is charged as 1.5 h, at the May (peak) packing price of $175: $262.50.
    expect(d.lines.find((l) => l.kind === 'packing')).toMatchObject({ quantityHundredths: 150, unitPriceCents: 17500, totalCents: 26250 });
    await answerPacking(ctx, pickup.id, { answer: 'no' });
    d = await detail(order.id);
    expect(d.lines.some((l) => l.kind === 'packing')).toBe(false);

    // A manager waives the peak fee; it does not come back when the charges are refreshed.
    const peak = d.lines.find((l) => l.kind === 'peak_fee')!;
    await removeVisitLine(ctx, pickup.id, peak.id);
    await reviewCharges(ctx, pickup.id);
    d = await detail(order.id);
    expect(d.lines.some((l) => l.kind === 'peak_fee')).toBe(false);
    expect(d.order.peakFeeWaived).toBe(true);
    const subtotal = 3900 + 7500 + 10530 + 15000;
    expect(d.due).toMatchObject({ subtotalCents: subtotal, taxCents: 2954, totalCents: subtotal + 2954, unpaidLines: 4 });

    // Record the payment: card, last four only, $10 tip (not taxed). A retry records nothing new.
    const k = key();
    await expect(recordVisitPayment(ctx, pickup.id, { method: 'card', reference: '4111 1111 1111 1111', key: key() })).rejects.toThrow(/full card number/);
    const paid = await recordVisitPayment(ctx, pickup.id, { method: 'card', cardLast4: '4242', tip: '10', key: k });
    expect(paid).toEqual({ repeated: false, totalCents: subtotal + 2954 + 1000 });
    expect(await recordVisitPayment(ctx, pickup.id, { method: 'card', cardLast4: '4242', tip: '10', key: k })).toEqual({ repeated: true, totalCents: subtotal + 2954 + 1000 });
    d = await detail(order.id);
    expect(d.payments).toHaveLength(1);
    expect(d.payments[0]).toMatchObject({ kind: 'charge', method: 'card', cardLast4: '4242', amountCents: subtotal + 3954, subtotalCents: subtotal, taxCents: 2954, tipCents: 1000, discountCents: 0, appointmentId: pickup.id });
    expect(d.payments[0].amountDescription).toContain(`Total = ${((subtotal + 3954) / 100).toFixed(2)}`);
    expect(d.lines.every((l) => l.status === 'paid')).toBe(true);
    expect(d.order).toMatchObject({ unpaidItems: 0, paidCents: subtotal + 3954, tipCents: 1000 });
    expect(d.due.totalCents).toBe(0);

    // Payment completes the visit and locks it; the storage starts on the day of the pickup.
    const done = d.appointments.find((a) => a.id === pickup.id)!;
    expect(done.status).toBe('completed');
    expect(done.lockedAt).not.toBeNull();
    expect(d.order.storageEffectiveDate).toBe(mayDay(10));
    expect(d.order.storageExpirationDate).toBe(addMonths(mayDay(10), 4));

    // A second pickup completed later never overwrites the storage start.
    const second = await visit(ctx, order.id, 'pickup', mayDay(12));
    await setAppointmentStatus(ctx, second.id, 'completed');
    expect((await detail(order.id)).order.storageEffectiveDate).toBe(mayDay(10));

    // Delivery: only AFTER the latest pickup.
    await expect(visit(ctx, order.id, 'delivery', mayDay(12))).rejects.toThrow(/Your delivery has to be after your pickup on/);
    await expect(visit(ctx, order.id, 'delivery', mayDay(9))).rejects.toThrow(/after your pickup/);
    const delivery = await visit(ctx, order.id, 'delivery', mayDay(13), W1);
    // …and a pickup cannot be moved onto or past it.
    const third = await visit(ctx, order.id, 'pickup', mayDay(11));
    await expect(rescheduleAppointment(ctx, third.id, { day: mayDay(13), timeWindow: W9, override: true })).rejects.toThrow(/The pickup has to be before the delivery/);
    await cancelAppointment(ctx, third.id, { waiveFee: true });

    // Warehouse locations: all four parts make an item "Stored".
    const ids = d.articles.map((a) => a.article.id);
    expect(d.articles.every((a) => a.article.status === 'on_truck_to_warehouse')).toBe(true);
    expect(await setVisitLocations(ctx, pickup.id, { articleIds: ids.slice(0, 3), warehouse: 'Mecklenburg', section: 'Boxes', row: 'C', pallet: '12' })).toBe(3);
    await updateItem(ctx, ids[3], { warehouse: 'Lansing', section: 'Furniture' }); // incomplete: not yet Stored
    await expect(updateItem(ctx, ids[3], { warehouse: 'Narnia' })).rejects.toBeInstanceOf(ValidationError);
    await expect(updateItem(ctx, ids[3], { warehouse: 'Lansing', pallet: 'x9' })).rejects.toThrow(/pallet is a number/);
    d = await detail(order.id);
    expect(d.articles.filter((a) => a.article.status === 'stored')).toHaveLength(3);
    expect(d.articles.find((a) => a.article.id === ids[3])!.article).toMatchObject({ status: 'on_truck_to_warehouse', warehouse: 'Lansing', row: null });
    const missing = await listItems(ctx, { missing: true, q: d.articles[0].article.articleNumber });
    expect(missing.rows).toHaveLength(0);

    // Delivered: order delivered today, every item Delivered, the visit Completed.
    await markDelivered(ctx, delivery.id);
    await markDelivered(ctx, delivery.id); // a repeat tap changes nothing
    d = await detail(order.id);
    expect(d.order.deliveredOn).toBe(today());
    expect(d.articles.every((a) => a.article.status === 'delivered')).toBe(true);
    expect(d.appointments.find((a) => a.id === delivery.id)!.status).toBe('completed');
    await expect(markDelivered(ctx, pickup.id)).rejects.toThrow('Only a delivery visit can be marked Delivered.');

    // A refund is a note of money sent back (nothing is refunded here); never more than was paid.
    const payment = d.payments[0];
    await recordRefund(ctx, order.id, payment.id, { amount: '50', notes: 'Damaged box' });
    await expect(recordRefund(ctx, order.id, payment.id, { amount: '99999' })).rejects.toThrow(/more than was paid/);
    d = await detail(order.id);
    expect(d.payments[0]).toMatchObject({ refundedCents: 5000, refundNotes: 'Damaged box' });
    expect(d.order.paidCents).toBe(subtotal + 3954 - 5000);

    // Close: allowed; a closed order refuses new charges and visits.
    expect((await setOrderStatus(ctx, order.id, 'closed')).status).toBe('closed');
    await expect(addOrderLine(ctx, order.id, { productId: (await product('Misc. Fee')).id })).rejects.toThrow(/is closed/);
    await expect(visit(ctx, order.id, 'delivery', mayDay(20))).rejects.toThrow(/reopen it/);

    // The audit trail: order, visit, item and payment each have their history.
    const actions = async (type: string, id: string) => (await logFor(type, id)).map((row) => row.action);
    expect((await actions('brss.order', order.id)).length).toBeGreaterThanOrEqual(5);
    expect((await actions('brss.appointment', pickup.id)).length).toBeGreaterThanOrEqual(3);
    expect((await actions('brss.article', ids[0])).length).toBeGreaterThanOrEqual(2);
    expect((await actions('brss.payment', payment.id)).length).toBeGreaterThanOrEqual(2);
    expect((await actions('brss.order_item', d.lines[0].id)).length).toBeGreaterThanOrEqual(2);
    const orderLog = await logFor('brss.order', order.id);
    expect(orderLog.every((row) => row.actorUserId != null)).toBe(true);
  });

  it('a storage order needs its term; supplies are their own order; a type must be chosen', async () => {
    const ctx = await admin();
    await expect(createOrder(ctx, { ...person(), types: ['storage'] })).rejects.toThrow(/storage term in months/);
    await expect(createOrder(ctx, { ...person(), types: [] })).rejects.toThrow(/Choose what the order is for/);
    await expect(createOrder(ctx, { ...person(), types: ['storage', 'supplies'], storageTermMonths: '4' })).rejects.toThrow(/Supplies are their own order/);
    await expect(createOrder(ctx, { types: ['packing'] })).rejects.toThrow(/Choose a customer/);
    const packing = await createOrder(ctx, { ...person(), types: ['packing'] });
    expect(packing).toMatchObject({ types: ['packing'], storageTermMonths: null });
    const numbers = [(await storageOrder(ctx)).orderNumber, (await storageOrder(ctx)).orderNumber].map(Number);
    expect(numbers[1]).toBe(numbers[0] + 1);
  });

  it('blocked dates and the 2-day minimum notice are refused; a manager can book anyway', async () => {
    const ctx = await admin();
    const order = await storageOrder(ctx);
    const place = { type: 'pickup', timeWindow: W9, region: 'North Campus', building: 'Balch' };
    await expect(createAppointment(ctx, order.id, { ...place, day: today() })).rejects.toThrow(/Appointments need 2 days of notice.*Book anyway/);
    await expect(createAppointment(ctx, order.id, { ...place, day: addDays(today(), 1) })).rejects.toThrow(/2 days of notice/);
    // Seeded: the whole of today + 40 is blocked (crew training day).
    await expect(createAppointment(ctx, order.id, { ...place, day: addDays(today(), 40) })).rejects.toThrow(/is blocked \(Crew training day\)/);
    // A manager's own block: one window for one building.
    const day = farDay(3);
    await addBlockedDate(ctx, { startDate: day, windows: [W9], buildings: ['Balch'], reason: 'Elevator repair' });
    await expect(createAppointment(ctx, order.id, { ...place, day })).rejects.toThrow(/9 AM - 11 AM on .* is blocked \(Elevator repair\)/);
    const otherWindow = await createAppointment(ctx, order.id, { ...place, day, timeWindow: W1 });
    expect(otherWindow.timeWindow).toBe(W1);
    const anyway = await createAppointment(ctx, order.id, { ...place, day: addDays(today(), 40), override: true, bookedOnline: true, estimatedBoxes: '15', estimatedNonBoxed: '1' });
    expect(anyway.notes).toBe('Booked online: 15 boxes, 1 non-boxed item.');
    await expect(createAppointment(ctx, order.id, { ...place, day: farDay(4), timeWindow: '8 AM - 10 AM' })).rejects.toBeInstanceOf(ValidationError);
    await expect(createAppointment(ctx, order.id, { ...place, day: farDay(4), building: 'Hogwarts' })).rejects.toThrow(/Choose a building/);
    // Booking queues the email in Emails, to wait before it goes; nothing is sent here.
    const outbox = await withScope(ctx, P.ordersRead, (s) => s.db.select().from(brssOutbox).where(and(s.where(brssOutbox), eq(brssOutbox.appointmentId, anyway.id))));
    expect(outbox.length).toBeGreaterThanOrEqual(1);
    expect(outbox.every((m) => m.status === 'scheduled' && m.sendAt && m.sentAt === null)).toBe(true);
  });

  it('extra insurance: $100 steps up to $1,900, one line for the whole order', async () => {
    const ctx = await admin();
    await expect(storageOrder(ctx, { insuranceExtra: '150' })).rejects.toThrow(/sold in \$100 steps, up to \$1,900 above the included \$100/);
    await expect(storageOrder(ctx, { insuranceExtra: '2000' })).rejects.toThrow(/\$100 steps/);
    const order = await storageOrder(ctx, { insuranceExtra: '1900' });
    let d = await detail(order.id);
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0]).toMatchObject({ kind: 'insurance', totalCents: 19000, status: 'new' });
    expect(d.due.totalCents).toBe(20520); // $190 + 8%
    // Items do not add more insurance.
    const pickup = await visit(ctx, order.id, 'pickup', farDay(6));
    await addVisitItems(ctx, pickup.id, { type: 'standard_box', weight: '10', quantity: '3' });
    d = await detail(order.id);
    expect(d.lines.filter((l) => l.kind === 'insurance')).toHaveLength(1);
    expect(d.articles).toHaveLength(3);
    expect((await getVisit(ctx, pickup.id)).insuranceText).toBe('Every item is covered up to $2,000 (+$1,900 chosen at booking).');
    // Changing the cover re-prices the one line.
    await updateOrder(ctx, order.id, { types: ['storage'], storageTermMonths: '4', insuranceExtra: '200' });
    d = await detail(order.id);
    expect(d.lines.filter((l) => l.kind === 'insurance').map((l) => l.totalCents)).toEqual([2000]);
  });
});

// ================================================================ fees

describe('BRSS: late reschedule, late cancel and no-show fees', () => {
  it('a reschedule inside 48 hours adds the $25 fee; before that it is free; a manager can waive it', async () => {
    const ctx = await admin();
    const order = await storageOrder(ctx);
    const first = farDay(10);
    const pickup = await visit(ctx, order.id, 'pickup', first);
    await setAppointmentStatus(ctx, pickup.id, 'confirmed');
    const H = 3600000;
    const start = (day: string) => appointmentStart(day, W9)!.getTime();

    await expect(rescheduleAppointment(ctx, pickup.id, { day: first, timeWindow: W9 })).rejects.toThrow(/already has/);
    const free = await rescheduleAppointment(ctx, pickup.id, { day: farDay(11), timeWindow: W9 }, new Date(start(first) - 49 * H));
    expect(free).toMatchObject({ late: false, feeCents: 0 });
    expect(free.appointment).toMatchObject({ day: farDay(11), status: 'unconfirmed' });
    expect((await detail(order.id)).lines).toHaveLength(0);

    const late = await rescheduleAppointment(ctx, pickup.id, { day: farDay(12), timeWindow: W1 }, new Date(start(farDay(11)) - 48 * H));
    expect(late).toMatchObject({ late: true, feeCents: 2500 });
    let d = await detail(order.id);
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0]).toMatchObject({ kind: 'late_reschedule', totalCents: 2500, status: 'new', appointmentId: pickup.id });
    expect(d.due.totalCents).toBe(2700); // $25 + 8%

    const waived = await rescheduleAppointment(ctx, pickup.id, { day: farDay(13), timeWindow: W1, waiveFee: true }, new Date(appointmentStart(farDay(12), W1)!.getTime() - H));
    expect(waived).toMatchObject({ late: true, feeCents: 0 });
    d = await detail(order.id);
    expect(d.lines).toHaveLength(1);
    // The seeded blocked day still applies to a move (unless overridden).
    await expect(rescheduleAppointment(ctx, pickup.id, { day: addDays(today(), 40), timeWindow: W9 })).rejects.toThrow(/is blocked/);
  });

  it('a cancellation inside 48 hours adds the $65 fee and keeps the order open; an early one cancels the order', async () => {
    const ctx = await admin();
    const H = 3600000;
    const lateOrder = await storageOrder(ctx);
    const a = await visit(ctx, lateOrder.id, 'pickup', farDay(20));
    const late = await cancelAppointment(ctx, a.id, {}, new Date(appointmentStart(farDay(20), W9)!.getTime() - 47 * H));
    expect(late).toMatchObject({ late: true, feeCents: 6500, orderCancelled: false });
    expect(late.appointment.status).toBe('cancelled');
    let d = await detail(lateOrder.id);
    expect(d.order.status).toBe('open');
    expect(d.lines.map((l) => [l.kind, l.totalCents, l.status])).toEqual([['late_cancel', 6500, 'new']]);
    expect(d.due.totalCents).toBe(7020); // $65 + 8%
    await expect(cancelAppointment(ctx, a.id, {})).rejects.toThrow(/already cancelled/);
    await expect(rescheduleAppointment(ctx, a.id, { day: farDay(21), timeWindow: W9 })).rejects.toThrow(/closed/);

    const earlyOrder = await storageOrder(ctx);
    const b = await visit(ctx, earlyOrder.id, 'pickup', farDay(22));
    const early = await cancelAppointment(ctx, b.id, {}, new Date(appointmentStart(farDay(22), W9)!.getTime() - 49 * H));
    expect(early).toMatchObject({ late: false, feeCents: 0, orderCancelled: true });
    d = await detail(earlyOrder.id);
    expect(d.order.status).toBe('cancelled');
    expect(d.lines).toHaveLength(0);
  });

  it('a no-show closes the visit and puts the $65 fee on the order, unpaid; a manager can waive it', async () => {
    const ctx = await admin();
    const order = await storageOrder(ctx);
    const a = await visit(ctx, order.id, 'pickup', farDay(30));
    expect(await markNoShow(ctx, a.id, false)).toMatchObject({ feeCents: 6500, feeLineId: expect.any(String) });
    const d = await detail(order.id);
    expect(d.appointments[0]).toMatchObject({ status: 'no_show' });
    expect(d.appointments[0].lockedAt).not.toBeNull();
    expect(d.lines.map((l) => [l.kind, l.totalCents, l.status])).toEqual([['no_show', 6500, 'new']]);
    expect(d.order.unpaidItems).toBe(1);
    await expect(markNoShow(ctx, a.id, false)).rejects.toThrow(/This visit is closed \(no show\)/);

    const b = await visit(ctx, order.id, 'pickup', farDay(31));
    expect(await markNoShow(ctx, b.id, true)).toMatchObject({ feeCents: 0 });
    expect((await detail(order.id)).lines).toHaveLength(1);

    // The office records the fee as paid by check.
    const paid = await recordPayment(ctx, order.id, { method: 'check', reference: 'Check 1042', key: key() });
    expect(paid.payment.amountCents).toBe(7020);
    await expect(recordPayment(ctx, order.id, { method: 'check', key: key() })).rejects.toThrow('Nothing is due on this order.');
    await expect(recordPayment(ctx, order.id, { method: 'bitcoin', key: key() })).rejects.toBeInstanceOf(ValidationError);
  });
});

// ================================================================ shipping and supplies

describe('BRSS: shipping and supplies orders', () => {
  it('a ship-home order gets its zone from the zip and a price above zero for every box', async () => {
    const ctx = await admin();
    await expect(createOrder(ctx, { ...person(), types: ['ship_to_home'] })).rejects.toThrow(/needs the zip code it ships to/);
    await expect(createOrder(ctx, { ...person(), types: ['ship_to_home'], shipHomeZip: '9A110' })).rejects.toThrow(/5 digits/);
    const order = await createOrder(ctx, { ...person(), types: ['ship_to_home'], shipHomeZip: '94110-1234', shipHomeState: 'CA' });
    expect(order.shipHomeZone).toBe(8);
    expect((await createOrder(ctx, { ...person(), types: ['ship_to_home'], shipHomeZip: '10011' })).shipHomeZone).toBe(2);

    const pickup = await visit(ctx, order.id, 'pickup', farDay(40));
    await addVisitItems(ctx, pickup.id, { weight: '30', quantity: '2' });
    await addVisitItems(ctx, pickup.id, { weight: '56', length: '5', width: '5', height: '5' });
    const d = await detail(order.id);
    expect(d.articles.every((a) => a.article.type === 'standard_box')).toBe(true);
    // Demo rate table: zone 8 = $21.00 + $0.88 a pound.
    expect(d.lines.map((l) => [l.kind, l.totalCents]).sort()).toEqual([['ship_home', 4740], ['ship_home', 4740], ['ship_home', 7028]]);
    expect(d.lines.every((l) => l.totalCents > 0)).toBe(true);
    expect((await reviewCharges(ctx, pickup.id)).shippingError).toBeNull();

    // A zone typed by a manager stays until the zip changes.
    const base = { types: ['ship_to_home'], shipHomeZip: '94110-1234' };
    expect((await updateOrder(ctx, order.id, { ...base, shipHomeZone: '5' })).shipHomeZone).toBe(5);
    expect((await updateOrder(ctx, order.id, base)).shipHomeZone).toBe(5);
    expect((await updateOrder(ctx, order.id, { ...base, shipHomeZip: '10011' })).shipHomeZone).toBe(2);
  });

  it('a box is never shipped for $0: an unknown zip stops the crew before payment', async () => {
    const ctx = await admin();
    const order = await createOrder(ctx, { ...person(), types: ['ship_to_home'], shipHomeZip: '00501' });
    expect(order.shipHomeZone).toBeNull();
    const pickup = await visit(ctx, order.id, 'pickup', farDay(41));
    await addVisitItems(ctx, pickup.id, { weight: '30' });
    const review = await reviewCharges(ctx, pickup.id);
    expect(review.shippingError).toMatch(/^Shipping can't be priced: there is no shipping zone/);
    expect((await detail(order.id)).lines).toHaveLength(0);
    await answerPacking(ctx, pickup.id, { answer: 'no' });
    await expect(recordVisitPayment(ctx, pickup.id, { method: 'cash', key: key() })).rejects.toThrow(/Shipping can't be priced/);
    await expect(completeVisit(ctx, pickup.id)).rejects.toThrow(/Please call a manager before you charge/);
    // The manager fixes the zip; the box is priced and the visit can be completed.
    await updateOrder(ctx, order.id, { types: ['ship_to_home'], shipHomeZip: '10011' });
    expect((await reviewCharges(ctx, pickup.id)).shippingError).toBeNull();
    const d = await detail(order.id);
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0]).toMatchObject({ kind: 'ship_home', totalCents: 900 + 2 * 150 + 30 * 52 });
    await completeVisit(ctx, pickup.id);
    expect((await detail(order.id)).order.unpaidItems).toBe(1); // completed without payment: stays unpaid
  });

  it('ship to Cornell: a flat fee per box, plus zone × weight on the Cornell account', async () => {
    const ctx = await admin();
    const order = await createOrder(ctx, { ...person(), types: ['ship_to_cornell'] });
    const drop = await visit(ctx, order.id, 'delivery', farDay(42));
    await addVisitItems(ctx, drop.id, { weight: '30', cornellAccount: true, receivedFromZip: '91011' });
    await addVisitItems(ctx, drop.id, {});
    const d = await detail(order.id);
    expect(d.articles).toHaveLength(2);
    // Cornell account: $15 flat + zone 8 × 30 lb ($45.00); third party: $25 flat.
    expect(d.lines.map((l) => [l.kind, l.totalCents]).sort()).toEqual([['flat_rate_shipping', 1500], ['flat_rate_shipping', 2500], ['ship_cornell', 4500]]);
  });

  it('supplies: the $15 delivery fee once, and a $20 minimum before tax', async () => {
    const ctx = await admin();
    const tape = await product('Tape (Supplies)');
    const box = await product('Large Box (Supplies)');
    const wrap = await product('Bubble Wrap (Supplies)');
    expect(wrap.priceCents).toBe(769);
    await expect(createOrder(ctx, { ...person(), types: ['supplies'], supplies: [] })).rejects.toThrow('You must select at least 1 product.');
    await expect(createOrder(ctx, { ...person(), types: ['supplies'], supplies: [{ productId: tape.id, quantity: 1 }] })).rejects.toThrow('Supplies orders have a $20 minimum (before tax), including the $15 delivery fee. This order comes to $18.');
    const order = await createOrder(ctx, { ...person(), types: ['supplies'], supplies: [{ productId: box.id, quantity: 1 }] });
    expect(order).toMatchObject({ subtotalCents: 2000, taxCents: 160, totalCents: 2160, unpaidItems: 2 });
    const d = await detail(order.id);
    expect(lineKinds(d.lines)).toEqual(['supplies', 'supplies_delivery']);
    const bigger = await createOrder(ctx, { ...person(), types: ['supplies'], supplies: [{ productId: wrap.id, quantity: 2 }, { productId: tape.id, quantity: 1 }] });
    expect(bigger.subtotalCents).toBe(2 * 769 + 300 + 1500);
    expect(bigger.taxCents).toBe(267); // 8% of $33.38 = $2.6704
    // A supplies drop-off cannot be a no-show.
    const drop = await visit(ctx, order.id, 'supplies', farDay(43));
    await expect(markNoShow(ctx, drop.id, false)).rejects.toThrow(/cannot be a no-show/);
  });
});

// ================================================================ the crew's day

describe('BRSS Staff (crew): today only, and nothing a manager does', () => {
  it('processes today\'s pickup: items, packing question, discount cap, one payment, then locked', async () => {
    const manager = await admin();
    const crew = await staff();
    const order = await storageOrder(manager);
    const pickup = await crewVisit(manager, order.id, 'pickup', today(), W1);
    const tomorrow = await crewVisit(manager, (await storageOrder(manager)).id, 'pickup', addDays(today(), 1));

    // Today's list; another day's visit cannot be opened, whatever day is asked for.
    const list = await visitsOn(crew, addDays(today(), 1));
    expect(list.day).toBe(today());
    expect(list.rows.some((r) => r.appointment.id === pickup.id)).toBe(true);
    expect(list.rows.some((r) => r.appointment.id === tomorrow.id)).toBe(false);
    await expect(getVisit(crew, tomorrow.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(addVisitItems(crew, tomorrow.id, { type: 'standard_box', weight: '20' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(recordVisitPayment(crew, tomorrow.id, { method: 'cash', key: key() })).rejects.toBeInstanceOf(NotFoundError);
    await expect(crewNoShow(crew, tomorrow.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await visitsOn(manager, addDays(today(), 1))).rows.some((r) => r.appointment.id === tomorrow.id)).toBe(true);

    await crewEnRoute(crew, pickup.id);
    expect((await getVisit(crew, pickup.id)).appointment.status).toBe('truck_en_route');

    // Make today a peak day, to see that only a manager can remove the peak fee.
    const before = await getSettings(manager);
    const mmdd = today().slice(5);
    await saveSettings(manager, { peakFeeStart: mmdd, peakFeeEnd: mmdd, packingPeakMonths: [] });
    try {
      expect(await addVisitItems(crew, pickup.id, { type: 'standard_box', weight: '30', quantity: '2' })).toBe(2);
      const fridge = (await getVisit(crew, pickup.id)).nonBoxedProducts.find((p) => p.name === 'Mini Fridge')!;
      await addVisitItems(crew, pickup.id, { type: 'non_boxed', productId: fridge.id });
      let v = await getVisit(crew, pickup.id);
      expect(v.items).toHaveLength(3);
      // 2 × $39 + Mini Fridge $18.75 × 4 + peak fee $25 = $178.
      expect(v.due).toMatchObject({ subtotalCents: 17800, taxCents: 1424, totalCents: 19224 });
      expect(v.suggestedTipCents).toBe(2136); // 12% of the subtotal
      expect(v.settings.maxDiscountPercent).toBe(40);
      expect(v.locked).toBe(false);
      const peak = v.unpaid.find((l) => l.kind === 'peak_fee')!;
      await expect(removeVisitLine(crew, pickup.id, peak.id)).rejects.toThrow('Only a manager can remove this fee.');

      // An item added by mistake comes off, and its charge with it.
      await removeVisitItem(crew, pickup.id, v.items[1].article.id);
      v = await getVisit(crew, pickup.id);
      expect(v.items).toHaveLength(2);
      expect(v.due.subtotalCents).toBe(13900);

      // A fee by hand, then off again.
      const wrap = v.manualProducts.find((p) => p.name === 'Shrink-wrap')!;
      const manual = await addVisitLine(crew, pickup.id, { productId: wrap.id, quantity: '2' });
      expect(manual).toMatchObject({ kind: 'manual', totalCents: 2000 });
      await removeVisitLine(crew, pickup.id, manual.id);

      // Packing: the question, then yes 0.4 h = one hour at $125.
      await expect(recordVisitPayment(crew, pickup.id, { method: 'cash', key: key() })).rejects.toThrow(/packing question/);
      await answerPacking(crew, pickup.id, { answer: 'yes', hours: '0.4' });
      v = await getVisit(crew, pickup.id);
      expect(v.unpaid.find((l) => l.kind === 'packing')).toMatchObject({ quantityHundredths: 100, totalCents: 12500 });
      await expect(removeVisitLine(crew, pickup.id, v.unpaid.find((l) => l.kind === 'packing')!.id)).rejects.toThrow(/answer "No"/);
      await answerPacking(crew, pickup.id, { answer: 'no' });

      // Crew discounts stop at 40%.
      await expect(recordVisitPayment(crew, pickup.id, { method: 'cash', discount: '60', key: key() })).rejects.toThrow(/largest discount you can give is 40% \(\$55\.60 on this visit\)/);
      const k = key();
      const paid = await recordVisitPayment(crew, pickup.id, { method: 'cash', discount: '13.90', tip: '5', key: k });
      // $139.00 − $13.90 = $125.10; tax 8% = $10.01; tip $5 → $140.11.
      expect(paid).toEqual({ repeated: false, totalCents: 13900 - 1390 + 1001 + 500 });
      // A double tap or a retry on a weak connection records nothing new, even after the lock.
      expect(await recordVisitPayment(crew, pickup.id, { method: 'cash', discount: '13.90', tip: '5', key: k })).toEqual({ repeated: true, totalCents: 14011 });
      const payments = await withScope(manager, P.paymentsRead, (s) => s.db.select().from(brssPayments).where(and(s.where(brssPayments), eq(brssPayments.orderId, order.id))));
      expect(payments).toHaveLength(1);
      expect(payments[0]).toMatchObject({ method: 'cash', amountCents: 14011, discountCents: 1390, taxCents: 1001, tipCents: 500, stripeChargeRef: null });
    } finally {
      await saveSettings(manager, { peakFeeStart: before.peakFeeStart, peakFeeEnd: before.peakFeeEnd, packingPeakMonths: before.packingPeakMonths });
    }

    // After payment the visit is completed and locked for the crew.
    const v = await getVisit(crew, pickup.id);
    expect(v.locked).toBe(true);
    expect(v.appointment.status).toBe('completed');
    expect(v.due.totalCents).toBe(0);
    const closed = 'This visit is closed (completed). To change anything on it, contact a manager.';
    await expect(addVisitItems(crew, pickup.id, { type: 'standard_box', weight: '20' })).rejects.toThrow(closed);
    await expect(removeVisitItem(crew, pickup.id, v.items[0].article.id)).rejects.toThrow(closed);
    await expect(answerPacking(crew, pickup.id, { answer: 'yes', hours: '2' })).rejects.toThrow(closed);
    await expect(addVisitLine(crew, pickup.id, { productId: v.manualProducts[0].id })).rejects.toThrow(closed);
    await expect(recordVisitPayment(crew, pickup.id, { method: 'cash', key: key() })).rejects.toThrow(closed);
    await expect(crewNoShow(crew, pickup.id)).rejects.toThrow(/This visit is closed/);
    await completeVisit(crew, pickup.id); // a repeat tap on Complete changes nothing
    // A manager can still correct a locked visit.
    await addVisitItems(manager, pickup.id, { type: 'standard_box', weight: '12' });

    // Storage started today; locations can still be set back at the warehouse.
    const d = await detail(order.id);
    expect(d.order.storageEffectiveDate).toBe(today());
    expect(d.order.storageExpirationDate).toBe(addMonths(today(), 4));
    const ids = v.items.map((i) => i.article.id);
    expect(await setVisitLocations(crew, pickup.id, { articleIds: ids, warehouse: 'Mecklenburg', section: 'Boxes', row: 'A', pallet: '7', setOrder: true, warehouseNotes: 'Mecklenburg', orderLocation: 'M-A-7' })).toBe(2);
    const after = await getVisit(crew, pickup.id);
    expect(after.items.filter((i) => ids.includes(i.article.id)).every((i) => i.article.status === 'stored')).toBe(true);
    expect(after.order).toMatchObject({ orderLocation: 'M-A-7', warehouseNotes: 'Mecklenburg' });
    expect(after.missingLocations).toBe(1); // the box the manager added

    // The crew can write down a problem for the managers.
    const issue = await reportIssue(crew, { message: 'Elevator out of service at Risley', recordRef: order.orderNumber });
    expect(issue).toMatchObject({ area: 'Crew visit', resolved: false });
    await expect(reportIssue(crew, { message: ' ' })).rejects.toThrow('Say what happened.');
  });

  it('delivers today\'s delivery and marks a no-show', async () => {
    const manager = await admin();
    const crew = await staff();
    const order = await storageOrder(manager);
    const pickup = await visit(manager, order.id, 'pickup', addDays(today(), -1));
    await addVisitItems(manager, pickup.id, { type: 'standard_box', weight: '25', quantity: '2' });
    await answerPacking(manager, pickup.id, { answer: 'no' });
    await recordVisitPayment(manager, pickup.id, { method: 'card', cardLast4: '1111', key: key() });
    const delivery = await crewVisit(manager, order.id, 'delivery', today(), W1);

    const v = await getVisit(crew, delivery.id);
    expect(v.missingLocations).toBe(2);
    expect(v.missingLocationWarning).toBe('Warning: 2 item(s) have no warehouse location recorded. Call a manager before you search.');
    expect(v.due.totalCents).toBe(0);
    // Yesterday's pickup is not theirs to open.
    await expect(getVisit(crew, pickup.id)).rejects.toBeInstanceOf(NotFoundError);
    await markDelivered(crew, delivery.id);
    await markDelivered(crew, delivery.id);
    const d = await detail(order.id);
    expect(d.order.deliveredOn).toBe(today());
    expect(d.articles.every((a) => a.article.status === 'delivered')).toBe(true);
    expect(d.appointments.find((a) => a.id === delivery.id)).toMatchObject({ status: 'completed' });

    // No-show on another order: the $65 fee, once, unpaid.
    const other = await storageOrder(manager);
    const missed = await crewVisit(manager, other.id, 'pickup', today());
    expect(await crewNoShow(crew, missed.id)).toMatchObject({ feeCents: 6500, feeLineId: expect.any(String) });
    expect(await crewNoShow(crew, missed.id)).toMatchObject({ feeCents: 0, feeLineId: null }); // a repeat tap
    const o = await detail(other.id);
    expect(o.lines.map((l) => [l.kind, l.totalCents, l.status])).toEqual([['no_show', 6500, 'new']]);
    expect(o.appointments[0].status).toBe('no_show');
    await expect(crewEnRoute(crew, missed.id)).rejects.toThrow(/already finished/);
  });

  it('is refused by every manager service', async () => {
    const manager = await admin();
    const crew = await staff();
    const order = await storageOrder(manager);
    const appointment = await visit(manager, order.id, 'pickup', farDay(50));
    const payment = (await recordPayment(manager, (await createOrder(manager, { ...person(), types: ['supplies'], supplies: [{ productId: (await product('Large Box (Supplies)')).id, quantity: 4 }] })).id, { method: 'cash', key: key() })).payment;
    const customer = await createCustomer(manager, { firstName: 'Refused', lastName: `Test${tag()}`, email: `refused.${tag()}@example.com` });
    const move = await createMoveRequest(manager, { contactName: 'Test Mover' });
    const misc = await product('Misc. Fee');

    const refused: [string, () => Promise<unknown>][] = [
      ['list orders', () => listOrders(crew, {})],
      ['put people on a visit', () => setAppointmentCrew(crew, appointment.id, [crew.actor.id!])],
      ['open an order', () => getOrderDetail(crew, order.id)],
      ['create an order', () => createOrder(crew, { ...person(), types: ['storage'], storageTermMonths: '4' })],
      ['edit an order', () => updateOrder(crew, order.id, { types: ['storage'], storageTermMonths: '8' })],
      ['close an order', () => setOrderStatus(crew, order.id, 'closed')],
      ['add a charge to an order', () => addOrderLine(crew, order.id, { productId: misc.id })],
      ['remove a charge from an order', () => removeOrderLine(crew, order.id, misc.id)],
      ['set every item status', () => setOrderItemsStatus(crew, order.id, 'delivered')],
      ['record an office payment', () => recordPayment(crew, order.id, { method: 'cash', key: key() })],
      ['record a refund', () => recordRefund(crew, payment.orderId as string, payment.id, { amount: '1' })],
      ['list appointments', () => listAppointments(crew, {})],
      ['open an appointment', () => getAppointmentDetail(crew, appointment.id)],
      ['book an appointment', () => createAppointment(crew, order.id, { type: 'pickup', day: farDay(51), timeWindow: W9 })],
      ['confirm an appointment', () => setAppointmentStatus(crew, appointment.id, 'confirmed')],
      ['move an appointment', () => rescheduleAppointment(crew, appointment.id, { day: farDay(52), timeWindow: W9 })],
      ['cancel an appointment', () => cancelAppointment(crew, appointment.id, {})],
      ['no-show from the office', () => markNoShow(crew, appointment.id, true)],
      ['block a date', () => addBlockedDate(crew, { startDate: farDay(53) })],
      ['list customers', () => listCustomers(crew, {})],
      ['open a customer', () => getCustomer(crew, customer.id)],
      ['add a customer', () => createCustomer(crew, { firstName: 'No', lastName: 'Way' })],
      ['edit a customer', () => updateCustomer(crew, customer.id, { firstName: 'No', lastName: 'Way' })],
      ['list every item', () => listItems(crew, {})],
      ['open an item page', () => getItem(crew, order.id)],
      ['settings', () => saveSettings(crew, { taxPercent: 0 })],
      ['add a product', () => createProduct(crew, { name: 'Free', family: 'Misc', price: '0' })],
      ['change a price', () => setProductPrice(crew, misc.id, '0.01')],
      ['change a zip zone', () => saveZipZone(crew, null, { zipLow: '100', zipHigh: '149', zone: '1' })],
      ['change a shipping rate', () => saveZoneRate(crew, { zone: '8', weightLbs: '30', shipHome: '1' })],
      ['reports', () => runReport(crew, unpaidOrders)],
      ['paid totals', () => runReport(crew, paidByYear)],
      ['export orders', () => staffExports(crew, 'orders', {})],
      ['export customers', () => staffExports(crew, 'customers', {})],
      ['export paid totals', () => staffExports(crew, 'paid', {})],
      ['dashboard', () => dashboard(crew)],
      ['move requests', () => listMoveRequests(crew, { page: 1 })],
      ['add a move request', () => createMoveRequest(crew, { contactName: 'Nope' })],
      ['edit a move request', () => updateMoveRequest(crew, move.id, { contactName: 'Nope' })],
      ['issue log', () => listIssues(crew, { page: 1 })],
      ['outbox', () => listOutbox(crew, { page: 1 })],
      ['housing import preview', () => previewHousing(crew, 'NetID,Building\nab1,Risley')],
      ['housing import', () => applyHousing(crew, 'NetID,Building\nab1,Risley')],
    ];
    for (const [name, call] of refused) await expect(call(), name).rejects.toBeInstanceOf(ForbiddenError);
    // No search results for crew, whatever they type.
    expect(await searchBrss(crew, order.orderNumber, '/x')).toEqual([]);
    // Nothing changed.
    expect((await detail(order.id)).order).toMatchObject({ status: 'open', storageTermMonths: 4 });
    expect((await getSettings(manager)).taxPercent).toBe(8);
    expect((await product('Misc. Fee')).priceCents).toBe(misc.priceCents);
  });
});

// ================================================================ manager tools

describe('BRSS: manager tools', () => {
  it('finds orders by number, name, email, phone and dorm; test orders stay out of lists and reports', async () => {
    const ctx = await admin();
    const who = person();
    const order = await storageOrder(ctx, who);
    await visit(ctx, order.id, 'pickup', farDay(60));
    const found = async (q: string) => (await listOrders(ctx, { q })).rows.some((r) => r.order.id === order.id);
    expect(await found(order.orderNumber)).toBe(true);
    expect(await found(who.lastName!)).toBe(true);
    expect(await found(who.email!.toUpperCase())).toBe(true);
    expect(await found('Risley')).toBe(true);
    expect(await found(`nobody-${tag()}`)).toBe(false);
    const hits = await searchBrss(ctx, order.orderNumber, '/base');
    expect(hits.find((h) => h.group === 'Orders')).toMatchObject({ label: `Order ${order.orderNumber}`, href: `/base/orders/${order.id}` });
    expect((await searchBrss(ctx, who.lastName!, '/base')).some((h) => h.group === 'Customers')).toBe(true);

    const test = await storageOrder(ctx, { isTest: true });
    await addOrderLine(ctx, test.id, { productId: (await product('Misc. Fee')).id });
    await addOrderLine(ctx, order.id, { productId: (await product('Misc. Fee')).id, price: '12.50', quantity: '2' });
    expect((await listOrders(ctx, { q: test.orderNumber })).total).toBe(0);
    expect((await listOrders(ctx, { q: test.orderNumber, tests: true })).total).toBe(1);
    const unpaid = await runReport(ctx, unpaidOrders);
    expect(unpaid.some((r) => r.id === order.id)).toBe(true);
    expect(unpaid.some((r) => r.id === test.id)).toBe(false);
    expect((await listOrders(ctx, { unpaid: true, q: order.orderNumber })).total).toBe(1);

    const csv = await staffExports(ctx, 'unpaid', {});
    expect(csv?.filename).toMatch(/^brss-unpaid-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(csv?.csv).toContain(order.orderNumber);
    expect(csv?.csv).not.toContain(test.orderNumber);
    expect(await staffExports(ctx, 'everything', {})).toBeNull();
    for (const list of ['orders', 'appointments', 'customers', 'items', 'deliveries', 'referrers', 'reminders', 'storage', 'paid']) expect((await staffExports(ctx, list, {}))?.csv.length, list).toBeGreaterThan(10);
    const board = await dashboard(ctx);
    expect(board).toBeTruthy();
  });

  it('settings are checked and saved; a changed tax rate changes the next total', async () => {
    const ctx = await admin();
    await expect(saveSettings(ctx, { taxPercent: -1 })).rejects.toBeInstanceOf(ValidationError);
    await expect(saveSettings(ctx, { insuranceMaxCoverCents: 5000 })).rejects.toThrow(/cannot be below the included cover/);
    const before = await getSettings(ctx);
    expect(before).toMatchObject({ taxPercent: 8, minNoticeDays: 2, lateChangeHours: 48, minTipPercent: 12, chargeOverdueStorage: false, sendTextReminders: false });
    await saveSettings(ctx, { taxPercent: 10 });
    try {
      const order = await createOrder(ctx, { ...person(), types: ['supplies'], supplies: [{ productId: (await product('Large Box (Supplies)')).id, quantity: 1 }] });
      expect(order).toMatchObject({ subtotalCents: 2000, taxCents: 200, totalCents: 2200 });
    } finally {
      await saveSettings(ctx, { taxPercent: before.taxPercent });
    }
    expect((await getSettings(ctx)).taxPercent).toBe(8);
  });

  it('the price list and shipping tables can be changed, never to a $0 shipping rate', async () => {
    const ctx = await admin();
    const t = tag();
    const created = await createProduct(ctx, { name: `Test fee ${t}`, family: 'Misc', price: '4.50' });
    expect(created).toMatchObject({ priceCents: 450, isActive: true });
    expect((await setProductPrice(ctx, created.id, '5')).priceCents).toBe(500);
    await expect(setProductPrice(ctx, created.id, 'five')).rejects.toBeInstanceOf(ValidationError);
    await expect(saveZoneRate(ctx, { zone: '8', weightLbs: '30', shipHome: '0' })).rejects.toThrow(/never shipped for \$0/);
    await expect(saveZipZone(ctx, null, { zipLow: '14', zone: '2' })).rejects.toThrow(/3-digit prefixes/);
    // An exact 5-digit zip row wins over its prefix.
    await saveZipZone(ctx, null, { zipLow: '91011', zipHigh: '91011', zone: '7' });
    expect((await createOrder(ctx, { ...person(), types: ['ship_to_home'], shipHomeZip: '91011' })).shipHomeZone).toBe(7);
    expect((await createOrder(ctx, { ...person(), types: ['ship_to_home'], shipHomeZip: '91012' })).shipHomeZone).toBe(8);
  });

  it('customers: class year, how they found us, and SMS marketing only by opt-in', async () => {
    const ctx = await admin();
    const t = tag();
    const customer = await createCustomer(ctx, { firstName: 'Opt', lastName: `In${t}`, email: `opt.${t}@example.com`, phone: '607-555-0199', netId: `OI${t}`, classYear: '2028', major: 'Biology', referrer: 'Google' });
    let c = await getCustomer(ctx, customer.id);
    expect(c.profile).toMatchObject({ classYear: '2028', major: 'Biology', referrer: 'Google', smsMarketingOptIn: false, netId: `oi${t}` });
    await expect(createCustomer(ctx, { firstName: 'Opt', lastName: 'Again', email: `OPT.${t}@example.com` })).rejects.toThrow(/already exists/);
    await expect(createCustomer(ctx, { firstName: 'Bad', lastName: 'Year', classYear: '28' })).rejects.toThrow(/Class year/);
    await updateCustomer(ctx, customer.id, { firstName: 'Opt', lastName: `In${t}`, email: `opt.${t}@example.com`, phone: '607-555-0199', netId: `oi${t}`, classYear: '2028', smsMarketingOptIn: true });
    c = await getCustomer(ctx, customer.id);
    expect(c.profile).toMatchObject({ smsMarketingOptIn: true, smsConsentPhone: '607-555-0199' });
    expect(c.profile?.smsConsentAt).toBeInstanceOf(Date);
    expect(c.profile?.smsConsentSource).toMatch(/opted in/);
    expect((await listCustomers(ctx, { q: `opt.${t}` })).total).toBe(1);
    // An order for an existing email reuses the customer.
    const order = await storageOrder(ctx, { firstName: 'Opt', lastName: 'Dup', email: `opt.${t}@example.com` });
    expect(order.customerId).toBe(customer.id);
    expect(order.netId).toBe(`oi${t}`);
  });

  it('campus move requests and the housing import', async () => {
    const ctx = await admin();
    const move = await createMoveRequest(ctx, { contactName: 'Test Mover', fromBuilding: 'Risley', toBuilding: 'Balch', moveDate: farDay(70), quote: '120' });
    expect(move).toMatchObject({ status: 'new', quoteCents: 12000 });
    expect(move.requestNumber).toMatch(/^MR-/);
    expect((await updateMoveRequest(ctx, move.id, { contactName: 'Test Mover', status: 'quoted' })).status).toBe('quoted');
    await expect(createMoveRequest(ctx, {})).rejects.toThrow('Enter who is asking.');
    expect((await listMoveRequests(ctx, { status: 'quoted', page: 1 })).rows.some((r) => r.id === move.id)).toBe(true);

    // Housing: one stored customer, one unknown NetID, one bad building.
    const t = tag();
    const netId = `hs${t}`;
    const bad = `hb${t}`;
    for (const id of [netId, bad]) {
      const order = await storageOrder(ctx, { netId: id });
      const pickup = await visit(ctx, order.id, 'pickup', addDays(today(), -3));
      await setAppointmentStatus(ctx, pickup.id, 'completed');
      if (id === netId) await visit(ctx, order.id, 'delivery', farDay(71));
    }
    const text = `NetID,Building,Room\n${netId}@cornell.edu,Balch,214\nzz${t},Risley,1\n${bad},Hogwarts,3`;
    const preview = await previewHousing(ctx, text);
    expect(preview.map((r) => r.status)).toEqual(['Ready', 'Not a customer', 'Problem']);
    const applied = await applyHousing(ctx, text);
    expect(applied.updated).toBe(1);
    expect(applied.results[0].status).toBe('Updated');
    const [row] = (await listOrders(ctx, { q: netId })).rows;
    expect(row.order).toMatchObject({ currentBuilding: 'Balch', currentRoom: '214' });
    const d = await detail(row.order.id);
    expect(d.appointments.find((a) => a.type === 'delivery')).toMatchObject({ building: 'Balch', room: '214' });
    expect((await previewHousing(ctx, text))[0].status).toBe('No change');
    await expect(previewHousing(ctx, 'just one line')).rejects.toThrow(/header row/);
  });
});
