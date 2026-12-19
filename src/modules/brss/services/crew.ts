/**
 * The crew flow (BRSS Staff): today's visits and processing one pickup or delivery.
 *
 * What a crew member may do is decided HERE, on the server:
 *  - they see and work on the visits they are ON (a manager put them on its crew), on the
 *    visit's day only (New York date); managers can open any visit;
 *  - a visit that is Completed, No Show or Cancelled is locked for them;
 *  - they see what is due on the visit in front of them, never an order's payment history.
 * Every write is safe to repeat: saving the same step twice changes nothing the second time,
 * and "Record payment" carries a one-time key so a retry on a weak connection records once.
 */
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import { NotFoundError, ValidationError } from '@/core/errors';
import { nextRecordNumber } from '@/core/records/numbering';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { ARTICLE_TYPES, ROWS, SECTIONS, WAREHOUSES } from '../constants';
import { appointmentEntity, articleEntity, issueEntity, orderArticleEntity, orderEntity } from '../entities';
import { P } from '../permissions';
import {
  BILLABLE_WEIGHT_ERROR,
  QUANTITY_ERROR,
  billableWeight,
  computeAmounts,
  hasLocation,
  insuranceCoverText,
  isClosedStatus,
  missingLocationWarning,
  parseItemQuantity,
  statusFromLocation,
  suggestedTipCents,
} from '../rules';
import { brssAppointments, brssArticles, brssIssues, brssOrderArticles, brssOrders, type ArticleType } from '../schema';
import { afterCompleted, findAppointment, markNoShowInScope, type Appointment } from './appointments';
import { comingVisitsFor, crewChoices, crewIncludes, crewNames, isOnCrew, namesOf } from './crew-assignments';
import { loadCatalog } from './catalog';
import { blankToNull, dollarsToCents, isManager, isUuid, oneOf, optionalNumber, optionalOneOf, today } from './common';
import { activeLines, addManualLine, findOrder, findPaymentByKey, manualProducts, recordPaymentInScope, removeLine, setOrderLocation, type Order, type PaymentInput } from './orders';
import { cardOptionsInScope, payByCard, type CardOptions, type CardPayInput, type PayAccess } from './payments';
import { syncAutomaticLines } from './pricing';
import { loadSettings } from './settings';

export type Article = typeof brssArticles.$inferSelect;

/** The day's visits, in window order, with what the crew needs at the door; `onlyFor`: only the ones that person is on. */
async function visitRows(s: Scope, day: string, onlyFor: string | null | undefined) {
  const rows = await s.db
    .select({ appointment: brssAppointments, orderNumber: brssOrders.orderNumber, orderTypes: brssOrders.types, warehouseNotes: brssOrders.warehouseNotes, orderLocation: brssOrders.orderLocation, isTest: brssOrders.isTest })
    .from(brssAppointments)
    .leftJoin(brssOrders, eq(brssOrders.id, brssAppointments.orderId))
    .where(and(s.where(brssAppointments), eq(brssAppointments.day, day), ne(brssAppointments.status, 'cancelled'), sql`${brssOrders.awaitingPayment} is not true`, onlyFor === undefined ? undefined : crewIncludes(onlyFor)))
    .orderBy(asc(brssAppointments.appointmentNumber));
  const names = await crewNames(s.ctx);
  return rows.map((row) => ({ ...row, crew: namesOf(row.appointment.crewUserIds, names) }));
}

export type VisitRow = Awaited<ReturnType<typeof visitRows>>[number];

/** The day's visits. Crew: only the ones they are on, today. A manager sees every visit, any day. */
export function visitsOn(ctx: BusinessContext, rawDay?: string) {
  return withScope(ctx, P.crewUse, async (s) => {
    const manager = isManager(ctx);
    // Crew always get today; a manager may look at another day.
    const day = manager && rawDay && /^\d{4}-\d{2}-\d{2}$/.test(rawDay) ? rawDay : today();
    return { day, rows: await visitRows(s, day, manager ? undefined : ctx.actor.id) };
  });
}

/**
 * Managers: the crew app as one crew member sees it, to check what they see (read-only): today's
 * visits they are on and the next two weeks'. Only a current member who can use the crew app; anyone
 * else is "not found". Nothing is done as them: a visit opened from here opens as the manager.
 */
