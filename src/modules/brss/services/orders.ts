/**
 * Orders: creating and editing them, their charges (order lines), totals and payment records.
 *
 * Functions that take a Scope (`s`) are building blocks used inside one transaction by the
 * manager actions here and by the crew flow (crew.ts). Functions that take the context check
 * the manager permission themselves.
 */
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import { NotFoundError, ValidationError } from '@/core/errors';
import { authorize } from '@/core/rbac/permissions';
import { customerEntity } from '@/core/records/core-entities';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { ORDER_STATUSES, ORDER_TYPES, ORDER_WAREHOUSES, PAYMENT_METHODS } from '../constants';
import { articleEntity, appointmentEntity, customerProfileEntity, orderEntity, orderItemEntity, paymentEntity } from '../entities';
import { P } from '../permissions';
import {
  amountDescription,
  computeAmounts,
  insurancePriceCents,
  lineTotalCents,
  maxExtraCoverCents,
  roundCents,
  storageExpiration,
  suppliesOrder,
  type Amounts,
} from '../rules';
import {
  brssAppointments,
  brssArticles,
  brssCardAttempts,
  brssCustomerProfiles,
  brssOrderArticles,
  brssOrderItems,
  brssOrders,
  brssPayments,
  type LineKind,
  type OrderStatus,
  type OrderType,
} from '../schema';
import { feeCents, loadCatalog, zoneOf, type Catalog } from './catalog';
import { PAGE_SIZE, blankToNull, dollarsToCents, isManager, isUuid, likePattern, oneOf, optionalDay, optionalInt, optionalOneOf, today } from './common';
import { deliver, templates } from './outbox';
import { loadSettings } from './settings';

export type Order = typeof brssOrders.$inferSelect;
export type OrderLine = typeof brssOrderItems.$inferSelect;
export type Payment = typeof brssPayments.$inferSelect;

// ---- reading ---------------------------------------------------------------------------------

export async function findOrder(s: Scope, id: string): Promise<Order> {
  if (!isUuid(id)) throw new NotFoundError();
  const [order] = await s.db.select().from(brssOrders).where(and(s.where(brssOrders), eq(brssOrders.id, id))).limit(1);
  if (!order) throw new NotFoundError();
  return order;
}

export function activeLines(s: Scope, orderId: string): Promise<OrderLine[]> {
  return s.db.select().from(brssOrderItems).where(and(s.where(brssOrderItems), eq(brssOrderItems.orderId, orderId))).orderBy(asc(brssOrderItems.createdAt), asc(brssOrderItems.id));
}

export type OrderFilters = { q?: string; status?: string; type?: string; unpaid?: boolean; tests?: boolean; stored?: boolean; from?: string; to?: string; page?: number; limit?: number };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function orderConditions(s: Scope, f: OrderFilters): SQL | undefined {
  const conditions: (SQL | undefined)[] = [s.where(brssOrders)];
  if (!f.tests) conditions.push(eq(brssOrders.isTest, false));
  if (f.status && (ORDER_STATUSES as string[]).includes(f.status)) conditions.push(eq(brssOrders.status, f.status as OrderStatus));
  if (f.type && (ORDER_TYPES as string[]).includes(f.type)) conditions.push(sql`${brssOrders.types} @> ${JSON.stringify([f.type])}::jsonb`);
  // Placed between (inclusive), as on the Performance page.
  if (f.from && DAY.test(f.from)) conditions.push(sql`${brssOrders.orderDate} >= ${f.from}::date`);
  if (f.to && DAY.test(f.to)) conditions.push(sql`${brssOrders.orderDate} <= ${f.to}::date`);
  if (f.unpaid) conditions.push(sql`${brssOrders.unpaidItems} > 0`, sql`${brssOrders.status} <> 'cancelled'`);
  if (f.stored) conditions.push(sql`${brssOrders.types} @> '["storage"]'::jsonb`, isNull(brssOrders.deliveredOn), isNull(brssOrders.itemsDiscardedOn), inArray(brssOrders.status, ['open', 'activated']), sql`${brssOrders.storageEffectiveDate} is not null`);
  const term = f.q?.trim();
  if (term) {
    const pattern = likePattern(term);
    const digits = term.replace(/\D/g, '');
    conditions.push(
      or(
        ilike(brssOrders.orderNumber, pattern),
        ilike(brssOrders.netId, pattern),
        ilike(brssOrders.currentBuilding, pattern),
        ilike(sql`${customers.firstName} || ' ' || ${customers.lastName}`, pattern),
        ilike(customers.email, pattern),
        digits.length >= 4 ? ilike(sql`regexp_replace(coalesce(${customers.phone}, ''), '\\D', '', 'g')`, `%${digits}%`) : undefined,
        sql`exists (select 1 from ${brssAppointments} a where a.order_id = ${brssOrders.id} and a.archived_at is null and (a.building ilike ${pattern} or a.contact_name ilike ${pattern}))`,
      ),
    );
  }
  return and(...conditions);
}

