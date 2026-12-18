/**
 * Cornell Bigger Beds (src/modules/cbb): Shopify's orders become beds, beds are planned, delivered
 * and picked up, and the stock adds up. Made-up people only; Shopify is never called.
 */
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, test } from 'vitest';
import { withScope } from '@/core/db/scope';
import { listAccessibleBusinesses, type BusinessContext } from '@/core/tenancy/context';
import { addDays } from '@/modules/_shared/shop/days';
import { checkTotals, importFile, syncInScope, syncNow } from '@/modules/_shared/shop/sync';
import { listCustomers, unpaidOrders } from '@/modules/_shared/shop/read';
import { cbbModule } from '@/modules/cbb/manifest';
import { P } from '@/modules/cbb/permissions';
import { cbbOrders, cbbRentals, cbbTerms, cbbVisits } from '@/modules/cbb/schema';
import { getBed, loadBeds, todayIn } from '@/modules/cbb/services/beds';
import { addCharge, listCharges, settleCharge } from '@/modules/cbb/services/charges';
import { staffExports } from '@/modules/cbb/services/exports';
import { addNote, correctRental, listTerms, notesFor, setTermDates, updatePlace } from '@/modules/cbb/services/rentals';
import { searchCbb } from '@/modules/cbb/services/search';
import { shop } from '@/modules/cbb/services/shopify';
import { addItem, loadStock, setBedCount, settleCondition } from '@/modules/cbb/services/stock';
import { cancelVisit, completeVisit, missVisit, recordEarlier, scheduleVisits } from '@/modules/cbb/services/visits';
import { ctxFor, userId, USERS } from './helpers';

let manager: BusinessContext;
let crew: BusinessContext;
let today: string;

const HEAD = 'Name,Email,Financial Status,Fulfillment Status,Fulfilled at,Total,Discount Amount,Refunded Amount,Created at,Lineitem quantity,Lineitem name,Lineitem price,Shipping Name,Shipping Address1,Shipping City,Shipping Province,Id';
type Row = { name: string; email?: string; status?: string; total?: string; refunded?: string; placed?: string; quantity?: number; item?: string; address?: string };
const YEAR = `Full Year '26 - '27`;
const bed = (size = 'Full XL (54"" X 80"" X 10"")', term = YEAR) => `Cornell Bigger Bed - ${term} / ${size} / Sheets ($0.00)`;
const csv = (...rows: Row[]) => [HEAD, ...rows.map((r) => `#${r.name},${r.email ?? 'ana@example.com'},${r.status ?? 'paid'},unfulfilled,,${r.total ?? '395.00'},0.00,${r.refunded ?? '0.00'},${r.placed ?? today} 12:00:00 -0500,${r.quantity ?? 1},"${r.item ?? bed()}",395.00,Ana Example,${r.address ?? 'Mews Hall Room 312'},Ithaca,NY,`)].join('\n');
const importOrders = (...rows: Row[]) => importFile(manager, shop, 'orders_file', csv(...rows));
const bedsOf = (orderNumber: string) => withScope(manager, P.rentalsRead, async (s) => (await loadBeds(s)).filter((b) => b.rental.orderNumber === orderNumber).sort((a, b) => a.rental.ordinal - b.rental.ordinal));
const bedNow = (id: string) => withScope(manager, P.rentalsRead, (s) => getBed(s, id));
const plan = (ids: string[], day = today) => scheduleVisits(manager, ids, { day, windowStart: '14:00', windowEnd: '16:00', crew: '' });

beforeAll(async () => {
  manager = await ctxFor(USERS.cbbAdmin, 'cbb');
  crew = await ctxFor(USERS.multi, 'cbb');
  today = await withScope(manager, P.rentalsRead, async (s) => todayIn(s));
});