export function crewPreview(ctx: BusinessContext, userId: string) {
  return withScope(ctx, P.appointmentsManage, async (s) => {
    if (!isUuid(userId)) throw new NotFoundError();
    const member = (await crewChoices(ctx)).find((m) => m.userId === userId);
    if (!member) throw new NotFoundError();
    const day = today();
    return { member, day, rows: await visitRows(s, day, member.userId), coming: await comingVisitsFor(s, member.userId) };
  });
}

/**
 * The visit a crew member is about to work on. Crew: only one they are on, on its day; any
 * other visit is "not found" to them, so they cannot tell it exists.
 */
async function openVisit(s: Scope, id: string): Promise<{ appointment: Appointment; order: Order }> {
  const appointment = await findAppointment(s, id);
  if (!isManager(s.ctx) && (appointment.day !== today() || !isOnCrew(appointment, s.ctx.actor.id))) throw new NotFoundError();
  if (!appointment.orderId) throw new ValidationError('This visit has no order. Ask a manager.');
  const order = await findOrder(s, appointment.orderId);
  // A website order that is not paid yet is shown to nobody on the crew (orders.ts › awaitingPayment).
  if (order.awaitingPayment && !isManager(s.ctx)) throw new NotFoundError();
  return { appointment, order };
}

/** Refuses a change to a finished visit (crew). Managers can still correct it. */
function assertUnlocked(s: Scope, appointment: Appointment): void {
  if ((appointment.lockedAt || isClosedStatus(appointment.status)) && !isManager(s.ctx))
    throw new ValidationError(`This visit is closed (${appointment.status.replace(/_/g, ' ')}). To change anything on it, contact a manager.`);
}

async function orderItems(s: Scope, orderId: string) {
  return s.db
    .select({ article: brssArticles, link: brssOrderArticles })
    .from(brssOrderArticles)
    .innerJoin(brssArticles, eq(brssArticles.id, brssOrderArticles.articleId))
    .where(and(s.where(brssOrderArticles), eq(brssOrderArticles.orderId, orderId), isNull(brssArticles.archivedAt)))
    .orderBy(asc(brssArticles.articleNumber));
}

/** Everything the visit screen shows. Money: only what is due on this visit. */
export function getVisit(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.crewUse, async (s) => {
    const { appointment, order } = await openVisit(s, id);
    const settings = await loadSettings(s);
    const catalog = await loadCatalog(s);
    const items = await orderItems(s, order.id);
    const lines = await activeLines(s, order.id);
    const unpaid = lines.filter((line) => line.status !== 'paid');
    const subtotalCents = unpaid.reduce((sum, line) => sum + line.totalCents, 0);
    const [customer] = order.customerId ? await s.db.select({ firstName: customers.firstName, lastName: customers.lastName, phone: customers.phone, email: customers.email }).from(customers).where(and(s.where(customers, 'include'), eq(customers.id, order.customerId))).limit(1) : [];
    const stillHere = items.filter(({ article }) => article.status !== 'delivered' && article.status !== 'shipped');
    const names = await crewNames(ctx);
    return {
      appointment,
      crew: namesOf(appointment.crewUserIds, names),
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        types: order.types,
        status: order.status,
        storageTermMonths: order.storageTermMonths,
        shipHomeZip: order.shipHomeZip,
        shipHomeZone: order.shipHomeZone,
        warehouseNotes: order.warehouseNotes,
        orderLocation: order.orderLocation,
        deliveredOn: order.deliveredOn,
        isTest: order.isTest,
      },
      customer: customer ?? null,
      items,
      unpaid,
      due: computeAmounts({ subtotalCents, taxPercent: settings.taxPercent }),
      suggestedTipCents: suggestedTipCents(subtotalCents, settings.minTipPercent),
      settings: { taxPercent: settings.taxPercent, minTipPercent: settings.minTipPercent, maxDiscountPercent: isManager(ctx) ? 100 : settings.maxDiscountPercentStaff, maxBoxWeightLbs: settings.maxBoxWeightLbs },
      insuranceText: insuranceCoverText(order.insuranceExtraCoverCents, settings),
      missingLocations: stillHere.filter(({ article }) => !hasLocation(article)).length,
      missingLocationWarning: appointment.type === 'delivery' ? missingLocationWarning(stillHere.filter(({ article }) => !hasLocation(article) && !order.orderLocation).length) : null,
      nonBoxedProducts: catalog.products.filter((p) => p.isActive && p.nonBoxed && p.family === 'Storage'),
      flatRateProducts: catalog.products.filter((p) => p.isActive && p.family === 'Flat Rate Box'),
      manualProducts: manualProducts(catalog),
      locked: !!appointment.lockedAt || isClosedStatus(appointment.status),
      isManager: isManager(ctx),
      earlierItems: appointment.type === 'pickup' && order.customerId ? await earlierItems(s, order.customerId, items.map(({ article }) => article.id)) : [],
    };
  });
}