export function listOrders(ctx: BusinessContext, f: OrderFilters) {
  return withScope(ctx, P.ordersRead, (s) => queryOrders(s, f));
}

export async function queryOrders(s: Scope, f: OrderFilters) {
  const where = orderConditions(s, f);
  const limit = f.limit ?? PAGE_SIZE;
  const rows = await s.db
    .select({ order: brssOrders, firstName: customers.firstName, lastName: customers.lastName, email: customers.email, phone: customers.phone })
    .from(brssOrders)
    .leftJoin(customers, eq(customers.id, brssOrders.customerId))
    .where(where)
    .orderBy(desc(brssOrders.orderDate), desc(brssOrders.orderNumber))
    .limit(limit)
    .offset(((f.page ?? 1) - 1) * limit);
  const [count] = await s.db.select({ n: sql<number>`count(*)::int` }).from(brssOrders).leftJoin(customers, eq(customers.id, brssOrders.customerId)).where(where);
  return { rows, total: count?.n ?? 0 };
}

export function getOrderDetail(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const order = await findOrder(s, id);
    const [customer] = order.customerId ? await s.db.select().from(customers).where(and(s.where(customers, 'include'), eq(customers.id, order.customerId))).limit(1) : [];
    const [profile] = order.customerId ? await s.db.select().from(brssCustomerProfiles).where(and(s.where(brssCustomerProfiles), eq(brssCustomerProfiles.customerId, order.customerId))).limit(1) : [];
    const lines = await activeLines(s, id);
    const articles = await s.db
      .select({ article: brssArticles, linkId: brssOrderArticles.id })
      .from(brssOrderArticles)
      .innerJoin(brssArticles, eq(brssArticles.id, brssOrderArticles.articleId))
      .where(and(s.where(brssOrderArticles), eq(brssOrderArticles.orderId, id), isNull(brssArticles.archivedAt)))
      .orderBy(asc(brssArticles.articleNumber));
    const appointments = await s.db.select().from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.orderId, id))).orderBy(asc(brssAppointments.day), asc(brssAppointments.createdAt));
    const payments = await s.db.select().from(brssPayments).where(and(s.where(brssPayments), eq(brssPayments.orderId, id))).orderBy(asc(brssPayments.paidAt));
    const settings = await loadSettings(s);
    const catalog = await loadCatalog(s);
    return { order, customer: customer ?? null, profile: profile ?? null, lines, articles, appointments, payments, settings, catalog, due: dueNow(lines, settings.taxPercent) };
  });
}

/** What is still to pay: the unpaid lines plus tax (before any discount or tip chosen at payment). */
export function dueNow(lines: Pick<OrderLine, 'status' | 'totalCents'>[], taxPercent: number): Amounts & { unpaidLines: number } {
  const unpaid = lines.filter((line) => line.status !== 'paid');
  const amounts = computeAmounts({ subtotalCents: unpaid.reduce((sum, line) => sum + line.totalCents, 0), taxPercent });
  return { ...amounts, unpaidLines: unpaid.length };
}

// ---- totals ----------------------------------------------------------------------------------

/**
 * Brings the order's stored totals in step with its lines and payments, as Salesforce's
 * formulas did: tax = (lines − discount) × tax rate; total = lines + tax + tip − discount.
 */
export async function recalcOrder(s: Scope, orderId: string): Promise<Order> {
  const order = await findOrder(s, orderId);
  const lines = await activeLines(s, orderId);
  const settings = await loadSettings(s);
  const subtotalCents = lines.reduce((sum, line) => sum + line.totalCents, 0);
  const taxCents = roundCents(((subtotalCents - order.discountCents) * settings.taxPercent) / 100);
  const payments = await s.db.select({ amountCents: brssPayments.amountCents, refundedCents: brssPayments.refundedCents, kind: brssPayments.kind }).from(brssPayments).where(and(s.where(brssPayments), eq(brssPayments.orderId, orderId)));
  const paidCents = payments.filter((p) => p.kind === 'charge').reduce((sum, p) => sum + p.amountCents - p.refundedCents, 0);
  return updateRecord(s, orderEntity, orderId, {
    subtotalCents,
    taxCents,
    totalCents: subtotalCents + taxCents + order.tipCents - order.discountCents,
    paidCents,
    unpaidItems: lines.filter((line) => line.status !== 'paid').length,
    storageExpirationDate: storageExpiration(order.storageEffectiveDate, order.storageTermMonths),
  });
}

