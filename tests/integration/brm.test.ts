/**
 * Big Red Mailroom (src/modules/brm): Shopify's orders become packages to expect, boxes are matched
 * and checked in, and every delivery is proven. Made-up people only; Shopify is a pretend one.
 */
import { eq, and } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { withScope } from '@/core/db/scope';
import { listAccessibleBusinesses, type BusinessContext } from '@/core/tenancy/context';
import { addDays } from '@/modules/_shared/shop/days';
import { checkTotals, importFile, recentSyncs, syncInScope, syncNow } from '@/modules/_shared/shop/sync';
import { brmModule } from '@/modules/brm/manifest';
import { P } from '@/modules/brm/permissions';
import { brmOrders, brmPackages } from '@/modules/brm/schema';
import { scanLabel } from '@/modules/brm/services/desk';
import { staffExports } from '@/modules/brm/services/exports';
import { activePackages, addNote, attemptsOf, correctPackage, countFilters, getPackage, listPackages, moveDueDay, notesFor, recordEarlier, settleExtra, todayIn, updateDetails } from '@/modules/brm/services/packages';
import { checkIn, holdPackage, matchHeld } from '@/modules/brm/services/receive';
import { PACKAGE_PHOTO, couldNotDeliver, deliver, finishRun, getRun, openRuns, recentRuns, startRun } from '@/modules/brm/services/route';
import { searchBrm } from '@/modules/brm/services/search';
import { shop } from '@/modules/brm/services/shopify';
import { photosOf } from '@/modules/_shared/kit/photos';
import { addMember } from '@/core/people/memberships';
import { ctxFor, userId, USERS } from './helpers';

let manager: BusinessContext;
let runner: BusinessContext;
let today: string;

const m = (amount: number) => ({ shopMoney: { amount: amount.toFixed(2) } });
type Pack = { tracking?: string; dorm?: string; room?: string; size?: string; price?: number; gone?: boolean };
type Order = { number: string; packs: Pack[]; placed?: Date; financial?: string; refunded?: number; fulfilled?: Date; risk?: string };
/** One order the way Shopify's API describes it. */
const node = (o: Order, updated: Date) => ({
  id: `gid://shopify/Order/${o.number}`, legacyResourceId: o.number, name: `#${o.number}`, email: 'parent@example.com', phone: null, test: false, note: null, tags: [], createdAt: (o.placed ?? new Date()).toISOString(), updatedAt: updated.toISOString(), cancelledAt: null,
  displayFinancialStatus: o.financial ?? 'PAID', displayFulfillmentStatus: o.fulfilled ? 'FULFILLED' : 'UNFULFILLED', totalPriceSet: m(o.packs.reduce((n, p) => n + (p.price ?? 10), 0)), totalRefundedSet: m(o.refunded ?? 0), totalDiscountsSet: m(0), totalShippingPriceSet: m(0), totalTaxSet: m(0),
  customer: { legacyResourceId: '555001', firstName: 'Pat', lastName: 'Example', note: null, defaultEmailAddress: { emailAddress: 'parent@example.com' }, defaultPhoneNumber: { phoneNumber: '+16075550123' } },
  billingAddress: null, shippingAddress: null, shippingLine: null, risk: { assessments: [{ riskLevel: o.risk ?? 'LOW' }] }, fulfillments: o.fulfilled ? [{ createdAt: o.fulfilled.toISOString() }] : [],
  lineItems: { pageInfo: { hasNextPage: false }, nodes: o.packs.map((p, i) => ({ id: `gid://shopify/LineItem/${o.number}${i}`, title: 'Same Day Package Delivery', variantTitle: p.size ?? 'Medium', quantity: 1, currentQuantity: p.gone ? 0 : 1, originalTotalSet: m(p.price ?? 10), discountAllocations: [], customAttributes: [{ key: 'Carrier', value: 'UPS' }, { key: 'Tracking number', value: p.tracking ?? '' }, { key: 'Dorm / building', value: p.dorm ?? 'Mews Hall' }, { key: 'Room number', value: p.room ?? '312' }] })) },
});
const asked: string[] = [];
/** A pretend store that answers every question with these orders. */
const store = (...orders: Order[]) =>
  (async (url: string, init: RequestInit) => {
    const reply = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
    const { query } = JSON.parse(String(init.body)) as { query: string };
    asked.push(query);
    expect(url).toContain('3f1gf6-9c.myshopify.com');
    const info = { hasNextPage: false, endCursor: null };
    if (query.startsWith('query Customers')) return reply({ customers: { pageInfo: info, nodes: [] } });
    if (query.startsWith('query Counts')) return reply({ customersCount: { count: 1 }, currentAppInstallation: { accessScopes: [{ handle: 'read_all_orders' }] } });
    return reply({ orders: { pageInfo: info, nodes: orders.map((o) => node(o, new Date())) } });
  }) as unknown as typeof fetch;