// ---- items -----------------------------------------------------------------------------------

export type ItemInput = { type?: string; productId?: string; description?: string; weight?: string; length?: string; width?: string; height?: string; otherPrice?: string; quantity?: string; cornellAccount?: boolean; receivedFromZip?: string };

async function itemValues(s: Scope, order: Order, raw: ItemInput) {
  const settings = await loadSettings(s);
  const catalog = await loadCatalog(s);
  // Only storage orders choose a type; shipping orders are always standard boxes.
  const type: ArticleType = order.types.includes('storage') && !order.types.includes('ship_to_cornell') ? oneOf(raw.type, ARTICLE_TYPES, 'the kind of item') : 'standard_box';
  const description = blankToNull(raw.description, 200);
  if (type === 'standard_box') {
    const thirdParty = order.types.includes('ship_to_cornell') && !raw.cornellAccount;
    const dims = { weightLbs: optionalNumber(raw.weight, 'Weight'), lengthIn: optionalNumber(raw.length, 'Length'), widthIn: optionalNumber(raw.width, 'Width'), heightIn: optionalNumber(raw.height, 'Height') };
    if (thirdParty) return { type, productId: null, description, weightLbs: 0, lengthIn: 0, widthIn: 0, heightIn: 0, billableWeight: 0, otherStoragePriceCents: null };
    const billable = billableWeight(dims, settings.dimensionalDivisor);
    if (billable < 1 || billable > settings.maxBoxWeightLbs) throw new ValidationError(BILLABLE_WEIGHT_ERROR.replace('150', String(settings.maxBoxWeightLbs)));
    return { type, productId: null, description, ...dims, billableWeight: billable, otherStoragePriceCents: null };
  }
  const product = catalog.products.find((p) => p.id === raw.productId && p.isActive && (type === 'non_boxed' ? p.nonBoxed && p.family === 'Storage' : p.family === 'Flat Rate Box'));
  if (!product) throw new ValidationError(type === 'non_boxed' ? 'Choose what the item is (couch, mini fridge, other…).' : 'Choose which flat-rate box it is.');
  let otherStoragePriceCents: number | null = null;
  if (product.role === 'other_non_boxed') {
    otherStoragePriceCents = dollarsToCents(raw.otherPrice, 'The storage price');
    if (!otherStoragePriceCents || otherStoragePriceCents <= 0) throw new ValidationError('An "Other" item needs its storage price for the whole term.');
    if (!description) throw new ValidationError('Describe the "Other" item.');
  }
  return { type, productId: product.id, description: description ?? product.name, weightLbs: 0, lengthIn: 0, widthIn: 0, heightIn: 0, billableWeight: 0, otherStoragePriceCents };
}

/** Adds 1 to 50 identical items to the order on this visit. */
export function addVisitItems(ctx: BusinessContext, appointmentId: string, raw: ItemInput) {
  return withScope(ctx, P.itemsWrite, async (s) => {
    const { appointment, order } = await openVisit(s, appointmentId);
    assertUnlocked(s, appointment);
    let quantity: number;
    try {
      quantity = order.types.includes('ship_to_cornell') ? 1 : parseItemQuantity(raw.quantity);
    } catch {
      throw new ValidationError(QUANTITY_ERROR);
    }
    const values = await itemValues(s, order, raw);
    const numbers = await nextRecordNumber(s, articleEntity, brssArticles.articleNumber, 'A', quantity);
    const zip = blankToNull(raw.receivedFromZip, 10);
    for (const articleNumber of numbers) {
      const article = await createRecord(s, articleEntity, { ...values, articleNumber, customerId: order.customerId, status: appointment.type === 'pickup' ? 'on_truck_to_warehouse' : 'in_warehouse', additionalInsuranceCents: order.insuranceExtraCoverCents });
      await createRecord(s, orderArticleEntity, { orderId: order.id, articleId: article.id, cornellShippingAccount: !!raw.cornellAccount, receivedFromZip: zip });
    }
    await syncAutomaticLines(s, order, appointment);
    return quantity;
  });
}