// ---- lines -----------------------------------------------------------------------------------

export type NewLine = {
  productId: string | null;
  description: string;
  unitPriceCents: number;
  quantityHundredths?: number;
  kind: LineKind;
  automatic?: boolean;
  articleId?: string | null;
  appointmentId?: string | null;
  serviceDate?: string | null;
};

export function addLine(s: Scope, orderId: string, line: NewLine): Promise<OrderLine> {
  const quantityHundredths = line.quantityHundredths ?? 100;
  return createRecord(s, orderItemEntity, {
    orderId,
    productId: line.productId,
    description: line.description,
    unitPriceCents: line.unitPriceCents,
    quantityHundredths,
    totalCents: lineTotalCents(line.unitPriceCents, quantityHundredths),
    status: 'new',
    kind: line.kind,
    automatic: line.automatic ?? false,
    articleId: line.articleId ?? null,
    appointmentId: line.appointmentId ?? null,
    serviceDate: line.serviceDate ?? today(),
  });
}

export function assertOrderOpen(order: Order): void {
  if (order.status === 'closed' || order.status === 'cancelled') throw new ValidationError(`Order ${order.orderNumber} is ${order.status}. Reopen it before changing its charges.`);
}

/** Products a person may add by hand: Misc and Supplies, never the ones the rules add. */
export function manualProducts(catalog: Catalog) {
  const automatic = new Set(['peak_fee', 'packing', 'packing_peak', 'insurance', 'supplies_delivery', 'tip']);
  return catalog.products.filter((p) => p.isActive && (p.family === 'Misc' || p.family === 'Supplies' || p.family === 'Other' || p.family === 'Shipping') && !(p.role && automatic.has(p.role)));
}

/** A line added by hand (crew or manager): a product, with a price and quantity above zero. */
export async function addManualLine(s: Scope, order: Order, raw: { productId?: string; description?: string; price?: string; quantity?: string }, appointmentId: string | null = null): Promise<OrderLine> {
  assertOrderOpen(order);
  const catalog = await loadCatalog(s);
  const product = manualProducts(catalog).find((p) => p.id === raw.productId);
  if (!product) throw new ValidationError('Choose a product or fee from the list.');
  const unitPriceCents = dollarsToCents(raw.price, 'The price') ?? product.priceCents;
  const quantity = raw.quantity?.trim() ? Number(raw.quantity) : 1;
  if (!(unitPriceCents > 0) || !Number.isFinite(quantity) || !(quantity > 0) || quantity > 999) throw new ValidationError('The price and the quantity must both be above zero.');
  const line = await addLine(s, order.id, {
    productId: product.id,
    description: blankToNull(raw.description, 250) ?? product.name,
    unitPriceCents,
    quantityHundredths: Math.round(quantity * 100),
    kind: product.family === 'Supplies' ? 'supplies' : 'manual',
    appointmentId,
  });
  await recalcOrder(s, order.id);
  return line;
}

export async function findLine(s: Scope, orderId: string, lineId: string): Promise<OrderLine> {
  if (!isUuid(lineId)) throw new NotFoundError();
  const [line] = await s.db.select().from(brssOrderItems).where(and(s.where(brssOrderItems), eq(brssOrderItems.id, lineId), eq(brssOrderItems.orderId, orderId))).limit(1);
  if (!line) throw new NotFoundError();
  return line;
}

/** Takes an unpaid line off the order. Only a manager may remove the peak fee. */
export async function removeLine(s: Scope, order: Order, lineId: string): Promise<void> {
  assertOrderOpen(order);
  const line = await findLine(s, order.id, lineId);
  await assertNoOpenCardAttempt(s, order.id);
  if (line.status === 'paid') throw new ValidationError('This charge is paid: it stays on the order. Record a refund on the payment instead.');
  if (line.kind === 'peak_fee') {
    if (!isManager(s.ctx)) throw new ValidationError('Only a manager can remove this fee.');
    await updateRecord(s, orderEntity, order.id, { peakFeeWaived: true });
  }
  if (line.kind === 'packing') throw new ValidationError('To remove packing, answer "No" to the packing question.');
  await archiveRecord(s, orderItemEntity, lineId);
  await recalcOrder(s, order.id);
}

// ---- payments -----------------------------------------------------------------

/** The payment already recorded with this one-time key, if any. */
export async function findPaymentByKey(s: Scope, rawKey: string | null | undefined): Promise<Payment | null> {
  const key = blankToNull(rawKey, 100);
  if (!key) return null;
  const [existing] = await s.db.select().from(brssPayments).where(and(s.where(brssPayments, 'include'), eq(brssPayments.idempotencyKey, key))).limit(1);
  return existing ?? null;
}

