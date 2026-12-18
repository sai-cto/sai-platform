/**
 * The two shops (src/core/sites/shop-site.ts, _shared/storefront): what a visitor does on the
 * website is what the manager then sees in the console, in test mode, and nothing else is reachable.
 */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { handleShopRequest } from '@/core/sites/shop-site';
import { withScope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import type { BusinessContext } from '@/core/tenancy/context';
import { answerMessage, countOpenMessages, listMessages } from '@/modules/_shared/storefront/messages';
import { messageEntity as brmMessage } from '@/modules/brm/entities';
import { P as BP } from '@/modules/brm/permissions';
import { brmMessages, brmOrders, brmPackages } from '@/modules/brm/schema';
import { scanLabel } from '@/modules/brm/services/desk';
import { P as CP } from '@/modules/cbb/permissions';
import { cbbOrders, cbbRentals } from '@/modules/cbb/schema';
import { bedsOfCustomer } from '@/modules/cbb/services/beds';
import { USERS, ctxFor } from './helpers';

const ORIGIN = { cbb: 'https://beds.example.com', brm: 'https://mail.example.com' };
type Site = keyof typeof ORIGIN;
let ryan: Record<Site, BusinessContext>;

/** A visitor's browser: keeps the cart cookie. */
function visitor(site: Site, address = '203.0.113.10') {
  let cookie = '';
  const send = async (path: string, init: RequestInit = {}) => {
    const url = new URL(path, ORIGIN[site]);
    const request = new Request(url, { ...init, headers: { cookie, 'x-forwarded-for': address, ...(init.method === 'POST' ? { origin: ORIGIN[site] } : {}), ...(init.headers as Record<string, string>) } });
    const response = await handleShopRequest(request, site, url.pathname.split('/').filter(Boolean).map(decodeURIComponent));
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return response;
  };
  const post = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) => send(path, { method: 'POST', body: new URLSearchParams(fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers } });
  const add = (body: unknown) => send('/cart/add.js', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const text = async (path: string) => (await send(path)).text();
  return { send, post, add, text };
}
const checkoutId = (page: string) => /name="checkoutId" value="([^"]+)"/.exec(page)![1];
const BUYER = { email: 'New.Student@example.com', firstName: 'Nova', lastName: 'Sample', phone: '(607) 555-0142' };
const HOME = { address1: '312 Mews Hall', address2: '', city: 'Ithaca', province: 'NY', zip: '14853' };
const FORM = { 'Package size': 'Medium — 18″ × 18″ × 18″ or smaller', Carrier: 'UPS', 'Tracking number': '1Z 999 AA1 01 9999 0001', 'Dorm / building': 'Balch', 'Room number': '212', 'Waiver agreed': 'Yes' };

beforeAll(async () => {
  vi.stubEnv('SHOP_SITES', `cbb=${ORIGIN.cbb},brm=${ORIGIN.brm}`);
  ryan = { cbb: await ctxFor(USERS.cbbAdmin, 'cbb', 'sandbox'), brm: await ctxFor(USERS.brmAdmin, 'brm', 'sandbox') };
});

