/**
 * Orders from the website's order form (docs/brss/website-orders.md). Switched off until the
 * managers approve it: the server's switch BRSS_WEBSITE_ORDERS ("sandbox" or "live": where they
 * are saved) and Settings › "Take orders from the website" must both be on.
 *
 * The form only SENDS an order: it is saved in Website orders, and nothing is booked, charged or
 * emailed. A manager reads it, then makes the order (and the visit asked for) from it, or turns
 * it down. Everything the website sends is checked here again; the browser's checks are only for
 * the visitor's convenience.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { customers } from '@/core/db/schema/tenant';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { createRecord, updateRecord } from '@/core/records/records';
import { authorize } from '@/core/rbac/permissions';
import type { BusinessContext, Environment } from '@/core/tenancy/context';
import { ALL_BUILDINGS, APPOINTMENT_TYPES, ORDER_TYPES, REGIONS, TIME_WINDOWS } from '../constants';
import { websiteOrderEntity } from '../entities';
import { P } from '../permissions';
import { brssOrders, brssWebsiteOrders, type WebsiteOrderStatus } from '../schema';
import { createAppointmentInScope } from './appointments';
import { loadCatalog } from './catalog';
import { PAGE_SIZE, today } from './common';
import { createOrderInScope } from './orders';
import { loadSettings } from './settings';

// ---- the door -----------------------------------------------------------------------------------

/** Where website orders are saved, from the server's switch; null = the form is off (404). */
export function websiteOrdersEnvironment(env: NodeJS.ProcessEnv = process.env): Environment | null {
  const value = env.BRSS_WEBSITE_ORDERS?.trim();
  return value === 'live' || value === 'sandbox' ? value : null;
}

/** The site addresses allowed to post the form, e.g. "https://www.example.com". */
export function websiteOrderOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.BRSS_WEBSITE_ORDER_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
}

// ---- what the website sends --------------------------------------------------------------------