export type PaymentInput = {
  method: string;
  reference?: string;
  cardLast4?: string;
  discount?: string;
  tip?: string;
  /** One payment per key: a retry or a double tap records nothing new. */
  key?: string;
  appointmentId?: string | null;
};

/** A card charge for this order is under way: nothing else may be paid or removed until it ends. */
export async function assertNoOpenCardAttempt(s: Scope, orderId: string): Promise<void> {
  const [open] = await s.db
    .select({ status: brssCardAttempts.status })
    .from(brssCardAttempts)
    .where(and(s.where(brssCardAttempts, 'include'), eq(brssCardAttempts.orderId, orderId), inArray(brssCardAttempts.status, ['created', 'waiting'])))
    .limit(1);
  if (open)
    throw new ValidationError(
      open.status === 'waiting'
        ? 'A card payment for this order is open on Stripe’s page. Finish it there, or cancel it on the order page, before taking another payment.'
        : 'A card charge for this order is still waiting for Stripe’s answer. Nothing is marked paid until it comes; check again in a few minutes.',
    );
}

export type DueInput = { discount?: string; tip?: string };

/** The unpaid lines and what they come to with the discount, tax and tip asked for. */
export async function amountsDue(s: Scope, order: Order, input: DueInput): Promise<{ unpaid: OrderLine[]; amounts: Amounts }> {
  const settings = await loadSettings(s);
  const unpaid = (await activeLines(s, order.id)).filter((line) => line.status !== 'paid');
  if (unpaid.length === 0) throw new ValidationError('Nothing is due on this order.');
  const requestedDiscount = dollarsToCents(input.discount, 'The discount') ?? 0;
  const amounts = computeAmounts({
    subtotalCents: unpaid.reduce((sum, line) => sum + line.totalCents, 0),
    discountCents: requestedDiscount,
    maxDiscountPercent: isManager(s.ctx) ? 100 : settings.maxDiscountPercentStaff,
    taxPercent: settings.taxPercent,
    tipCents: dollarsToCents(input.tip, 'The tip') ?? 0,
  });
  if (requestedDiscount > amounts.discountCents)
    throw new ValidationError(isManager(s.ctx) ? 'The discount cannot be more than the charges.' : `The largest discount you can give is ${settings.maxDiscountPercentStaff}% ($${(amounts.discountCents / 100).toFixed(2)} on this visit). Ask a manager for more.`);
  return { unpaid, amounts };
}

export type PaymentDetails = Pick<Payment, 'method' | 'reference' | 'cardLast4' | 'cardBrand' | 'stripeChargeRef' | 'stripeCardRef' | 'provider' | 'idempotencyKey'> & { appointmentId: string | null };

/**
 * Money was received for these lines: they are marked paid, the payment is written, the order's
 * totals are worked out again and the receipt goes to the outbox. Only called once the money is
 * really in: recorded by hand, or confirmed by the card processor (services/payments.ts).
 */
export async function applyPayment(s: Scope, order: Order, lines: OrderLine[], amounts: Amounts, details: PaymentDetails): Promise<Payment> {
  const settings = await loadSettings(s);
  for (const line of lines) await updateRecord(s, orderItemEntity, line.id, { status: 'paid' });
  await updateRecord(s, orderEntity, order.id, { discountCents: order.discountCents + amounts.discountCents, tipCents: order.tipCents + amounts.tipCents });
  const payment = await createRecord(s, paymentEntity, {
    orderId: order.id,
    customerId: order.customerId,
    amountCents: amounts.totalCents,
    kind: amounts.totalCents === 0 ? 'zero' : 'charge',
    amountDescription: amountDescription(amounts),
    subtotalCents: amounts.subtotalCents,
    discountCents: amounts.discountCents,
    taxCents: amounts.taxCents,
    tipCents: amounts.tipCents,
    lineIds: lines.map((line) => line.id),
    ...details,
  });
  await recalcOrder(s, order.id);
  if (settings.sendItemisedReceipts) {
    const [customer] = order.customerId ? await s.db.select({ email: customers.email }).from(customers).where(and(s.where(customers, 'include'), eq(customers.id, order.customerId))).limit(1) : [];
    await deliver(s, { channel: 'email', to: customer?.email ?? null, orderId: order.id, appointmentId: details.appointmentId, ...templates.receipt(order.orderNumber, lines, amountDescription(amounts), details.method) });
  }
  return payment;
}

/**
 * RECORDS a payment taken another way (cash, check, a card terminal, or anything in live mode):
 * marks the unpaid lines paid and saves how much was paid and how. No card is charged here; card
 * payments through the processor are in services/payments.ts.
 */
