/** The shared Shopify code that needs no database: money, days, text, pairing, CSV files and the read-only connection. */
import { describe, expect, test, vi } from 'vitest';
import { connectionFor, fetchCustomers, fetchForCheck, fetchOrders, type Fetch } from './client';
import { parseCustomersCsv, parseOrdersCsv, readProperties, splitLineName } from './csv';
import { addDays, dayDistance, isDay, isWeekend, localDay, localMinutes, weekStart } from './days';
import { addUpMoney, compareOrders, inPeriod, keptCents, periodOf, unitsKept } from './money';
import { pairUnits } from './pairing';
import { containsPattern, likeJsonb, orderKey, plural, words } from './text';

const ZONE = 'America/New_York';
const order = (over = {}) => ({ placedAt: new Date('2026-08-01T16:00:00Z'), financialStatus: 'paid', canceledAt: null, totalCents: 39500, refundedCents: 0, ...over });

describe('money', () => {
  test('kept = paid minus refunded; nothing is kept of an unpaid order', () => {
    expect(keptCents(order({ refundedCents: 7500, financialStatus: 'partially_refunded' }))).toBe(32000);
    expect(keptCents(order({ financialStatus: 'pending' }))).toBe(0);
  });
  test('adds up by the month in Ithaca, not in London', () => {
    const late = order({ placedAt: new Date('2026-09-01T02:00:00Z') });
    const sum = addUpMoney([order(), late, order({ financialStatus: 'voided' })], ZONE);
    expect(sum).toMatchObject({ orders: 2, keptCents: 79000 });
    expect([...sum.byMonth.entries()]).toEqual([['2026-08', 79000]]);
  });
  describe('a price correction does not take the unit away', () => {
    const line = { quantity: 1, currentQuantity: 0, netCents: 39500 };
    test('$75 back of $395: still theirs', () => expect(unitsKept(line, { ...order({ financialStatus: 'partially_refunded', refundedCents: 7500 }), lines: [line] })).toBe(1));
    test('all of it back, or cancelled: gone', () => {
      expect(unitsKept(line, { ...order({ financialStatus: 'refunded', refundedCents: 39500 }), lines: [line] })).toBe(0);
      expect(unitsKept({ ...line, currentQuantity: 1 }, { ...order({ canceledAt: new Date() }), lines: [line] })).toBe(0);
    });
    test('nothing to do for an order nobody paid yet', () => expect(unitsKept({ ...line, currentQuantity: 1 }, { ...order({ financialStatus: 'pending' }), lines: [line] })).toBe(0));
    test('two of six returned: four left', () => {
      const six = { quantity: 6, currentQuantity: 4, netCents: 237000 };
      expect(unitsKept(six, { ...order({ financialStatus: 'partially_refunded', refundedCents: 79000 }), lines: [six] })).toBe(4);
    });
  });
  test('periods: this month, last month across New Year, the school year', () => {
    expect(periodOf('month', '2026-12-18')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodOf('last-month', '2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodOf('year', '2027-03-01')).toEqual({ from: '2026-07-01', to: '2027-06-30' });
    expect(periodOf('last-year', '2026-12-18')).toEqual({ from: '2025-07-01', to: '2026-06-30' });
    expect(inPeriod([order()], periodOf('last-year', '2026-12-18'), ZONE)).toEqual([]);
    expect(inPeriod([order()], null, ZONE)).toHaveLength(1);
  });
  test('the check lists what is missing on either side and what differs', () => {
    const o = (orderNumber: string, totalCents = 100, refundedCents = 0) => ({ orderNumber, totalCents, refundedCents });
    expect(compareOrders([o('1001'), o('1002'), o('1010', 100, 5)], [o('1001'), o('1010'), o('999')])).toEqual(['999', '1002', '1010']);
  });
});

describe('days and text', () => {
  test('days', () => {
    expect([isDay('2026-02-30'), isDay('2026-02-28'), isDay('tomorrow')]).toEqual([false, true, false]);
    expect([addDays('2026-12-31', 1), weekStart('2026-12-20'), isWeekend('2026-12-19'), isWeekend('2026-12-18')]).toEqual(['2027-01-01', '2026-12-14', true, false]);
    expect(['2026-12-18', '2026-12-19', '2026-12-17', '2026-12-25', '2026-12-10'].map((d) => dayDistance(d, '2026-12-18'))).toEqual(['today', 'tomorrow', 'yesterday', 'in 7 days', '8 days ago']);
    const at = new Date('2026-12-18T04:30:00Z');
    expect([localDay(at, ZONE), localMinutes(at, ZONE)]).toEqual(['2026-12-17', 23 * 60 + 30]);
  });
  test('text', () => {
    expect(['#1042', 'Order 1042 ', '', null].map(orderKey)).toEqual(['1042', '1042', null, null]);
    expect([words('partially_refunded'), plural(1, 'bed'), plural(1200, 'bed'), containsPattern('50%_a')]).toEqual(['Partially refunded', '1 bed', '1,200 beds', '%50\\%\\_a%']);
    expect(Object.keys(likeJsonb({ province: 1, name: 2, zip: [{ bb: 1, a: 2 }] }))).toEqual(['zip', 'name', 'province']);
  });
});

test('pairing never swaps two units’ work, whatever order Shopify lists them in', () => {
  const saved = [{ ordinal: 1, size: 'full' }, { ordinal: 2, size: 'mid' }];
  const { pairs, left } = pairUnits([{ size: 'mid' }, { size: 'full' }, { size: 'full' }], saved, [(a, b) => a.size === b.size]);
  expect(pairs.map((p) => p.existing?.ordinal ?? null)).toEqual([2, 1, null]);
  expect(left).toEqual([]);
  // One of two goes: the one already given back, whichever was first.
  const stage = [{ ordinal: 1, size: 'full', back: true }, { ordinal: 2, size: 'full', back: false }];
  expect(pairUnits([{ size: 'full' }], stage, [(a, b) => a.size === b.size], (b) => (b.back ? 0 : 1)).left).toEqual([stage[0]]);
  expect(pairUnits([{ size: 'mid' }], saved, [(a, b) => a.size === b.size]).left).toEqual([saved[0]]);
});

describe('Shopify’s CSV files', () => {
  const HEAD = 'Name,Email,Financial Status,Fulfillment Status,Fulfilled at,Total,Discount Amount,Refunded Amount,Created at,Lineitem quantity,Lineitem name,Lineitem price,Shipping Name,Shipping Address1,Shipping City,Phone,Id,Risk Level';
  const csv = `${HEAD}\n#1099,ana@example.com,paid,unfulfilled,,"2,370.00",0.00,0.00,2026-08-01 12:00:00 -0400,6,Cornell Bigger Bed - Full Year '26 - '27 / Full XL,395.00,Ana Example,Mews Hall 312,Ithaca,'+16075550100,'98765,Low\n#1099,,,,,,,,,1,Cleaning fee,25.00,,,,,,\n,,,,,,,,,1,Nothing,1,,,,,,`;
  test('one order over several rows, money in cents, the date with its zone', () => {
    const { rows, problems } = parseOrdersCsv(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orderNumber: '1099', shopifyId: '98765', totalCents: 237000, risk: 'low', financialStatus: 'paid', placedAt: new Date('2026-08-01T16:00:00Z') });
    expect(rows[0].lines.map((l) => [l.title, l.variant, l.quantity])).toEqual([['Cornell Bigger Bed', "Full Year '26 - '27 / Full XL", 6], ['Cleaning fee', null, 1]]);
    expect(problems).toEqual([{ row: 4, message: 'No order number, so it was left out.' }]);
  });
  test('the wrong file is refused in plain words', () => expect(() => parseOrdersCsv('a,b\n1,2')).toThrow('This is not Shopify’s orders export'));
  test('customers need Shopify’s id', () => {
    const read = parseCustomersCsv("Customer ID,First Name,Last Name,Email,Phone\n'123,Ana,Example,ANA@example.com,\n,No,Id,,");
    expect(read.rows).toEqual([{ shopifyId: '123', firstName: 'Ana', lastName: 'Example', email: 'ana@example.com', phone: null, note: null }]);
    expect(read.problems).toHaveLength(1);
  });
  test('only the first " - " splits title from variant', () => expect(splitLineName("Bed - '26 - '27 / Mid")).toEqual({ title: 'Bed', variant: "'26 - '27 / Mid" }));
});

describe('the read-only connection', () => {
  const ENV = { BRM_SHOPIFY_CLIENT_ID: 'id', BRM_SHOPIFY_CLIENT_SECRET: 'not-a-real-value' };
  const book = { envPrefix: 'BRM', defaultStore: 'example-store' };
  const connection = connectionFor(book, ENV)!;
  const m = (amount: string) => ({ shopMoney: { amount } });
  const node = { id: 'gid://shopify/Order/1', legacyResourceId: '1', name: '#1005', email: 'Ana@Example.com', phone: null, test: false, note: null, tags: [], createdAt: '2026-09-01T12:00:00Z', updatedAt: '2026-09-02T12:00:00Z', cancelledAt: null, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED', totalPriceSet: m('14.0'), totalRefundedSet: m('0.0'), totalDiscountsSet: null, totalShippingPriceSet: m('0.0'), totalTaxSet: null, customer: { legacyResourceId: '9', firstName: 'Ana', lastName: 'Example', note: null, defaultEmailAddress: { emailAddress: 'ana@example.com' }, defaultPhoneNumber: null }, billingAddress: null, shippingAddress: null, shippingLine: null, risk: { assessments: [{ riskLevel: 'LOW' }, { riskLevel: 'HIGH' }] }, fulfillments: [], lineItems: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'gid://shopify/LineItem/7', title: 'Same Day Package Delivery', variantTitle: 'Large', quantity: 1, currentQuantity: 1, originalTotalSet: m('16.0'), discountAllocations: [{ allocatedAmountSet: m('2.0') }], customAttributes: [{ key: 'Room number', value: '312 ' }, { key: 'Empty', value: null }] }] } };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  /** A pretend Shopify: the sign-in, then each answer in turn. Records everything it was asked. */
  const shopify = (...answers: Response[]) => {
    const asked: { url: string; body: string }[] = [];
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      asked.push({ url, body: String(init.body) });
      return url.endsWith('/oauth/access_token') ? json({ access_token: 'example' }) : answers.shift()!;
    }) as unknown as Fetch;
    return { asked, fetcher };
  };
  const page = (nodes: unknown[], next: string | null = null) => json({ data: { orders: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes } } });

  test('off without credentials, and never pointed at anything but a Shopify address', () => {
    expect(connectionFor(book, {})).toBeNull();
    expect(connectionFor(book, { ...ENV, BRM_SHOPIFY_STORE: 'evil.example/' })).toBeNull();
    expect(connection.host).toBe('https://example-store.myshopify.com');
  });
  test('an order with its answers, the worst risk and the real price', async () => {
    const { asked, fetcher } = shopify(page([node]));
    const { rows, more } = await fetchOrders(connection, null, 5, fetcher);
    expect(more).toBe(false);
    expect(rows[0]).toMatchObject({ orderNumber: '1005', buyerName: 'Ana Example', buyerEmail: 'ana@example.com', risk: 'high', totalCents: 1400, financialStatus: 'paid' });
    expect(rows[0].lines[0]).toEqual({ lineId: '7', title: 'Same Day Package Delivery', variant: 'Large', quantity: 1, currentQuantity: 1, netCents: 1400, properties: [{ key: 'Room number', value: '312' }] });
    expect(asked.slice(1).every((a) => JSON.parse(a.body).query.trimStart().startsWith('query '))).toBe(true);
    expect(asked.some((a) => /mutation/i.test(a.body))).toBe(false);
  });
  test('test orders are left out; pages are followed', async () => {
    const { fetcher } = shopify(page([{ ...node, test: true }], 'next'), page([{ ...node, name: '#1006' }]));
    expect((await fetchOrders(connection, null, 5, fetcher)).rows.map((o) => o.orderNumber)).toEqual(['1006']);
  });
  test('a failure on page two keeps page one and says why', async () => {
    const { fetcher } = shopify(page([node], 'next'), json({}, 500));
    expect(await fetchOrders(connection, null, 5, fetcher)).toMatchObject({ more: true, syncedTo: new Date('2026-09-02T12:00:00Z'), failure: expect.stringContaining('500') });
  });
  test('busy, refused and missing permission are each said in plain words, with no secret in them', async () => {
    for (const [answer, said] of [[json({}, 429), 'busy'], [json({}, 401), 'refused the access token'], [json({ data: null, errors: [{ extensions: { code: 'ACCESS_DENIED' } }] }), 'read_all_orders'], [json('?'), 'could not be read']] as const) {
      await expect(fetchOrders(connection, null, 5, shopify(answer).fetcher)).rejects.toThrow(said);
    }
  });
  test('customers', async () => {
    const answer = json({ data: { customers: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ ...node.customer, updatedAt: '2026-09-02T12:00:00Z' }] } } });
    expect((await fetchCustomers(connection, new Date('2026-09-01T00:00:00Z'), 5, shopify(answer).fetcher)).rows[0]).toMatchObject({ shopifyId: '9', email: 'ana@example.com' });
  });
  test('the check reads every order again and knows whether it may see all of them', async () => {
    const counts = json({ data: { customersCount: { count: 25 }, currentAppInstallation: { accessScopes: [{ handle: 'read_orders' }] } } });
    const orders = json({ data: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ name: '#1001', legacyResourceId: '1', test: false, totalPriceSet: m('1.0'), totalRefundedSet: m('1.0') }] } } });
    expect(await fetchForCheck(connection, shopify(counts, orders).fetcher)).toEqual({ orders: [{ orderNumber: '1001', totalCents: 100, refundedCents: 100 }], customers: 25, seesAllOrders: false });
  });
});

test('a line’s answers, the way Shopify’s order page writes them', () => {
  expect(readProperties('Carrier: UPS·Dorm / building: Balch Hall·Room number: 212')).toEqual([{ key: 'Carrier', value: 'UPS' }, { key: 'Dorm / building', value: 'Balch Hall' }, { key: 'Room number', value: '212' }]);
  expect(readProperties('')).toEqual([]);
  expect(readProperties('no answer here·: nothing·Empty:')).toEqual([]);
});