const text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters`);
const optional = (max: number) => text(max).optional().transform((v) => (v ? v : undefined));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The form's fields (JSON). Documented for the website in docs/brss/website-orders.md. */
export const websiteOrderInput = z.object({
  requestId: text(100).min(8, 'The request id is missing'),
  firstName: text(80).min(1, 'Enter your first name'),
  lastName: text(80).min(1, 'Enter your last name'),
  email: text(200).regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Enter your email address'),
  phone: optional(40),
  netId: optional(40),
  classYear: optional(10),
  referrer: optional(60),
  types: z.array(z.enum(ORDER_TYPES as [string, ...string[]])).min(1, 'Choose what the order is for').max(5),
  storageTermMonths: z.number().int().min(1).max(24).optional(),
  insuranceExtraDollars: z.number().min(0).max(100_000).optional(),
  shipHome: z
    .object({ name: optional(120), address1: optional(200), address2: optional(200), city: optional(100), state: optional(40), zip: optional(10), phone: optional(40) })
    .optional(),
  visit: z
    .object({
      type: z.enum(APPOINTMENT_TYPES as [string, ...string[]]),
      day: text(10).regex(DAY, 'Choose the date of the visit'),
      timeWindow: z.enum(TIME_WINDOWS as unknown as [string, ...string[]]),
      region: optional(60),
      building: optional(100),
      room: optional(40),
      address1: optional(200),
      address2: optional(200),
      city: optional(100),
      state: optional(40),
      zip: optional(10),
      estimatedBoxes: z.number().int().min(0).max(500).optional(),
      estimatedNonBoxed: z.number().int().min(0).max(500).optional(),
      notes: optional(255),
    })
    .optional(),
  supplies: z.array(z.object({ name: text(120).min(1), quantity: z.number().int().min(1).max(500) })).max(40).default([]),
  notes: optional(2000),
});

export type WebsiteOrderInput = z.input<typeof websiteOrderInput>;

/** The public intake brss.website-order: saves what the form sent, once per request id. */
export async function submitWebsiteOrder(ctx: BusinessContext, raw: unknown): Promise<void> {
  const parsed = websiteOrderInput.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const o = parsed.data;
  if (o.types.includes('supplies') && o.types.length > 1) throw new ValidationError('Supplies are their own order.');
  if (o.visit && o.visit.day < today()) throw new ValidationError('Choose a date from today on.');
  await withScope(ctx, P.websiteOrdersSubmit, async (s) => {
    // The managers' switch: off, the form does not exist (the route answers 404).
    if (!(await loadSettings(s)).acceptWebsiteOrders) throw new NotFoundError();
    await takeLock(s, `brss-website-order:${o.requestId}`);
    const [seen] = await s.db.select({ id: brssWebsiteOrders.id }).from(brssWebsiteOrders).where(and(s.where(brssWebsiteOrders, 'include'), eq(brssWebsiteOrders.requestKey, o.requestId))).limit(1);
    if (seen) return;
    await createRecord(s, websiteOrderEntity, {
      requestKey: o.requestId,
      status: 'new',
      receivedAt: new Date(),
      firstName: o.firstName,
      lastName: o.lastName,
      email: o.email.toLowerCase(),
      phone: o.phone ?? null,
      netId: o.netId?.toLowerCase() ?? null,
      classYear: o.classYear ?? null,
      referrer: o.referrer ?? null,
      types: o.types as never,
      storageTermMonths: o.storageTermMonths ?? null,
      insuranceExtraCents: o.insuranceExtraDollars != null ? Math.round(o.insuranceExtraDollars * 100) : null,
      shipHome: o.shipHome ?? null,
      visit: o.visit ?? null,
      supplies: o.supplies,
      notes: o.notes ?? null,
      orderId: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
    });
  });
}

// ---- what managers see and do ------------------------------------------------------------------

type WebsiteOrder = typeof brssWebsiteOrders.$inferSelect;

export const WEBSITE_ORDER_FILTERS: Record<string, { label: string; statuses: WebsiteOrderStatus[] | null }> = {
  new: { label: 'Waiting', statuses: ['new'] },
  accepted: { label: 'Made into orders', statuses: ['accepted'] },
  turned_down: { label: 'Turned down', statuses: ['turned_down'] },
  all: { label: 'All', statuses: null },
};

export function listWebsiteOrders(ctx: BusinessContext, input: { page: number; filter?: string }) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const filter = WEBSITE_ORDER_FILTERS[input.filter ?? 'new'] ?? WEBSITE_ORDER_FILTERS.new;
    const where = and(s.where(brssWebsiteOrders), filter.statuses ? inArray(brssWebsiteOrders.status, filter.statuses) : undefined);
    const rows = await s.db.select().from(brssWebsiteOrders).where(where).orderBy(desc(brssWebsiteOrders.receivedAt)).limit(PAGE_SIZE).offset((input.page - 1) * PAGE_SIZE);
    const total = await s.db.$count(brssWebsiteOrders, where);
    const waiting = await s.db.$count(brssWebsiteOrders, and(s.where(brssWebsiteOrders), eq(brssWebsiteOrders.status, 'new')));
    return { rows, total, waiting };
  });
}

/** Whether the form is switched on here (for the page's banner). */
export function websiteOrdersState(ctx: BusinessContext) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const environment = websiteOrdersEnvironment();
    return { setting: (await loadSettings(s)).acceptWebsiteOrders, server: environment, here: environment === ctx.environment, origins: websiteOrderOrigins() };
  });
}

async function findWebsiteOrder(s: Scope, id: string): Promise<WebsiteOrder> {
  const [row] = await s.db.select().from(brssWebsiteOrders).where(and(s.where(brssWebsiteOrders), eq(brssWebsiteOrders.id, id))).limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

/** Things a manager should look at before making the order. */
async function problemsOf(s: Scope, row: WebsiteOrder): Promise<{ problems: string[]; customerId: string | null; openOrders: { id: string; orderNumber: string }[] }> {
  const problems: string[] = [];
  const [customer] = await s.db.select({ id: customers.id }).from(customers).where(and(s.where(customers), eq(sql`lower(${customers.email})`, row.email.toLowerCase()))).limit(1);
  const openOrders = customer
    ? await s.db.select({ id: brssOrders.id, orderNumber: brssOrders.orderNumber }).from(brssOrders).where(and(s.where(brssOrders), eq(brssOrders.customerId, customer.id), inArray(brssOrders.status, ['open', 'activated']))).limit(10)
    : [];
  if (openOrders.length) problems.push(`This customer already has ${openOrders.length === 1 ? 'an open order' : `${openOrders.length} open orders`}: check it is not the same order twice.`);
  const v = row.visit;
  if (v) {
    if (v.day < today()) problems.push('The visit date asked for has passed: choose a new date on the order.');
    if (v.region && !(REGIONS as readonly string[]).includes(v.region)) problems.push(`Unknown area “${v.region}”.`);
    if (v.building && !ALL_BUILDINGS.includes(v.building)) problems.push(`Unknown building “${v.building}”: the visit is booked with the address only.`);
  }
  if (row.types.includes('storage') && !row.storageTermMonths) problems.push('No storage term: the order gets the default term.');
  if (row.supplies.length) {
    const catalog = await loadCatalog(s);
    for (const item of row.supplies) if (!catalog.products.some((p) => p.family === 'Supplies' && p.isActive && p.name.toLowerCase() === item.name.toLowerCase())) problems.push(`“${item.name}” is not on the price list: add it by hand.`);
  }
  return { problems, customerId: customer?.id ?? null, openOrders };
}

export function getWebsiteOrder(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const row = await findWebsiteOrder(s, id);
    return { row, ...(row.status === 'new' ? await problemsOf(s, row) : { problems: [], customerId: null, openOrders: [] }) };
  });
}

/**
 * Makes the order from a website order, with the visit asked for (booked as "unconfirmed", the
 * date rules checked unless the manager books anyway). One transaction: all or nothing.
 */
export function acceptWebsiteOrder(ctx: BusinessContext, id: string, input: { override?: boolean } = {}): Promise<{ orderId: string; note: string | null }> {
  return withScope(ctx, P.ordersWrite, async (s) => {
    await takeLock(s, `brss-website-order:${id}`);
    const row = await findWebsiteOrder(s, id);
    if (row.status !== 'new') throw new ValidationError(row.status === 'accepted' ? 'An order was already made from it.' : 'It was turned down.');
    const { customerId } = await problemsOf(s, row);
    const catalog = await loadCatalog(s);
    const skipped: string[] = [];
    const supplies = row.supplies.flatMap((item) => {
      const product = catalog.products.find((p) => p.family === 'Supplies' && p.isActive && p.name.toLowerCase() === item.name.toLowerCase());
      if (!product) skipped.push(`${item.quantity} × ${item.name}`);
      return product ? [{ productId: product.id, quantity: item.quantity }] : [];
    });
    const ship = row.shipHome ?? {};
    const order = await createOrderInScope(s, {
      ...(customerId ? { customerId } : { firstName: row.firstName, lastName: row.lastName, email: row.email, phone: row.phone ?? undefined, netId: row.netId ?? undefined, classYear: row.classYear ?? undefined, referrer: row.referrer ?? undefined }),
      types: row.types,
      storageTermMonths: row.storageTermMonths != null ? String(row.storageTermMonths) : undefined,
      insuranceExtra: row.insuranceExtraCents ? (row.insuranceExtraCents / 100).toFixed(2) : undefined,
      shipHomeName: ship.name,
      shipHomeAddress1: ship.address1,
      shipHomeAddress2: ship.address2,
      shipHomeCity: ship.city,
      shipHomeState: ship.state,
      shipHomeZip: ship.zip,
      shipHomePhone: ship.phone,
      netId: row.netId ?? undefined,
      notes: [row.notes, 'Sent from the website order form.'].filter(Boolean).join('\n\n'),
      supplies,
    });
    const v = row.visit;
    if (v) {
      authorize(s.ctx, P.appointmentsManage);
      const building = v.building && ALL_BUILDINGS.includes(v.building) ? v.building : undefined;
      await createAppointmentInScope(s, order, {
        type: v.type,
        day: v.day,
        timeWindow: v.timeWindow,
        region: v.region,
        building,
        room: v.room,
        address1: v.address1 ?? (v.building && !building ? v.building : undefined),
        address2: v.address2,
        city: v.city,
        state: v.state,
        zip: v.zip,
        contactName: `${row.firstName} ${row.lastName}`,
        contactEmail: row.email,
        contactPhone: row.phone ?? undefined,
        estimatedBoxes: v.estimatedBoxes != null ? String(v.estimatedBoxes) : undefined,
        estimatedNonBoxed: v.estimatedNonBoxed != null ? String(v.estimatedNonBoxed) : undefined,
        notes: v.notes,
        bookedOnline: true,
        override: !!input.override,
      });
    }
    const note = skipped.length ? `Not on the price list, add by hand: ${skipped.join(', ')}.` : null;
    await updateRecord(s, websiteOrderEntity, row.id, { status: 'accepted', orderId: order.id, reviewedBy: ctx.actor.name, reviewedAt: new Date(), reviewNote: note });
    return { orderId: order.id, note };
  });
}

/** Turns a website order down (nothing is emailed: call or email the customer). */
export function turnDownWebsiteOrder(ctx: BusinessContext, id: string, reason: string): Promise<void> {
  return withScope(ctx, P.ordersWrite, async (s) => {
    await takeLock(s, `brss-website-order:${id}`);
    const row = await findWebsiteOrder(s, id);
    if (row.status !== 'new') throw new ValidationError('It is no longer waiting.');
    const note = reason.trim().slice(0, 500);
    if (!note) throw new ValidationError('Say why, for the record.');
    await updateRecord(s, websiteOrderEntity, row.id, { status: 'turned_down', reviewedBy: ctx.actor.name, reviewedAt: new Date(), reviewNote: note });
  });
}