/** A returning customer's items from earlier orders (the old "Historical Articles"). */
async function earlierItems(s: Scope, customerId: string, onThisOrder: string[]) {
  const rows = await s.db.select().from(brssArticles).where(and(s.where(brssArticles), eq(brssArticles.customerId, customerId))).orderBy(asc(brssArticles.articleNumber)).limit(200);
  return rows.filter((article) => !onThisOrder.includes(article.id));
}

/** Puts a returning customer's earlier items on this order: they are stored (and charged) again. */
export function addEarlierItems(ctx: BusinessContext, appointmentId: string, articleIds: string[]) {
  return withScope(ctx, P.itemsWrite, async (s) => {
    const { appointment, order } = await openVisit(s, appointmentId);
    assertUnlocked(s, appointment);
    if (!order.customerId) throw new ValidationError('This order has no customer.');
    const wanted = articleIds.filter(isUuid);
    if (wanted.length === 0) throw new ValidationError('Tick the items the customer is storing again.');
    const current = await orderItems(s, order.id);
    const candidates = await earlierItems(s, order.customerId, current.map(({ article }) => article.id));
    const chosen = candidates.filter((article) => wanted.includes(article.id));
    for (const article of chosen) {
      await createRecord(s, orderArticleEntity, { orderId: order.id, articleId: article.id, cornellShippingAccount: false, receivedFromZip: null });
      await updateRecord(s, articleEntity, article.id, { status: appointment.type === 'pickup' ? 'on_truck_to_warehouse' : 'in_warehouse', warehouse: null, section: null, row: null, pallet: null, additionalInsuranceCents: order.insuranceExtraCoverCents });
    }
    await syncAutomaticLines(s, order, appointment);
    return chosen.length;
  });
}