export async function recordPaymentInScope(s: Scope, order: Order, input: PaymentInput): Promise<{ payment: Payment; amounts: Amounts; repeated: boolean }> {
  const key = blankToNull(input.key, 100);
  const existing = await findPaymentByKey(s, key);
  if (existing) return { payment: existing, amounts: computeAmounts({ subtotalCents: existing.subtotalCents ?? 0, taxPercent: 0 }), repeated: true };
  await takeLock(s, `brss-order:${order.id}`);
  assertOrderOpen(order);
  await assertNoOpenCardAttempt(s, order.id);
  const method = oneOf(input.method, PAYMENT_METHODS, 'how it was paid');
  const cardLast4 = blankToNull(input.cardLast4, 4);
  if (cardLast4 && !/^\d{4}$/.test(cardLast4)) throw new ValidationError('Enter only the last four digits of the card. Never the full card number.');
  const reference = blankToNull(input.reference, 120);
  if (reference && /\d{12,}/.test(reference.replace(/[\s-]/g, ''))) throw new ValidationError('That looks like a full card number. Never save a card number: enter only the last four digits.');
  const { unpaid, amounts } = await amountsDue(s, order, input);
  const payment = await applyPayment(s, order, unpaid, amounts, { method, reference, cardLast4, cardBrand: null, stripeChargeRef: null, stripeCardRef: null, provider: null, idempotencyKey: key, appointmentId: input.appointmentId ?? null });
  return { payment, amounts, repeated: false };
}

export function recordPayment(ctx: BusinessContext, orderId: string, input: PaymentInput) {
  return withScope(ctx, P.paymentsWrite, async (s) => recordPaymentInScope(s, await findOrder(s, orderId), input));
}

/** Notes that money was sent back (by the office, outside this app). Nothing is refunded here. */
export function recordRefund(ctx: BusinessContext, orderId: string, paymentId: string, raw: { amount?: string; notes?: string }) {
  return withScope(ctx, P.paymentsWrite, async (s) => {
    const [payment] = await s.db.select().from(brssPayments).where(and(s.where(brssPayments), eq(brssPayments.id, paymentId), eq(brssPayments.orderId, orderId))).limit(1);
    if (!payment) throw new NotFoundError();
    const amount = dollarsToCents(raw.amount, 'The refund');
    if (!amount || amount <= 0) throw new ValidationError('Enter how much was refunded.');
    if (payment.refundedCents + amount > payment.amountCents) throw new ValidationError('That is more than was paid on this payment.');
    await updateRecord(s, paymentEntity, paymentId, { refundedCents: payment.refundedCents + amount, refundNotes: [payment.refundNotes, blankToNull(raw.notes, 500)].filter(Boolean).join('\n') || null });
    await recalcOrder(s, orderId);
  });
}

// ---- creating and editing --------------------------------------------------------------------

/** New orders carry on from the last Salesforce order number (8 digits). */
async function nextOrderNumber(s: Scope): Promise<string> {
  await takeLock(s, 'number:brss.order');
  const [row] = await s.db.select({ highest: sql<number>`coalesce(max(${brssOrders.orderNumber}::bigint), 0)` }).from(brssOrders).where(sql`${s.where(brssOrders, 'include')} and ${brssOrders.orderNumber} ~ '^[0-9]{1,12}$'`);
  return String(Number(row?.highest ?? 0) + 1).padStart(8, '0');
}

export type CustomerInput = { customerId?: string; firstName?: string; lastName?: string; email?: string; phone?: string; netId?: string; classYear?: string; referrer?: string };

/** The customer an order is for: an existing one, or a new one from the form. */
export async function resolveCustomer(s: Scope, raw: CustomerInput): Promise<string> {
  if (raw.customerId) {
    if (!isUuid(raw.customerId)) throw new ValidationError('Choose the customer again.');
    const [found] = await s.db.select({ id: customers.id }).from(customers).where(and(s.where(customers), eq(customers.id, raw.customerId))).limit(1);
    if (!found) throw new ValidationError('That customer no longer exists.');
    return found.id;
  }
  const firstName = blankToNull(raw.firstName, 80);
  const lastName = blankToNull(raw.lastName, 80);
  if (!firstName || !lastName) throw new ValidationError('Choose a customer, or enter the new customer\'s first and last name.');
  const email = blankToNull(raw.email, 200)?.toLowerCase() ?? null;
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ValidationError('That email address does not look right.');
  if (email) {
    const [same] = await s.db.select({ id: customers.id }).from(customers).where(and(s.where(customers), eq(sql`lower(${customers.email})`, email))).limit(1);
    if (same) return same.id;
  }
  const customer = await createRecord(s, customerEntity, { kind: 'person', firstName, lastName, email, phone: blankToNull(raw.phone, 40) });
  await createRecord(s, customerProfileEntity, { customerId: customer.id, netId: blankToNull(raw.netId, 40)?.toLowerCase() ?? null, classYear: blankToNull(raw.classYear, 10), referrer: blankToNull(raw.referrer, 60) });
  return customer.id;
}