describe('ordering a bed', () => {
  test('from the home page’s form to a bed on Ryan’s list, once', async () => {
    const v = visitor('cbb');
    expect((await v.add({ items: [{ id: 42768534929498, quantity: 1 }] })).status).toBe(200);
    expect(await v.text('/cart')).toContain('$395.00');
    const page = await v.text('/checkout');
    const fields = { ...BUYER, ...HOME, checkoutId: checkoutId(page) };
    const placed = await v.post('/checkout', fields);
    expect(placed.status).toBe(303);
    const thanks = placed.headers.get('location')!;
    expect(await v.text(thanks)).toContain('Thank you, Nova');
    expect((await v.send('/checkout')).headers.get('location')).toBe('/cart');

    const [order] = await withScope(ryan.cbb, CP.moneyRead, (s) => s.db.select().from(cbbOrders).where(and(s.where(cbbOrders), eq(cbbOrders.id, thanks.split('/').pop()!))));
    expect(order).toMatchObject({ readFrom: 'website', totalCents: 39500, financialStatus: 'paid', buyerEmail: 'new.student@example.com' });
    expect(order.orderNumber).toMatch(/^W\d{4}$/);
    const beds = await withScope(ryan.cbb, CP.rentalsRead, (s) => bedsOfCustomer(s, order.customerId!));
    expect(beds.map((b) => b.rental)).toMatchObject([{ size: 'full', building: 'Mews Hall', room: '312', studentName: 'Nova Sample', stage: 'to_deliver' }]);

    // Back, and "Place order" pressed again with the same cart: the same order.
    await v.add({ items: [{ id: 42768534929498, quantity: 1 }] });
    expect((await v.post('/checkout', fields)).headers.get('location')).toBe(thanks);
  });

  test('the product page works without scripts, and an old page changes nothing', async () => {
    const v = visitor('cbb', '203.0.113.13');
    const added = await v.post('/cart/add', { id: '42768534929498', option0: "Fall Term '26", option1: 'Mid Size (46" X 80" X 10")', option2: 'Sheets ($0.00)', quantity: '1' });
    expect(added.headers.get('location')).toBe('/cart');
    const page = await v.text('/cart');
    expect(page).toContain('$245.00');
    const old = /name="cart" value="([^"]+)"/.exec(page)![1];
    await v.add({ items: [{ id: 42768534929498 }] });
    await v.post('/cart/change', { cart: old, line: '0', quantity: '0' });
    expect(await v.text('/cart')).toContain('$640.00');
    expect((await v.post('/cart/add', { id: '1' })).status).toBe(422);
  });

  test('a checkout page opened earlier, with another bed added since, is another order', async () => {
    const v = visitor('cbb', '203.0.113.14');
    await v.add({ items: [{ id: 42768534929498 }] });
    const fields = { ...BUYER, ...HOME, checkoutId: checkoutId(await v.text('/checkout')) };
    const first = (await v.post('/checkout', fields)).headers.get('location');
    await v.add({ items: [{ id: 42975662047322 }] });
    const second = (await v.post('/checkout', fields)).headers.get('location');
    expect(second).toMatch(/^\/orders\//);
    expect(second).not.toBe(first);
  });

  test('a returning customer is recognised, and nothing is ever saved in Live', async () => {
    const live = await ctxFor(USERS.cbbAdmin, 'cbb');
    const count = () => withScope(live, CP.rentalsRead, (s) => s.db.$count(cbbRentals, s.where(cbbRentals)));
    const before = await count();
    const v = visitor('cbb', '203.0.113.11');
    await v.add({ items: [{ id: 42975662047322, quantity: 2 }] });
    const placed = await v.post('/checkout', { ...BUYER, ...HOME, checkoutId: checkoutId(await v.text('/checkout')) });
    expect(placed.status).toBe(303);
    const people = await withScope(ryan.cbb, 'customers.read', (s) => s.db.select().from(customers).where(and(s.where(customers), eq(customers.email, 'new.student@example.com'))));
    expect(people).toHaveLength(1);
    expect(await withScope(ryan.cbb, CP.rentalsRead, (s) => bedsOfCustomer(s, people[0].id))).toHaveLength(5);
    expect(await count()).toBe(before);
  });

  test('what is missing is said in words, and what was typed stays', async () => {
    const v = visitor('cbb', '203.0.113.12');
    await v.add({ items: [{ id: 42768534929498 }] });
    const refused = await v.post('/checkout', { ...BUYER, ...HOME, zip: 'nope', firstName: '"><script>alert(1)</script>', checkoutId: crypto.randomUUID() });
    const page = await refused.text();
    expect(refused.status).toBe(422);
    expect(page).toContain('Enter a ZIP code.');
    expect(page).toContain('value="312 Mews Hall"');
    expect(page).not.toContain('<script>alert');
  });
});

describe('ordering a delivery', () => {
  let thanks: string;
  test('the package waits for its box, and the desk finds it by the label', async () => {
    const v = visitor('brm');
    expect((await v.add({ id: 53108323483962, quantity: 1, properties: FORM })).status).toBe(200);
    const page = await v.text('/checkout');
    expect(page).toContain('1Z 999 AA1 01 9999 0001');
    expect(page).not.toContain('name="address1"');
    thanks = (await v.post('/checkout', { ...BUYER, checkoutId: checkoutId(page) })).headers.get('location')!;
    const packages = await withScope(ryan.brm, BP.packagesRead, (s) => s.db.select().from(brmPackages).where(and(s.where(brmPackages), eq(brmPackages.orderId, thanks.split('/').pop()!))));
    expect(packages).toMatchObject([{ status: 'expected', paidSize: 'medium', priceCents: 1000, carrier: 'UPS', trackingKey: '1Z999AA10199990001', building: 'Balch Hall', room: '212', recipient: 'Nova Sample' }]);
    expect(await scanLabel(ryan.brm, '1Z999AA10199990001')).toMatchObject({ kind: 'expected', packages: [{ id: packages[0].id }] });
  });

  test('the buyer finds the order again with its number and email, and nobody else does', async () => {
    const [order] = await withScope(ryan.brm, BP.moneyRead, (s) => s.db.select().from(brmOrders).where(and(s.where(brmOrders), eq(brmOrders.id, thanks.split('/').pop()!))));
    const v = visitor('brm', '203.0.113.20');
    expect((await v.post('/account', { email: 'new.student@example.com', number: `#${order.orderNumber.toLowerCase()}` })).headers.get('location')).toBe(thanks);
    expect((await v.post('/account', { email: 'someone.else@example.com', number: order.orderNumber })).status).toBe(404);
    // An order id from the other shop, a made-up one, and one that came from Shopify.
    const [shopify] = await withScope(ryan.brm, BP.moneyRead, (s) => s.db.select().from(brmOrders).where(and(s.where(brmOrders), eq(brmOrders.readFrom, 'shopify'))).limit(1));
    for (const path of [`/orders/${shopify.id}`, `/orders/${crypto.randomUUID()}`, '/orders/1']) expect((await v.send(path)).status, path).toBe(404);
    expect((await visitor('cbb').send(thanks)).status).toBe(404);
  });

  test('tracking numbers are required on the full service', async () => {
    const v = visitor('brm', '203.0.113.21');
    const refused = await v.add({ id: 52950450733370, properties: {} });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ description: expect.stringContaining('Tracking Number') });
  });
});