async function visitItem(s: Scope, order: Order, articleId: string): Promise<Article> {
  if (!isUuid(articleId)) throw new NotFoundError();
  const [row] = await s.db
    .select({ article: brssArticles })
    .from(brssOrderArticles)
    .innerJoin(brssArticles, eq(brssArticles.id, brssOrderArticles.articleId))
    .where(and(s.where(brssOrderArticles), eq(brssOrderArticles.orderId, order.id), eq(brssArticles.id, articleId), isNull(brssArticles.archivedAt)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row.article;
}

/** Takes an item off the visit (only one added in this app, with no paid charge). */
export function removeVisitItem(ctx: BusinessContext, appointmentId: string, articleId: string) {
  return withScope(ctx, P.itemsWrite, async (s) => {
    const { appointment, order } = await openVisit(s, appointmentId);
    assertUnlocked(s, appointment);
    const article = await visitItem(s, order, articleId);
    const lines = (await activeLines(s, order.id)).filter((line) => line.articleId === articleId);
    if (lines.some((line) => line.status === 'paid')) throw new ValidationError('This item has a paid charge: it stays on the order. Ask a manager.');
    const links = await s.db.select({ id: brssOrderArticles.id }).from(brssOrderArticles).where(and(s.where(brssOrderArticles), eq(brssOrderArticles.orderId, order.id), eq(brssOrderArticles.articleId, articleId)));
    for (const link of links) await archiveRecord(s, orderArticleEntity, link.id);
    await archiveRecord(s, articleEntity, article.id);
    await syncAutomaticLines(s, order, appointment);
  });
}

export type LocationInput = { warehouse?: string; section?: string; row?: string; pallet?: string };

function locationValues(raw: LocationInput) {
  const pallet = blankToNull(raw.pallet, 4);
  if (pallet && !/^\d{1,2}$/.test(pallet)) throw new ValidationError('The pallet is a number from 0 to 99.');
  return { warehouse: optionalOneOf(raw.warehouse, WAREHOUSES, 'a warehouse'), section: optionalOneOf(raw.section, SECTIONS, 'a section'), row: optionalOneOf(raw.row, ROWS, 'a row'), pallet };
}

/** Sets where an item is stored. With all four parts filled in, the item becomes "Stored". */
export async function setLocationInScope(s: Scope, article: Article, raw: LocationInput): Promise<void> {
  const location = locationValues(raw);
  await updateRecord(s, articleEntity, article.id, { ...location, status: statusFromLocation({ status: article.status, ...location }) });
}

/** Crew: locations for one or all of the visit's items, and where the whole order sits. */
export function setVisitLocations(ctx: BusinessContext, appointmentId: string, raw: LocationInput & { articleIds: string[]; warehouseNotes?: string; orderLocation?: string; setOrder?: boolean }) {
  return withScope(ctx, P.itemsWrite, async (s) => {
    const { order } = await openVisit(s, appointmentId);
    const items = await orderItems(s, order.id);
    const chosen = items.filter(({ article }) => raw.articleIds.includes(article.id));
    for (const { article } of chosen) await setLocationInScope(s, article, raw);
    if (raw.setOrder) await setOrderLocation(s, order, raw);
    return chosen.length;
  });
}

// ---- charges ---------------------------------------------------------------------------------

/** "Did you pack for the customer?" Yes needs the hours. */
export function answerPacking(ctx: BusinessContext, appointmentId: string, raw: { answer?: string; hours?: string }) {
  return withScope(ctx, P.crewUse, async (s) => {
    const { appointment, order } = await openVisit(s, appointmentId);
    assertUnlocked(s, appointment);
    const answer = oneOf(raw.answer, ['yes', 'no'] as const, 'Yes or No');
    const hours = answer === 'yes' ? optionalNumber(raw.hours, 'Hours') : null;
    if (answer === 'yes' && !(hours && hours > 0 && hours <= 24)) throw new ValidationError('Enter how many hours you packed.');
    const after = await updateRecord(s, appointmentEntity, appointment.id, { packingAnswer: answer, packingHours: hours });
    return syncAutomaticLines(s, order, after);
  });
}

/** Re-prices the visit from its items; returns the shipping problem that blocks payment, if any. */
export function reviewCharges(ctx: BusinessContext, appointmentId: string) {
  return withScope(ctx, P.crewUse, async (s) => {
    const { appointment, order } = await openVisit(s, appointmentId);
    if (appointment.lockedAt || isClosedStatus(appointment.status)) return { shippingError: null };
    return syncAutomaticLines(s, order, appointment);
  });
}

export function addVisitLine(ctx: BusinessContext, appointmentId: string, raw: { productId?: string; description?: string; price?: string; quantity?: string }) {
  return withScope(ctx, P.crewUse, async (s) => {
    const { appointment, order } = await openVisit(s, appointmentId);
    assertUnlocked(s, appointment);
    return addManualLine(s, order, raw, appointment.id);
  });
}

export function removeVisitLine(ctx: BusinessContext, appointmentId: string, lineId: string) {
  return withScope(ctx, P.crewUse, async (s) => {
    const { appointment, order } = await openVisit(s, appointmentId);
    assertUnlocked(s, appointment);
    await removeLine(s, order, lineId);
  });
}

/** What must be true before a pickup can be charged or completed. */
async function assertReadyToFinish(s: Scope, appointment: Appointment, order: Order): Promise<void> {
  if (appointment.type !== 'pickup' && appointment.type !== 'packing') return;
  if (!appointment.packingAnswer) throw new ValidationError('Please answer the packing question: did you pack for the customer?');
  const { shippingError } = await syncAutomaticLines(s, order, appointment);
  if (shippingError) throw new ValidationError(shippingError);
}

async function finishVisit(s: Scope, appointment: Appointment): Promise<void> {
  const after = await updateRecord(s, appointmentEntity, appointment.id, { status: 'completed', completedAt: appointment.completedAt ?? new Date(), lockedAt: appointment.lockedAt ?? new Date() });
  await afterCompleted(s, after);
}

/**
 * Record a payment taken another way (cash, check, a card terminal; or anything in live mode),
 * then complete the visit. No card is charged here. A repeat with the same key records once.
 */
export function recordVisitPayment(ctx: BusinessContext, appointmentId: string, input: PaymentInput) {
  return withScope(ctx, P.crewUse, async (s) => {
    await takeLock(s, `brss-visit:${appointmentId}`);
    const { appointment, order } = await openVisit(s, appointmentId);
    // The first try got through: say so again rather than recording twice or failing.
    const earlier = await findPaymentByKey(s, input.key);
    if (earlier) return { repeated: true, totalCents: earlier.amountCents };
    assertUnlocked(s, appointment);
    await assertReadyToFinish(s, appointment, order);
    const result = await recordPaymentInScope(s, await findOrder(s, order.id), { ...input, appointmentId });
    if (!result.repeated) await finishVisit(s, appointment);
    return { repeated: result.repeated, totalCents: result.payment.amountCents };
  });
}

/** Crew may charge a card only for the visit in front of them (managers: any visit). */
export function visitAccess(appointmentId: string): PayAccess {
  return {
    permission: P.crewUse,
    open: async (s) => {
      await takeLock(s, `brss-visit:${appointmentId}`);
      const { appointment, order } = await openVisit(s, appointmentId);
      assertUnlocked(s, appointment);
      await assertReadyToFinish(s, appointment, order);
      return { order: await findOrder(s, order.id), appointmentId: appointment.id };
    },
  };
}

/** For the card page's return: crew see the outcome only for a visit they can open. */
export async function assertCanOpenVisit(s: Scope, appointmentId: string): Promise<void> {
  await openVisit(s, appointmentId);
}

/**
 * Charge a card for the visit (a saved card, or a new card the customer types on Stripe's page),
 * then complete it once Stripe says it was paid (services/payments.ts). Test mode only, for now.
 */
export function payVisitByCard(ctx: BusinessContext, appointmentId: string, input: CardPayInput) {
  return payByCard(ctx, visitAccess(appointmentId), input);
}

/** What the visit screen offers for a card: the customer's saved cards, or why not. */
export function visitCardOptions(ctx: BusinessContext, appointmentId: string): Promise<CardOptions> {
  return withScope(ctx, P.crewUse, async (s) => {
    const { order } = await openVisit(s, appointmentId);
    return cardOptionsInScope(s, order);
  });
}

/** Complete without payment: the visit is closed and its charges stay on the order as unpaid. */
export function completeVisit(ctx: BusinessContext, appointmentId: string) {
  return withScope(ctx, P.crewUse, async (s) => {
    await takeLock(s, `brss-visit:${appointmentId}`);
    const { appointment, order } = await openVisit(s, appointmentId);
    if (appointment.status === 'completed') return; // a repeat tap
    assertUnlocked(s, appointment);
    await assertReadyToFinish(s, appointment, order);
    await finishVisit(s, appointment);
  });
}

/** Delivered: the order is marked delivered today, its items Delivered, the visit Completed. */
export function markDelivered(ctx: BusinessContext, appointmentId: string) {
  return withScope(ctx, P.crewUse, async (s) => {
    await takeLock(s, `brss-visit:${appointmentId}`);
    const { appointment, order } = await openVisit(s, appointmentId);
    if (appointment.type !== 'delivery') throw new ValidationError('Only a delivery visit can be marked Delivered.');
    if (appointment.status === 'completed' && order.deliveredOn) return; // a repeat tap
    assertUnlocked(s, appointment);
    const items = await orderItems(s, order.id);
    for (const { article } of items) if (article.status !== 'delivered' && article.status !== 'shipped') await updateRecord(s, articleEntity, article.id, { status: 'delivered' });
    if (!order.deliveredOn) await updateRecord(s, orderEntity, order.id, { deliveredOn: today() });
    await finishVisit(s, appointment);
  });
}

export function crewNoShow(ctx: BusinessContext, appointmentId: string) {
  return withScope(ctx, P.crewUse, async (s) => {
    await takeLock(s, `brss-visit:${appointmentId}`);
    const { appointment } = await openVisit(s, appointmentId);
    if (appointment.status === 'no_show') return { feeCents: 0, feeLineId: null, orderId: appointment.orderId }; // a repeat tap
    return markNoShowInScope(s, appointment);
  });
}

/** "Truck en route": the crew is on the way (from Unconfirmed or Confirmed only). */
export function crewEnRoute(ctx: BusinessContext, appointmentId: string) {
  return withScope(ctx, P.crewUse, async (s) => {
    const { appointment } = await openVisit(s, appointmentId);
    if (appointment.status === 'truck_en_route') return;
    if (appointment.status !== 'unconfirmed' && appointment.status !== 'confirmed') throw new ValidationError('This visit is already finished.');
    await updateRecord(s, appointmentEntity, appointment.id, { status: 'truck_en_route' });
  });
}

/** A crew member writes down a problem for the managers (the issue log). */
export function reportIssue(ctx: BusinessContext, raw: { area?: string; message?: string; recordRef?: string }) {
  return withScope(ctx, P.crewUse, async (s) => {
    const message = blankToNull(raw.message, 1000);
    if (!message) throw new ValidationError('Say what happened.');
    const [issueNumber] = await nextRecordNumber(s, issueEntity, brssIssues.issueNumber, 'IS');
    return createRecord(s, issueEntity, { issueNumber, area: blankToNull(raw.area, 40) ?? 'Crew visit', message, recordRef: blankToNull(raw.recordRef, 60) });
  });
}