function parseTypes(raw: string[]): OrderType[] {
  const types = ORDER_TYPES.filter((type) => raw.includes(type));
  if (types.length === 0) throw new ValidationError('Choose what the order is for: Storage, Ship to Home, Ship to Cornell, Supplies or Packing.');
  if (types.includes('supplies') && types.length > 1) throw new ValidationError('Supplies are their own order. Make a separate order for the rest.');
  return types;
}

export type OrderInput = CustomerInput & {
  types: string[];
  storageTermMonths?: string;
  shipHomeName?: string;
  shipHomeAddress1?: string;
  shipHomeAddress2?: string;
  shipHomeCity?: string;
  shipHomeState?: string;
  shipHomeZip?: string;
  shipHomePhone?: string;
  shipHomeZone?: string;
  insuranceExtra?: string;
  isTest?: boolean;
  counter?: boolean;
  /** Living on campus next year: the items are in the room on arrival. */
  prearrival?: boolean;
  notes?: string;
  /** Supplies orders: product id → quantity. */
  supplies?: { productId: string; quantity: number }[];
};

async function shipHomeFields(s: Scope, raw: OrderInput, types: OrderType[], before?: Order) {
  const zip = blankToNull(raw.shipHomeZip, 10);
  if (zip && !/^\d{5}(-\d{4})?$/.test(zip)) throw new ValidationError('Enter the ship-home zip code as 5 digits (or ZIP+4).');
  if (types.includes('ship_to_home') && !zip) throw new ValidationError('A Ship to Home order needs the zip code it ships to (the price depends on it).');
  // A zone typed by a manager stays until the zip changes; otherwise it comes from the zip.
  const typed = optionalInt(raw.shipHomeZone, 'The zone');
  const zipChanged = before ? before.shipHomeZip !== zip : true;
  let zone = typed ?? (zipChanged ? null : (before?.shipHomeZone ?? null));
  if (zip && (zone == null || (zipChanged && typed == null))) zone = await zoneOf(s, zip);
  if (!zip) zone = null;
  return {
    shipHomeName: blankToNull(raw.shipHomeName, 120),
    shipHomeAddress1: blankToNull(raw.shipHomeAddress1, 200),
    shipHomeAddress2: blankToNull(raw.shipHomeAddress2, 200),
    shipHomeCity: blankToNull(raw.shipHomeCity, 80),
    shipHomeState: blankToNull(raw.shipHomeState, 40),
    shipHomeZip: zip,
    shipHomePhone: blankToNull(raw.shipHomePhone, 40),
    shipHomeZone: zone,
  };
}

function termOf(raw: string | undefined, types: OrderType[]): number | null {
  const term = optionalInt(raw, 'The storage term');
  if (types.includes('storage') && !(term && term > 0 && term <= 48)) throw new ValidationError('A storage order needs its storage term in months (for example 4).');
  return types.includes('storage') ? term : null;
}

async function insuranceExtraOf(s: Scope, raw: string | undefined): Promise<number> {
  const settings = await loadSettings(s);
  const extra = dollarsToCents(raw, 'Extra insurance') ?? 0;
  const max = maxExtraCoverCents(settings);
  if (extra % settings.insuranceStepCents !== 0 || extra > max) throw new ValidationError(`Extra insurance is sold in $${settings.insuranceStepCents / 100} steps, up to $${(max / 100).toLocaleString('en-US')} above the included $${settings.insuranceBaseCoverCents / 100} per item.`);
  return extra;
}

/** Keeps the order's one insurance line in step with the cover chosen (charged once per order). */
async function syncInsuranceLine(s: Scope, order: Order, extraCoverCents: number): Promise<void> {
  const settings = await loadSettings(s);
  const catalog = await loadCatalog(s);
  const price = insurancePriceCents(extraCoverCents, settings);
  const existing = (await activeLines(s, order.id)).filter((line) => line.kind === 'insurance');
  const paid = existing.find((line) => line.status === 'paid');
  if (paid) {
    if (paid.totalCents !== price) throw new ValidationError('The insurance on this order is already paid, so its cover cannot be changed here. Add a manual line for any difference.');
    return;
  }
  for (const line of existing) await archiveRecord(s, orderItemEntity, line.id);
  if (price > 0) {
    const cover = `$${((settings.insuranceBaseCoverCents + extraCoverCents) / 100).toLocaleString('en-US')}`;
    await addLine(s, order.id, { productId: catalog.byRole.insurance?.id ?? null, description: `+$${(extraCoverCents / 100).toLocaleString('en-US')} cover: every item covered up to ${cover} (whole order)`, unitPriceCents: price, kind: 'insurance', automatic: true });
  }
}