test('guessing order numbers with somebody’s email stops after a few tries, from any address', async () => {
  const answers = [];
  for (let i = 0; i < 7; i++) answers.push((await visitor('brm', `198.51.100.${i}`).post('/account', { email: 'guessed@example.com', number: `W100${i}` })).status);
  expect(answers).toEqual([404, 404, 404, 404, 404, 429, 429]);
});

test('a body far too long is refused', async () => {
  expect((await visitor('cbb', '203.0.113.50').post('/contact', { form_type: 'contact', 'contact[email]': 'q@example.com', 'contact[body]': 'x'.repeat(60_000) })).status).toBe(400);
});

describe('writing to the business', () => {
  test('a question is on Ryan’s list until it is answered; signing up twice is one sign-up', async () => {
    const before = await withScope(ryan.brm, 'customers.read', (s) => countOpenMessages(s, brmMessages));
    const v = visitor('brm', '203.0.113.30');
    const sent = await v.post('/contact', { form_type: 'contact', 'contact[name]': 'Quinn Example', 'contact[email]': 'quinn@example.com', 'contact[body]': 'Do you deliver on Sundays?' });
    expect(sent.headers.get('location')).toBe('/pages/contact?sent=1');
    for (let i = 0; i < 2; i++) await v.post('/contact', { form_type: 'customer', 'contact[email]': 'Quinn@example.com' });
    const [mine] = await withScope(ryan.brm, 'customers.read', (s) => listMessages(s, brmMessages, 'open'));
    expect(mine).toMatchObject({ name: 'Quinn Example', body: 'Do you deliver on Sundays?' });
    expect((await withScope(ryan.brm, 'customers.read', (s) => listMessages(s, brmMessages, 'subscribers'))).filter((m) => m.email === 'quinn@example.com')).toHaveLength(1);
    await answerMessage(ryan.brm, brmMessage, mine.id);
    expect(await withScope(ryan.brm, 'customers.read', (s) => countOpenMessages(s, brmMessages))).toBe(before);
  });
  test('an empty question is refused, and a flood is stopped', async () => {
    const v = visitor('cbb', '203.0.113.31');
    const answers = [];
    for (let i = 0; i < 8; i++) answers.push(await (await v.post('/contact', { form_type: 'contact', 'contact[email]': 'q@example.com' })).text());
    expect(answers[0]).toContain('Write your question first.');
    expect(answers[7]).toContain('Too many tries');
  });
});

describe('the door', () => {
  test('only configured shops exist, other websites cannot post, and pages may not be framed or cached', async () => {
    const v = visitor('cbb', '203.0.113.40');
    expect((await v.post('/contact', { form_type: 'contact' }, { origin: 'https://elsewhere.example.com' })).status).toBe(403);
    const home = await v.send('/');
    expect(home.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(home.headers.get('cache-control')).toBe('no-store');
    expect((await handleShopRequest(new Request('https://x.example.com/'), 'hhmc', [])).status).toBe(404);
    for (const path of ['/products/nope', '/admin', '/console', '/cart/nope']) expect((await v.send(path)).status, path).toBe(404);
  });
  test('every page opens', async () => {
    for (const site of ['cbb', 'brm'] as const) for (const path of ['/', '/collections/all', '/pages/contact', '/policies/privacy-policy', '/cart', '/account', '/search?q=bed', '/robots.txt', site === 'cbb' ? '/products/cornell-bigger-bed' : '/products/same-day-package-delivery']) expect((await visitor(site).send(path)).status, site + path).toBe(200);
  });
});