const connect = () => vi.stubEnv('BRM_SHOPIFY_ADMIN_TOKEN', 'example-not-real');
const read = (...orders: Order[]) => {
  connect();
  return syncNow(manager, shop, store(...orders));
};
const packagesOf = (orderNumber: string) => withScope(manager, P.packagesRead, (s) => s.db.select().from(brmPackages).where(and(s.where(brmPackages), eq(brmPackages.orderNumber, orderNumber))).orderBy(brmPackages.ordinal));
const now = (id: string) => withScope(manager, P.packagesRead, (s) => getPackage(s, id));
const PHOTO = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), type: 'image/jpeg', extension: 'jpg' };
/** A morning: before every cutoff, so what arrives is due the same day. */
const morning = () => new Date(`${today}T14:00:00Z`);

beforeAll(async () => {
  manager = await ctxFor(USERS.brmAdmin, 'brm');
  await addMember(manager, { name: 'Robin Runner', email: 'brm.runner@sai.example', role: 'business_staff' });
  runner = await ctxFor('brm.runner@sai.example', 'brm');
  today = await withScope(manager, P.packagesRead, async (s) => todayIn(s));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('orders become packages to expect', () => {
  const first: Order = { number: '9001', packs: [{ tracking: '1Z 999 AA1 01 0000 0001' }, { tracking: '1Z999AA10100000002', dorm: 'Donlon', room: 'Rm 555', size: 'Small', price: 8 }], placed: new Date(Date.now() - 3 * 3_600_000) };
  test('two lines are two packages, with dorm, room and number from the product page', async () => {
    expect(await read(first)).toMatchObject({ read: 1, changed: 1 });
    const rows = await packagesOf('9001');
    expect(rows.map((p) => [p.trackingKey, p.building, p.room, p.paidSize, p.status])).toEqual([['1Z999AA10100000001', 'Mews Hall', '312', 'medium', 'expected'], ['1Z999AA10100000002', 'Mary Donlon Hall', '555', 'small', 'expected']]);
    expect(asked.every((q) => q.startsWith('query '))).toBe(true);
  });
  test('reading it again changes nothing', async () => {
    expect(await read(first)).toMatchObject({ read: 1, changed: 0 });
    expect(await packagesOf('9001')).toHaveLength(2);
  });
  test('fulfilled in Shopify is delivered, on Shopify’s day', async () => {
    const day = new Date('2026-09-10T22:00:00Z');
    await read({ number: '9002', packs: [{}], placed: new Date('2026-09-10T15:00:00Z'), fulfilled: day });
    expect((await packagesOf('9002'))[0]).toMatchObject({ status: 'delivered', deliveredAt: day, recordedLater: true });
  });
  test('refunded before it arrived: off the list, money counted', async () => {
    await read({ number: '9003', packs: [{ tracking: 'TBA900000000003' }] });
    await read({ number: '9003', packs: [{ tracking: 'TBA900000000003', gone: true }], financial: 'REFUNDED', refunded: 10 });
    expect((await packagesOf('9003'))[0]).toMatchObject({ canceledInShopify: true });
    expect((await withScope(manager, P.packagesRead, activePackages)).find((p) => p.orderNumber === '9003')).toMatchObject({ closed: true });
  });
  test('the totals are compared with Shopify’s, order by order', async () => {
    connect();
    const check = await checkTotals(manager, shop, new Date(), store(first));
    expect(check.shopify).toMatchObject({ orders: 1, totalCents: 1800 });
    expect(check.differences).not.toContain('9001');
    expect(check.differences).toContain('9002');
    expect((await withScope(manager, P.importsWrite, (s) => recentSyncs(s, shop))).find((x) => x.kind === 'shopify')?.lastCheck).toMatchObject({ shopify: { orders: 1 } });
  });
  test('a file never undoes what the live connection read', async () => {
    const head = 'Name,Email,Financial Status,Total,Created at,Lineitem quantity,Lineitem name,Lineitem price';
    await importFile(manager, shop, 'orders_file', `${head}\n#9001,old@example.com,paid,1.00,2026-09-01 12:00:00 -0400,1,Same Day Package Delivery - Small,1.00`);
    const [order] = await withScope(manager, P.moneyRead, (s) => s.db.select().from(brmOrders).where(and(s.where(brmOrders), eq(brmOrders.orderNumber, '9001'))));
    expect(order).toMatchObject({ totalCents: 1800, readFrom: 'shopify' });
    expect((await packagesOf('9001'))[0].trackingKey).toBe('1Z999AA10100000001');
  });
});

describe('receiving', () => {
  test('a scan finds the order; a second scan says it is already here', async () => {
    const found = await scanLabel(runner, '1z999aa10100000001', morning());
    expect(found).toMatchObject({ kind: 'expected', packages: [{ who: 'Pat Example', place: 'Mews Hall 312', paidSize: 'medium' }] });
    const [p] = await packagesOf('9001');
    const here = await checkIn(runner, p.id, { actualSize: 'medium', shelf: 'A1', tracking: '1Z999AA10100000001' }, new Date(p.orderedAt!.getTime() + 60_000));
    expect(here).toMatchObject({ status: 'here', shelf: 'A1', receivedBy: 'Robin Runner', extraStatus: null });
    expect(await scanLabel(runner, '1Z999AA10100000001')).toMatchObject({ kind: 'known', status: 'In the mailroom', canHold: false });
    await expect(checkIn(runner, p.id, { actualSize: 'medium', shelf: '', tracking: '' })).rejects.toThrow('already checked in');
  });
  test('bigger than paid for: the difference is owed, and only a manager settles it', async () => {
    const p = (await packagesOf('9001'))[1];
    expect(await checkIn(runner, p.id, { actualSize: 'large', shelf: '', tracking: '' })).toMatchObject({ extraCents: 600, extraStatus: 'owed' });
    await expect(settleExtra(runner, p.id, 'paid')).rejects.toThrow();
    await settleExtra(manager, p.id, 'paid');
    expect((await now(p.id)).extraStatus).toBe('paid');
  });
  test('found by the name on the label, and the scanned number replaces a mistyped one for good', async () => {
    await read({ number: '9010', packs: [{ tracking: '1Z999AA10199999999', dorm: 'Balch', room: '3214' }] });
    for (const typed of ['balch', 'balch 3214', '99999999', '#9010']) expect(await scanLabel(runner, typed)).toMatchObject({ kind: 'expected', number: null });
    const [p] = await packagesOf('9010');
    await checkIn(runner, p.id, { actualSize: 'medium', shelf: '', tracking: 'TBA901000000001' });
    await read({ number: '9010', packs: [{ tracking: '1Z999AA10199999999', dorm: 'Balch', room: '3214' }] });
    expect(await now(p.id)).toMatchObject({ trackingKey: 'TBA901000000001', carrier: 'Amazon', status: 'here' });
  });
  test('no order: held, then joined by itself when the order comes in', async () => {
    expect(await scanLabel(runner, 'TBA902000000002')).toMatchObject({ kind: 'unknown', number: 'TBA902000000002', carrier: 'Amazon' });
    const held = await holdPackage(runner, { recipient: '', carrier: '', tracking: 'TBA902000000002', shelf: 'H', actualSize: 'small' });
    expect(await now(held.id)).toMatchObject({ held: true, carrier: 'Amazon' });
    await expect(holdPackage(runner, { recipient: '', carrier: '', tracking: 'TBA902000000002', shelf: '', actualSize: 'small' })).rejects.toThrow('already in the mailroom');
    await read({ number: '9011', packs: [{ tracking: 'TBA 902000000002', size: 'Small', price: 8 }] });
    expect((await packagesOf('9011'))[0]).toMatchObject({ status: 'here', shelf: 'H', receivedBy: 'Robin Runner' });
    await expect(withScope(manager, P.packagesRead, async (s) => (await activePackages(s)).filter((p) => p.id === held.id))).resolves.toEqual([]);
  });
  test('or matched by hand', async () => {
    const held = await holdPackage(runner, { recipient: 'P Example', carrier: 'FedEx', tracking: '', shelf: '', actualSize: 'medium' });
    await read({ number: '9012', packs: [{ tracking: '' }] });
    const [p] = await packagesOf('9012');
    expect(await matchHeld(runner, held.id, p.id)).toBe(p.id);
    expect(await now(p.id)).toMatchObject({ status: 'here', held: false });
    await expect(matchHeld(runner, p.id, p.id)).rejects.toThrow('already has an order');
  });
  test('an unknown number asks Shopify once, with no import right needed by the runner', async () => {
    connect();
    vi.stubGlobal('fetch', store({ number: '9013', packs: [{ tracking: 'TBA903000000003' }] }));
    expect(await scanLabel(runner, 'TBA903000000003')).toMatchObject({ kind: 'expected', packages: [{ order: '#9013' }] });
    expect(runner.permissions.has(P.importsWrite)).toBe(false);
  });
  test('nothing typed, and a box with neither number nor name, are refused', async () => {
    await expect(scanLabel(runner, ' ')).rejects.toThrow('Scan the label');
    await expect(holdPackage(runner, { recipient: '', carrier: '', tracking: '', shelf: '', actualSize: 'small' })).rejects.toThrow('Enter the tracking number');
  });
});

describe('the route', () => {
  let ids: string[];
  let runId: string;
  test('a runner takes packages out; more are added to the same trip', async () => {
    ids = [...(await packagesOf('9001')), ...(await packagesOf('9010'))].map((p) => p.id);
    const run = await startRun(runner, ids.slice(0, 2), '');
    expect((await startRun(runner, [ids[2]], '')).id).toBe(run.id);
    runId = run.id;
    expect((await withScope(manager, P.packagesRead, (s) => getRun(s, runId))).packages).toHaveLength(3);
    await expect(startRun(runner, [ids[0]], '')).rejects.toThrow('not in the mailroom');
  });
  test('at the door: a photo is the proof', async () => {
    await expect(deliver(runner, [ids[0]], 'door', null)).rejects.toThrow('Take a photo');
    await deliver(runner, [ids[0]], 'door', PHOTO);
    expect(await now(ids[0])).toMatchObject({ status: 'delivered', handover: 'door', deliveredBy: 'Robin Runner', recordedLater: false });
    const photos = await withScope(runner, P.packagesRead, (s) => photosOf(s, PACKAGE_PHOTO, ids[0]));
    expect(photos).toHaveLength(1);
    expect(await brmModule.staffFiles!(runner, `package-photo/${photos[0].id}`)).toMatchObject({ contentType: 'image/jpeg' });
    await expect(deliver(runner, [ids[0]], 'person', null)).rejects.toThrow('already recorded');
  });
  test('nobody home: back on the shelf for tomorrow, with the attempt kept', async () => {
    await couldNotDeliver(runner, [ids[1]], 'Nobody home');
    expect(await now(ids[1])).toMatchObject({ status: 'here', dueOn: addDays(today, 1), runId: null });
    expect(await withScope(runner, P.packagesRead, (s) => attemptsOf(s, ids[1]))).toHaveLength(1);
  });
  test('finishing puts what is left back', async () => {
    expect(await finishRun(runner, runId)).toBe('Route finished. 1 package back in the mailroom.');
    expect((await now(ids[2])).status).toBe('here');
    expect((await withScope(manager, P.packagesRead, openRuns)).some((r) => r.run.id === runId)).toBe(false);
    expect((await withScope(manager, P.packagesRead, recentRuns)).find((r) => r.run.id === runId)?.delivered).toBe(1);
    await expect(finishRun(runner, runId)).rejects.toThrow('already finished');
  });
  test('handed over at the desk, without a route', async () => {
    await deliver(runner, [ids[2]], 'person', null);
    expect(await now(ids[2])).toMatchObject({ status: 'delivered', handover: 'person' });
  });
  test('held, refunded and dorm-less packages cannot go out', async () => {
    const held = await holdPackage(runner, { recipient: 'Sam Example', carrier: '', tracking: '', shelf: '', actualSize: 'small' });
    await expect(startRun(runner, [held.id], '')).rejects.toThrow('find the order first');
    await expect(deliver(runner, [held.id], 'person', null)).rejects.toThrow('Find its order first');
    const [p] = await packagesOf('9012');
    await updateDetails(runner, p.id, { recipient: 'Pat Example', phone: '', email: '', building: '', room: '', carrier: '', tracking: '', shelf: '' });
    await expect(startRun(runner, [p.id], '')).rejects.toThrow('the dorm is missing');
  });
});

describe('putting things right', () => {
  test('old packages are caught up in bulk', async () => {
    await read({ number: '9020', packs: [{}, {}], placed: new Date(Date.now() - 40 * 86_400_000) });
    const old = await packagesOf('9020');
    const { rows } = await withScope(manager, P.packagesRead, (s) => listPackages(s, { filter: 'old' }));
    expect(rows.filter((p) => p.orderNumber === '9020')).toHaveLength(2);
    expect(await recordEarlier(manager, [old[0].id], 'delivered', addDays(today, -39))).toBe('1 package marked as delivered.');
    expect(await recordEarlier(manager, [old[1].id], 'never_came', '')).toBe('1 package marked as never arrived.');
    await expect(recordEarlier(manager, [old[0].id], 'delivered', '')).rejects.toThrow('already arrived');
  });
  test('a correction clears what no longer fits; a reason is asked for', async () => {
    const [p] = await packagesOf('9020');
    await expect(correctPackage(manager, p.id, { status: 'returned', deliveredOn: '', dueOn: '', actualSize: '', closedReason: '' })).rejects.toThrow('Say why');
    await correctPackage(manager, p.id, { status: 'expected', deliveredOn: '', dueOn: '', actualSize: '', closedReason: '' });
    expect(await now(p.id)).toMatchObject({ status: 'expected', deliveredAt: null, receivedAt: null, recordedLater: false });
  });
  test('only the size was wrong: the package stays on its route, and the difference is owed', async () => {
    await read({ number: '9021', packs: [{ size: 'Medium' }] });
    const [p] = await packagesOf('9021');
    await checkIn(runner, p.id, { actualSize: 'medium', shelf: '', tracking: '' });
    const run = await startRun(runner, [p.id], '');
    const fix = { deliveredOn: '', dueOn: '', closedReason: '' };
    await correctPackage(manager, p.id, { ...fix, status: 'out', actualSize: 'large' });
    expect(await now(p.id)).toMatchObject({ status: 'out', runId: run.id, actualSize: 'large', extraCents: 400, extraStatus: 'owed' });
    await correctPackage(manager, p.id, { ...fix, status: 'out', actualSize: 'medium' });
    expect(await now(p.id)).toMatchObject({ extraCents: 0, extraStatus: null });
    await finishRun(runner, run.id);
    await expect(correctPackage(manager, p.id, { ...fix, status: 'out', actualSize: '' })).rejects.toThrow('from the Route page');
  });
  test('refunded while it is here: asked about first, not handed out', async () => {
    await read({ number: '9021', packs: [{ size: 'Medium', gone: true }], financial: 'REFUNDED', refunded: 10 });
    const [p] = await packagesOf('9021');
    expect(await now(p.id)).toMatchObject({ refundedButHere: true });
    await expect(deliver(runner, [p.id], 'person', null)).rejects.toThrow('refunded');
  });
  test('moving to another day, notes, counts', async () => {
    const [p] = await packagesOf('9011');
    expect(await moveDueDay(runner, [p.id], addDays(today, 2))).toBe('1 package moved.');
    await expect(moveDueDay(runner, [p.id], addDays(today, -1))).rejects.toThrow('has passed');
    await addNote(runner, { packageId: p.id }, 'Fragile');
    expect((await withScope(runner, P.packagesRead, (s) => notesFor(s, { packageId: p.id })))[0].body).toBe('Fragile');
    const counts = await withScope(manager, P.packagesRead, (s) => countFilters(s));
    expect(counts.all).toBeGreaterThanOrEqual(counts.active + counts.delivered);
  });
});

describe('who may do what, and finding things', () => {
  test('the manager has this business only', async () => {
    expect((await listAccessibleBusinesses(await userId(USERS.brmAdmin))).map((b) => b.slug)).toEqual(['brm']);
    await expect(ctxFor(USERS.brmAdmin, 'cbb')).rejects.toThrow();
  });
  test('runners see no money, change no records and import nothing', async () => {
    const [p] = await packagesOf('9011');
    await expect(correctPackage(runner, p.id, { status: 'here', deliveredOn: '', dueOn: '', actualSize: '', closedReason: '' })).rejects.toThrow();
    await expect(staffExports(runner, 'orders', {})).rejects.toThrow();
    await expect(syncNow(runner, shop)).rejects.toThrow();
    expect((await staffExports(runner, 'packages', { q: '9011' }))!.rows).toBe(1);
  });
  test('search by the end of a tracking number, dorm and room, and customer', async () => {
    expect((await searchBrm(manager, '902000000002', '/b'))[0]).toMatchObject({ group: 'Packages', label: 'Pat Example · #9011' });
    expect((await searchBrm(manager, 'balch 3214', '/b')).length).toBeGreaterThan(0);
    expect((await searchBrm(manager, 'parent@example.com', '/b')).some((h) => h.group === 'Customers')).toBe(true);
  });
  test('the scheduled read: live only, this business only, quiet without credentials', async () => {
    const [task] = brmModule.scheduledTasks!;
    expect(await withScope(manager, P.importsWrite, (s) => task.run(s, new Date()))).toBe('not connected');
    const sandbox = await ctxFor(USERS.brmAdmin, 'brm', 'sandbox');
    expect(await withScope(sandbox, P.importsWrite, (s) => syncInScope(s, shop))).toBe('live only');
    connect();
    const down = (async () => new Response('', { status: 500 })) as unknown as typeof fetch;
    expect(await withScope(manager, P.importsWrite, (s) => syncInScope(s, shop, down))).toBe('failed');
    expect((await withScope(manager, P.importsWrite, (s) => recentSyncs(s, shop))).some((x) => x.problems.some((y) => y.message.includes('500')))).toBe(true);
  });
});

describe('Shopify’s own files', () => {
  const PEOPLE = 'Customer ID,First Name,Last Name,Email,Phone\n990001,Quinn,Phoneonly,,(607) 555-0188\n';
  const orders = (answers: string, heading = ',Lineitem properties') => `Name,Email,Financial Status,Total,Created at,Lineitem quantity,Lineitem name,Lineitem price,Billing Name,Phone${heading}\n#9801,,paid,10.00,2026-11-01 12:00:00 -0500,1,Same Day Package Delivery - Medium,10.00,Quinn Phoneonly,+16075550188${answers}\n`;

  test('a buyer without an email is found by phone, and a later file never takes the dorm away', async () => {
    await importFile(manager, shop, 'customers_file', PEOPLE);
    await importFile(manager, shop, 'orders_file', orders(',"Carrier: UPS·Tracking number: 1Z999AA10188880001·Dorm / building: Balch·Room number: 212"'));
    const [p] = await packagesOf('9801');
    expect(p).toMatchObject({ building: 'Balch Hall', room: '212', trackingKey: '1Z999AA10188880001', carrier: 'UPS' });
    expect(p.customerId).not.toBeNull();
    // The same order again, in the file as Shopify writes it: no answers at all.
    expect(await importFile(manager, shop, 'orders_file', orders('', ''))).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
    expect((await packagesOf('9801'))[0]).toMatchObject({ id: p.id, building: 'Balch Hall', room: '212', trackingKey: '1Z999AA10188880001' });
  });
});