describe('orders become beds', () => {
  test('one line with six beds is six rentals, with the dorm read from the address', async () => {
    expect(await importOrders({ name: '8001', quantity: 6, total: '2370.00' })).toMatchObject({ rowsRead: 1, created: 1, problems: [] });
    const beds = await bedsOf('8001');
    expect(beds.map((b) => b.rental.ordinal)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(beds[0]).toMatchObject({ group: 'to_deliver', toSchedule: true, rental: { building: 'Mews Hall', room: '312', size: 'full', sheets: true, studentName: 'Ana Example' }, term: { label: YEAR } });
  });
  test('the same file again changes nothing and duplicates nothing', async () => {
    expect(await importOrders({ name: '8001', quantity: 6, total: '2370.00' })).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
    expect(await bedsOf('8001')).toHaveLength(6);
  });
  test('a home address is kept in view, never guessed into a dorm', async () => {
    await importOrders({ name: '8002', address: '100 Example Street' });
    expect((await bedsOf('8002'))[0]).toMatchObject({ needsAddress: true, rental: { building: null }, shipTo: { address1: '100 Example Street' } });
  });
  test('a person’s correction of the address survives the next import', async () => {
    const [b] = await bedsOf('8002');
    await updatePlace(manager, b.rental.id, { studentName: 'Ana Example', phone: '', email: '', building: 'donlon', room: 'rm 555', placeNotes: 'Side door', seenAt: b.rental.updatedAt.toISOString() });
    await importOrders({ name: '8002', address: 'Balch Hall 100' });
    expect((await bedsOf('8002'))[0]).toMatchObject({ needsAddress: false, rental: { building: 'Mary Donlon Hall', room: '555' } });
  });
  test('two people saving the same form: the second is told, not overwritten', async () => {
    const [b] = await bedsOf('8002');
    await expect(updatePlace(manager, b.rental.id, { studentName: '', phone: '', email: '', building: '', room: '', placeNotes: '', seenAt: '2020-01-01T00:00:00.000Z' })).rejects.toThrow('Someone changed this');
  });
  test('an old order with no delivery record asks to be confirmed, not scheduled', async () => {
    await importOrders({ name: '8003', placed: '2026-07-20', item: bed(undefined, `Fall Term '26`) });
    expect((await bedsOf('8003'))[0]).toMatchObject({ likelyDelivered: today > '2026-09-30', toSchedule: today <= '2026-09-30' });
  });
});

describe('a bed from order to storage', () => {
  let id: string;
  test('planned for today, it is on the schedule', async () => {
    await importOrders({ name: '8010' });
    id = (await bedsOf('8010'))[0].rental.id;
    expect(await plan([id])).toBe('1 visit planned.');
    expect(await bedNow(id)).toMatchObject({ toSchedule: false, visit: { day: today, kind: 'delivery', status: 'scheduled' } });
  });
  test('planning again moves the visit instead of adding a second', async () => {
    await plan([id], addDays(today, 1));
    const visits = await withScope(manager, P.rentalsRead, (s) => s.db.select().from(cbbVisits).where(and(s.where(cbbVisits), eq(cbbVisits.rentalId, id))));
    expect(visits).toHaveLength(1);
    expect(visits[0].day).toBe(addDays(today, 1));
  });
  test('nobody home: back on the list, with the miss remembered', async () => {
    const visit = (await bedNow(id)).visit!;
    await expect(missVisit(crew, visit.id, ' ')).rejects.toThrow('Say what happened');
    await missVisit(crew, visit.id, 'Nobody home');
    expect(await bedNow(id)).toMatchObject({ toSchedule: true, visit: null, missed: 1 });
  });
  test('delivered by the crew; a second tap is refused', async () => {
    await plan([id]);
    const visit = (await bedNow(id)).visit!;
    await completeVisit(crew, visit.id, { note: 'Set up' });
    expect(await bedNow(id)).toMatchObject({ group: 'with_student', rental: { deliveredOn: today } });
    await expect(completeVisit(crew, visit.id, {})).rejects.toThrow('already recorded');
  });
  test('refunded while the student has it: on the list to get back', async () => {
    await importOrders({ name: '8010', status: 'refunded', refunded: '395.00' });
    expect(await bedNow(id)).toMatchObject({ group: 'with_student', refundedButOut: true, toSchedule: true });
  });
  test('picked up damaged: out of use until it is dealt with, and a write-off lowers the count', async () => {
    await setBedCount(manager, 'full', { owned: '50', reason: 'Counted' });
    await plan([id]);
    const visit = (await bedNow(id)).visit!;
    await expect(completeVisit(crew, visit.id, {})).rejects.toThrow('what shape');
    const stock = () => withScope(manager, P.stockRead, async (s) => (await loadStock(s, await loadBeds(s))).sizes.find((x) => x.size === 'full')!);
    const before = await stock();
    await completeVisit(crew, visit.id, { condition: 'damaged' });
    expect(await stock()).toMatchObject({ outOfUse: before.outOfUse + 1, withStudents: before.withStudents - 1, onHand: before.onHand });
    await settleCondition(manager, id, 'written_off');
    expect(await stock()).toMatchObject({ outOfUse: before.outOfUse, onHand: before.onHand, item: { owned: 49 } });
    await expect(settleCondition(manager, id, 'written_off')).rejects.toThrow('already dealt with');
  });
});

describe('part of an order given back', () => {
  test('the bed that came back is the refunded one, and the other student keeps theirs', async () => {
    await importOrders({ name: '8020', quantity: 2, total: '790.00' });
    const [one, two] = (await bedsOf('8020')).map((b) => b.rental.id);
    await recordEarlier(manager, [one, two], 'delivered', '');
    await recordEarlier(manager, [one], 'returned', '');
    const order = (await withScope(manager, P.moneyRead, (s) => s.db.select().from(cbbOrders).where(and(s.where(cbbOrders), eq(cbbOrders.orderNumber, '8020')))))[0];
    const refunded = { ...order, financialStatus: 'partially_refunded', refundedCents: 39500, lines: order.lines.map((l) => ({ ...l, currentQuantity: 1 })) };
    await withScope(manager, P.importsWrite, (s) => shop.applyOrder(s, refunded));
    expect(await bedNow(two)).toMatchObject({ group: 'with_student', refundedButOut: false });
    expect(await bedNow(one)).toMatchObject({ group: 'returned', rental: { canceledInShopify: true } });
  });
  test('an order nobody paid yet is no work, until it is paid', async () => {
    await importOrders({ name: '8021', status: 'pending' });
    expect(await bedsOf('8021')).toEqual([]);
    expect((await withScope(manager, P.moneyRead, (s) => unpaidOrders(s, cbbOrders))).map((o) => o.orderNumber)).toContain('8021');
    await importOrders({ name: '8021' });
    expect(await bedsOf('8021')).toHaveLength(1);
  });
  test('somebody who may only import can bring in a new term and new customers', async () => {
    const importer = { ...crew, permissions: new Set([P.importsWrite]) };
    expect(await importFile(importer, shop, 'orders_file', csv({ name: '8022', item: bed(undefined, `Spring Term '27`) }))).toMatchObject({ created: 1 });
    await expect(setTermDates(importer, crew.business.id, { deliverFrom: '', deliverBy: '', pickupFrom: '', pickupBy: '' })).rejects.toThrow();
  });
});

describe('many beds at once', () => {
  test('catching up on old deliveries and pickups', async () => {
    const ids = (await bedsOf('8001')).slice(0, 3).map((b) => b.rental.id);
    expect(await recordEarlier(manager, ids, 'delivered', '')).toBe('3 beds marked as delivered.');
    expect((await bedNow(ids[0])).rental).toMatchObject({ stage: 'with_student', deliveredOn: null, recordedLater: true });
    await expect(recordEarlier(manager, ids, 'delivered', '')).rejects.toThrow('not waiting for a delivery');
    await expect(recordEarlier(manager, ids, 'returned', addDays(today, 1))).rejects.toThrow('has not happened yet');
    expect(await recordEarlier(manager, [ids[0]], 'returned', today)).toBe('1 bed marked as picked up.');
  });
  test('a past day, an empty selection and a finished bed are refused', async () => {
    const [first] = await bedsOf('8001');
    await expect(plan([first.rental.id], addDays(today, -1))).rejects.toThrow('has passed');
    await expect(plan([])).rejects.toThrow('Select at least one');
    await expect(plan([first.rental.id])).rejects.toThrow('no visit');
  });
  test('a visit can be taken off, and a wrong record corrected', async () => {
    const b = (await bedsOf('8001'))[4];
    await plan([b.rental.id]);
    await cancelVisit(manager, (await bedNow(b.rental.id)).visit!.id);
    expect((await bedNow(b.rental.id)).visit).toBeNull();
    await expect(correctRental(manager, b.rental.id, { stage: 'returned', deliveredOn: '', returnedOn: '', condition: '', cancelReason: '' })).rejects.toThrow('what shape');
    await correctRental(manager, b.rental.id, { stage: 'canceled', deliveredOn: '', returnedOn: '', condition: '', cancelReason: 'Ordered twice' });
    expect(await bedNow(b.rental.id)).toMatchObject({ group: 'canceled', rental: { cancelReason: 'Ordered twice' } });
  });
});

describe('terms, charges, notes and other stock', () => {
  test('pickup dates decide when pickups show up', async () => {
    const [term] = await withScope(manager, P.rentalsRead, (s) => s.db.select().from(cbbTerms).where(and(s.where(cbbTerms), eq(cbbTerms.label, YEAR))));
    const b = (await bedsOf('8001'))[1];
    expect(b.group).toBe('with_student');
    const counted = (await withScope(manager, P.rentalsRead, listTerms)).find((t) => t.term.id === term.id)!;
    expect(counted.beds).toBe((await withScope(manager, P.rentalsRead, (s) => loadBeds(s))).filter((x) => x.term?.id === term.id && !x.rental.canceledInShopify).length);
    await setTermDates(manager, term.id, { deliverFrom: '', deliverBy: '', pickupFrom: addDays(today, 60), pickupBy: addDays(today, 70) });
    expect((await bedNow(b.rental.id)).toSchedule).toBe(false);
    await setTermDates(manager, term.id, { deliverFrom: '', deliverBy: '', pickupFrom: addDays(today, 5), pickupBy: addDays(today, 15) });
    expect((await bedNow(b.rental.id)).toSchedule).toBe(true);
    await expect(setTermDates(manager, term.id, { deliverFrom: '', deliverBy: '', pickupFrom: today, pickupBy: addDays(today, -1) })).rejects.toThrow('out of order');
  });
  test('a charge is written down, then settled', async () => {
    const [b] = await bedsOf('8010');
    await addCharge(manager, b.rental.id, { kind: 'damage', amount: '$300', note: '' });
    const owed = await withScope(manager, P.moneyRead, (s) => listCharges(s, 'owed'));
    const mine = owed.find((c) => c.charge.rentalId === b.rental.id)!;
    expect(mine.charge.amountCents).toBe(30000);
    await settleCharge(manager, mine.charge.id, 'paid');
    expect((await withScope(manager, P.moneyRead, (s) => listCharges(s, 'owed'))).some((c) => c.charge.id === mine.charge.id)).toBe(false);
  });
  test('notes and extra items', async () => {
    const [b] = await bedsOf('8010');
    await addNote(crew, { rentalId: b.rental.id }, 'Back door is open');
    expect((await withScope(crew, P.rentalsRead, (s) => notesFor(s, { rentalId: b.rental.id })))[0]).toMatchObject({ body: 'Back door is open', authorName: crew.actor.name });
    await addItem(manager, { name: 'Ratchet straps', owned: '12' });
    await expect(addItem(manager, { name: 'ratchet straps', owned: '1' })).rejects.toThrow('already on the list');
  });
});

describe('who may do what', () => {
  test('the manager has this business and not the others', async () => {
    const businesses = await listAccessibleBusinesses(await userId(USERS.cbbAdmin));
    expect(businesses.map((b) => b.slug)).toEqual(['cbb']);
    await expect(ctxFor(USERS.cbbAdmin, 'brm')).rejects.toThrow();
  });
  test('crew see and finish visits, and nothing about money, planning or imports', async () => {
    const [b] = await bedsOf('8001');
    await expect(withScope(crew, P.moneyRead, (s) => listCharges(s))).rejects.toThrow();
    await expect(scheduleVisits(crew, [b.rental.id], { day: today, windowStart: '', windowEnd: '', crew: '' })).rejects.toThrow();
    await expect(importFile(crew, shop, 'orders_file', csv({ name: '8099' }))).rejects.toThrow();
    await expect(setBedCount(crew, 'full', { owned: '1', reason: 'x' })).rejects.toThrow();
    await expect(staffExports(crew, 'orders', {})).rejects.toThrow();
    await expect(staffExports(crew, 'customers', {})).rejects.toThrow();
  });
});

describe('finding and downloading', () => {
  test('search by order, name and dorm', async () => {
    const hits = await searchCbb(manager, '#8002', '/b');
    expect(hits[0]).toMatchObject({ group: 'Rentals', label: '#8002 · Ana Example' });
    expect((await searchCbb(manager, 'donlon 555', '/b')).some((h) => h.label.includes('8002'))).toBe(true);
    expect(await searchCbb(manager, 'x', '/b')).toEqual([]);
  });
  test('spreadsheets follow the filters; an unknown list is nothing', async () => {
    const file = await staffExports(manager, 'rentals', { q: '8001' });
    expect(file).toMatchObject({ rows: 6 });
    expect(file!.csv.split('\n')[0]).toContain('Building');
    expect((await staffExports(manager, 'orders', { q: '8001' }))!.rows).toBe(1);
    expect((await staffExports(manager, 'customers', { show: 'ordered' }))!.rows).toBeGreaterThan(0);
    expect(await staffExports(manager, 'secrets', {})).toBeNull();
  });
  test('customers are listed with what they spent', async () => {
    const { rows } = await withScope(manager, 'customers.read', (s) => listCustomers(s, cbbOrders, { filter: 'ordered', limit: 5 }));
    expect(rows[0].orders).toBeGreaterThan(0);
  });
});

describe('the live connection', () => {
  test('without credentials nothing is read; test mode never reads Shopify', async () => {
    const run = cbbModule.scheduledTasks!.find((t) => t.key === 'cbb.shopify-orders')!;
    expect(await withScope(manager, P.importsWrite, (s) => run.run(s, new Date()))).toBe('not connected');
    const sandbox = await ctxFor(USERS.cbbAdmin, 'cbb', 'sandbox');
    expect(await withScope(sandbox, P.importsWrite, (s) => syncInScope(s, shop))).toBe('live only');
    await expect(syncNow(manager, shop)).rejects.toThrow('not connected');
    await expect(syncNow(sandbox, shop)).rejects.toThrow('only read in Live');
    await expect(checkTotals(manager, shop)).rejects.toThrow('not connected');
  });
  test('it belongs to this business only', async () => {
    const other = await ctxFor(USERS.brmAdmin, 'brm');
    const asOther = { ...other, permissions: new Set([...other.permissions, P.importsWrite]) };
    expect(await withScope(asOther, P.importsWrite, (s) => syncInScope(s, shop))).toBe('not this business');
  });
  test('rentals never leave their own business or mode', async () => {
    const sandbox = await ctxFor(USERS.cbbAdmin, 'cbb', 'sandbox');
    const rows = await withScope(sandbox, P.rentalsRead, (s) => s.db.select().from(cbbRentals).where(and(s.where(cbbRentals), eq(cbbRentals.orderNumber, '8001'))));
    expect(rows).toEqual([]);
  });
});