export function createOrder(ctx: BusinessContext, raw: OrderInput): Promise<Order> {
  return withScope(ctx, P.ordersWrite, (s) => createOrderInScope(s, raw));
}

/** `awaitingPayment`: saved, but shown to nobody and emailed about only once it is paid (site/checkout.ts). */
export type NewOrderOptions = { placedOnline?: boolean; awaitingPayment?: boolean };

/** Creates an order inside an open scope (the office's form, the customer website, an accepted website order). */
export async function createOrderInScope(s: Scope, raw: OrderInput, options: NewOrderOptions = {}): Promise<Order> {
  authorize(s.ctx, P.ordersWrite);
  const types = parseTypes(raw.types);
  const customerId = await resolveCustomer(s, raw);
  const storageTermMonths = termOf(raw.storageTermMonths, types);
  const extra = types.includes('supplies') ? 0 : await insuranceExtraOf(s, raw.insuranceExtra);
  const [profile] = await s.db.select({ netId: brssCustomerProfiles.netId }).from(brssCustomerProfiles).where(and(s.where(brssCustomerProfiles), eq(brssCustomerProfiles.customerId, customerId))).limit(1);
  const catalog = await loadCatalog(s);
  const settings = await loadSettings(s);
  // Supplies: the delivery fee is added once, and the order must reach the minimum.
  let supplyLines: NewLine[] = [];
  if (types.includes('supplies')) {
    const chosen = (raw.supplies ?? []).flatMap((entry) => {
      const product = catalog.products.find((p) => p.id === entry.productId && p.family === 'Supplies' && p.isActive && p.role !== 'supplies_delivery');
      return product && entry.quantity > 0 ? [{ product, quantity: Math.floor(entry.quantity) }] : [];
    });
    const check = suppliesOrder({ lines: chosen.map((c) => ({ priceCents: c.product.priceCents, quantity: c.quantity })), deliveryFeeCents: feeCents(catalog, 'supplies_delivery'), minimumCents: settings.suppliesMinimumCents });
    if (check.error) throw new ValidationError(check.error);
    supplyLines = chosen.map((c) => ({ productId: c.product.id, description: c.product.name, unitPriceCents: c.product.priceCents, quantityHundredths: c.quantity * 100, kind: 'supplies' as const }));
    const delivery = catalog.byRole.supplies_delivery;
    if (delivery && delivery.priceCents > 0) supplyLines.push({ productId: delivery.id, description: delivery.name.replace(/^\*\s*/, ''), unitPriceCents: delivery.priceCents, kind: 'supplies_delivery', automatic: true });
  }
  const order = await createRecord(s, orderEntity, {
    orderNumber: await nextOrderNumber(s),
    customerId,
    types,
    status: 'open',
    orderDate: today(),
    storageTermMonths,
    insuranceExtraCoverCents: extra,
    isTest: !!raw.isTest || !!options.awaitingPayment,
    counter: !!raw.counter,
    campusCategory: raw.counter ? 'Counter' : null,
    netId: blankToNull(raw.netId, 40)?.toLowerCase() ?? profile?.netId ?? null,
    notes: blankToNull(raw.notes, 2000),
    prearrival: !!raw.prearrival,
    placedOnline: !!options.placedOnline,
    // Hidden from every list until the card has gone through (schema.ts › awaitingPayment).
    awaitingPayment: !!options.awaitingPayment,
    ...(await shipHomeFields(s, raw, types)),
  });
  for (const line of supplyLines) await addLine(s, order.id, line);
  await syncInsuranceLine(s, order, extra);
  const saved = await recalcOrder(s, order.id);
  if (!options.awaitingPayment) await announceOrder(s, saved);
  return saved;
}

/** "Order received" (Salesforce's Order Request and Order Receipt emails, in one). */
export async function announceOrder(s: Scope, order: Order): Promise<void> {
  const [customer] = order.customerId ? await s.db.select({ email: customers.email, firstName: customers.firstName }).from(customers).where(and(s.where(customers, 'include'), eq(customers.id, order.customerId))).limit(1) : [];
  const lines = await activeLines(s, order.id);
  await deliver(s, { channel: 'email', to: customer?.email ?? null, orderId: order.id, ...templates.orderReceived(order.orderNumber, customer?.firstName ?? null, lines, order.totalCents) });
}

export type OrderEdit = OrderInput & { orderLocation?: string; warehouseNotes?: string; largeItems?: string; storageEffectiveDate?: string; deliveredOn?: string; itemsDiscardedOn?: string; currentBuilding?: string; currentRoom?: string; netId?: string };

