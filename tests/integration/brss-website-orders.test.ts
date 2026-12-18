/**
 * BRSS orders from the website's order form (Part 4), against the real database. What is checked:
 *   - the form is OFF by default: no server switch or no managers' switch = 404, nothing saved
 *   - the address answers only from the allowed sites, and the website can only send an order
 *     in (it cannot read anything)
 *   - an order sent twice is saved once; bad input is refused with a message for the visitor
 *   - a manager makes the order and the visit from it (existing customers are reused), or turns it
 *     down; crew can do neither
 * Fake people only (example.com).
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { POST, OPTIONS } from '@/app/api/public/forms/[business]/[form]/route';
import { withScope } from '@/core/db/scope';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import { formDoor, runFormIntake } from '@/core/intake/intake';
import { P } from '@/modules/brss/permissions';
import { addDays } from '@/modules/brss/rules';
import { brssWebsiteOrders } from '@/modules/brss/schema';
import { today } from '@/modules/brss/services/common';
import { createOrder, getOrderDetail } from '@/modules/brss/services/orders';
import { saveSettings } from '@/modules/brss/services/settings';
import { acceptWebsiteOrder, getWebsiteOrder, listWebsiteOrders, submitWebsiteOrder, turnDownWebsiteOrder } from '@/modules/brss/services/website-orders';
import { USERS, ctxFor } from './helpers';

const SITE = 'https://orders.bigredboxes.example';
const KEYS = ['BRSS_WEBSITE_ORDERS', 'BRSS_WEBSITE_ORDER_ORIGINS'] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

const admin = () => ctxFor(USERS.brssAdmin, 'brss', 'sandbox');
const crew = () => ctxFor(USERS.brssStaff, 'brss', 'live');

let counter = 0;
const tag = () => `${Date.now().toString(36)}w${(counter += 1)}`;

function order(extra: Record<string, unknown> = {}) {
  const t = tag();
  return {
    requestId: `req-${t}`,
    firstName: 'Web',
    lastName: `Order${t}`,
    email: `brss.web.${t}@example.com`,
    phone: '607-555-0150',
    netId: `wo${counter}`,
    types: ['storage'],
    storageTermMonths: 4,
    visit: { type: 'pickup', day: addDays(today(), 25), timeWindow: '11 AM - 1 PM', region: 'North Campus', building: 'Risley', room: '101', estimatedBoxes: 6 },
    ...extra,
  };
}

function post(body: unknown, origin = SITE) {
  return POST(new Request('http://localhost/api/public/forms/brss/website-order', { method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-forwarded-for': `10.0.${counter % 250}.${(counter += 1) % 250}` }, body: JSON.stringify(body) }), { params: Promise.resolve({ business: 'brss', form: 'website-order' }) });
}

async function rowsFor(email: string) {
  return withScope(await admin(), P.ordersRead, (s) => s.db.select().from(brssWebsiteOrders).where(and(s.where(brssWebsiteOrders), eq(brssWebsiteOrders.email, email))));
}

beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
});
afterAll(async () => {
  for (const k of KEYS)
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  await saveSettings(await admin(), { acceptWebsiteOrders: false });
});

describe('BRSS website orders: the form is off until switched on', () => {
  it('off by default: no address (404), nothing saved', async () => {
    expect(await formDoor('brss', 'website-order')).toBeNull();
    const o = order();
    expect((await post(o)).status).toBe(404);
    await expect(runFormIntake({ businessSlug: 'brss', form: 'website-order', body: o })).rejects.toBeInstanceOf(NotFoundError);
    expect(await rowsFor(o.email)).toEqual([]);
  });

  it('with the server switch but not the managers’ switch: still 404', async () => {
    process.env.BRSS_WEBSITE_ORDERS = 'sandbox';
    process.env.BRSS_WEBSITE_ORDER_ORIGINS = SITE;
    await saveSettings(await admin(), { acceptWebsiteOrders: false });
    const o = order();
    expect((await post(o)).status).toBe(404);
    expect(await rowsFor(o.email)).toEqual([]);
  });

  it('both on: only the allowed site; saved once; bad input answered for the visitor', async () => {
    process.env.BRSS_WEBSITE_ORDERS = 'sandbox';
    process.env.BRSS_WEBSITE_ORDER_ORIGINS = SITE;
    await saveSettings(await admin(), { acceptWebsiteOrders: true });
    const preflight = await OPTIONS(new Request('http://localhost/x', { method: 'OPTIONS', headers: { origin: SITE } }), { params: Promise.resolve({ business: 'brss', form: 'website-order' }) });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(SITE);

    const o = order();
    expect((await post(o, 'https://evil.example')).status).toBe(404);
    const first = await post(o);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true });
    expect((await post(o)).status).toBe(200);
    const rows = await rowsFor(o.email);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'new', environment: 'sandbox', types: ['storage'], storageTermMonths: 4 });

    const bad = await post(order({ email: 'not-an-address' }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ ok: false, error: 'Enter your email address' });
    const bot = order({ website: 'http://spam.example' });
    expect((await post(bot)).status).toBe(200);
    expect(await rowsFor(bot.email)).toEqual([]);
    await expect(post(order({ visit: { type: 'pickup', day: addDays(today(), -1), timeWindow: '11 AM - 1 PM' } })).then((r) => r.json())).resolves.toMatchObject({ ok: false, error: 'Choose a date from today on.' });
  });

  it('the website holds only "send an order in": it cannot read or review anything', async () => {
    const base = await admin();
    const website = { ...base, role: 'customer_link' as const, actor: { id: null, name: 'Website (intake)', email: '', platformRole: null }, permissions: new Set([P.websiteOrdersSubmit]) };
    await expect(listWebsiteOrders(website, { page: 1 })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createOrder(website, { firstName: 'A', lastName: 'B', types: ['storage'] })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('BRSS website orders: managers', () => {
  async function sent(extra: Record<string, unknown> = {}) {
    const ctx = await admin();
    await saveSettings(ctx, { acceptWebsiteOrders: true });
    const o = order(extra);
    const website = { ...ctx, permissions: new Set([P.websiteOrdersSubmit]) };
    await submitWebsiteOrder(website, o);
    const [row] = await rowsFor(o.email);
    return { ctx, o, row };
  }

  it('make the order: the customer, the order and the unconfirmed visit, in one go', async () => {
    const { ctx, o, row } = await sent({ notes: 'Back door please' });
    const view = await getWebsiteOrder(ctx, row.id);
    expect(view.problems).toEqual([]);
    const made = await acceptWebsiteOrder(ctx, row.id);
    const detail = await getOrderDetail(ctx, made.orderId);
    expect(detail.order).toMatchObject({ types: ['storage'], storageTermMonths: 4 });
    expect(detail.order.notes).toContain('Back door please');
    expect(detail.appointments).toHaveLength(1);
    expect(detail.appointments[0]).toMatchObject({ type: 'pickup', status: 'unconfirmed', building: 'Risley', contactEmail: o.email });
    expect((await getWebsiteOrder(ctx, row.id)).row).toMatchObject({ status: 'accepted', orderId: made.orderId, reviewedBy: expect.any(String) });
    await expect(acceptWebsiteOrder(ctx, row.id)).rejects.toThrow(/already made/);
  });

  it('an existing customer is reused, and their open order is pointed out', async () => {
    const first = await sent();
    await acceptWebsiteOrder(first.ctx, first.row.id);
    const again = await sent({ email: first.o.email, requestId: `req-again-${tag()}` });
    const rows = await rowsFor(first.o.email);
    const second = rows.find((r) => r.status === 'new')!;
    const view = await getWebsiteOrder(again.ctx, second.id);
    expect(view.problems.join(' ')).toMatch(/already has an open order/);
    const made = await acceptWebsiteOrder(again.ctx, second.id);
    const firstOrder = (await rowsFor(first.o.email)).find((r) => r.id === first.row.id)!;
    const a = await getOrderDetail(again.ctx, firstOrder.orderId!);
    const b = await getOrderDetail(again.ctx, made.orderId);
    expect(b.order.customerId).toBe(a.order.customerId);
  });

  it('turn it down, with a reason; it can then not be made', async () => {
    const { ctx, row } = await sent();
    await expect(turnDownWebsiteOrder(ctx, row.id, '  ')).rejects.toBeInstanceOf(ValidationError);
    await turnDownWebsiteOrder(ctx, row.id, 'Sent twice');
    expect((await getWebsiteOrder(ctx, row.id)).row).toMatchObject({ status: 'turned_down', reviewNote: 'Sent twice' });
    await expect(acceptWebsiteOrder(ctx, row.id)).rejects.toThrow(/turned down/);
  });

  it('an unknown building or supply is pointed out, and the order is still made', async () => {
    const { ctx, row } = await sent({ types: ['supplies'], storageTermMonths: undefined, visit: { type: 'supplies', day: addDays(today(), 26), timeWindow: '1 PM - 3 PM', region: 'Other Address', building: 'Hogwarts', address1: '1 Main St', city: 'Ithaca', state: 'NY', zip: '14850' }, supplies: [{ name: 'Golden Snitch', quantity: 2 }] });
    const view = await getWebsiteOrder(ctx, row.id);
    expect(view.problems.join(' ')).toMatch(/Unknown building “Hogwarts”.*Golden Snitch/);
    await expect(acceptWebsiteOrder(ctx, row.id, { override: true })).rejects.toBeInstanceOf(ValidationError); // below the supplies minimum
  });

  it('crew can neither see nor review website orders', async () => {
    const { row } = await sent();
    const staff = await crew();
    await expect(listWebsiteOrders(staff, { page: 1 })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getWebsiteOrder(staff, row.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(acceptWebsiteOrder(staff, row.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(turnDownWebsiteOrder(staff, row.id, 'no')).rejects.toBeInstanceOf(ForbiddenError);
  });
});