export function updateOrder(ctx: BusinessContext, id: string, raw: OrderEdit): Promise<Order> {
  return withScope(ctx, P.ordersWrite, async (s) => {
    const before = await findOrder(s, id);
    const types = parseTypes(raw.types);
    const storageTermMonths = termOf(raw.storageTermMonths, types);
    const extra = types.includes('supplies') ? 0 : await insuranceExtraOf(s, raw.insuranceExtra);
    const storageEffectiveDate = optionalDay(raw.storageEffectiveDate, 'The storage start date');
    await updateRecord(s, orderEntity, id, {
      types,
      storageTermMonths,
      storageEffectiveDate,
      storageExpirationDate: storageExpiration(storageEffectiveDate, storageTermMonths),
      insuranceExtraCoverCents: extra,
      isTest: !!raw.isTest,
      counter: !!raw.counter,
      prearrival: !!raw.prearrival,
      campusCategory: raw.counter ? 'Counter' : before.campusCategory === 'Counter' ? null : before.campusCategory,
      orderLocation: blankToNull(raw.orderLocation, 50),
      warehouseNotes: optionalOneOf(raw.warehouseNotes, ORDER_WAREHOUSES, 'a warehouse'),
      largeItems: blankToNull(raw.largeItems, 250),
      deliveredOn: optionalDay(raw.deliveredOn, 'The delivered date'),
      itemsDiscardedOn: optionalDay(raw.itemsDiscardedOn, 'The discarded date'),
      currentBuilding: blankToNull(raw.currentBuilding, 80),
      currentRoom: blankToNull(raw.currentRoom, 20),
      netId: blankToNull(raw.netId, 40)?.toLowerCase() ?? null,
      notes: blankToNull(raw.notes, 2000),
      ...(await shipHomeFields(s, raw, types, before)),
    });
    if (extra !== before.insuranceExtraCoverCents) await syncInsuranceLine(s, before, extra);
    return recalcOrder(s, id);
  });
}

/** Where the whole order sits (crew and managers): warehouse and a free-text location. */
export async function setOrderLocation(s: Scope, order: Order, raw: { warehouseNotes?: string; orderLocation?: string }): Promise<void> {
  await updateRecord(s, orderEntity, order.id, { warehouseNotes: optionalOneOf(raw.warehouseNotes, ORDER_WAREHOUSES, 'a warehouse'), orderLocation: blankToNull(raw.orderLocation, 50) });
}

/**
 * Open → Activated → Closed, or Cancelled. Closing marks the order's items Delivered (as the
 * Salesforce flow did); cancelling cancels its open appointments (no fee).
 */
export function setOrderStatus(ctx: BusinessContext, id: string, rawStatus: string): Promise<Order> {
  return withScope(ctx, P.ordersWrite, async (s) => setOrderStatusInScope(s, await findOrder(s, id), oneOf(rawStatus, ORDER_STATUSES, 'a status')));
}

export async function setOrderStatusInScope(s: Scope, order: Order, status: OrderStatus): Promise<Order> {
  const { id } = order;
  if (order.status === status) return order;
  if (status === 'closed') {
    const items = await s.db.select({ id: brssArticles.id, status: brssArticles.status }).from(brssOrderArticles).innerJoin(brssArticles, eq(brssArticles.id, brssOrderArticles.articleId)).where(and(s.where(brssOrderArticles), eq(brssOrderArticles.orderId, id), isNull(brssArticles.archivedAt)));
    for (const item of items) if (item.status !== 'delivered' && item.status !== 'shipped') await updateRecord(s, articleEntity, item.id, { status: 'delivered' });
  }
  if (status === 'cancelled') {
    const open = await s.db.select({ id: brssAppointments.id }).from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.orderId, id), inArray(brssAppointments.status, ['unconfirmed', 'confirmed', 'truck_en_route'])));
    for (const visit of open) await updateRecord(s, appointmentEntity, visit.id, { status: 'cancelled', lockedAt: new Date() });
  }
  return updateRecord(s, orderEntity, id, { status });
}

export function addOrderLine(ctx: BusinessContext, orderId: string, raw: { productId?: string; description?: string; price?: string; quantity?: string }) {
  return withScope(ctx, P.ordersWrite, async (s) => addManualLine(s, await findOrder(s, orderId), raw));
}

export function removeOrderLine(ctx: BusinessContext, orderId: string, lineId: string) {
  return withScope(ctx, P.ordersWrite, async (s) => removeLine(s, await findOrder(s, orderId), lineId));
}

/** Customer said "discard my items": stops reminders and charges; nothing else changes. */
export function markDiscarded(ctx: BusinessContext, orderId: string) {
  return withScope(ctx, P.ordersWrite, (s) => updateRecord(s, orderEntity, orderId, { itemsDiscardedOn: today() }));
}
