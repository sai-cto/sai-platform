/**
 * Fake data for test mode (the sandbox) and the local demo database: a few dozen beds at every
 * step, with today's stops, a late one, an address to find and a damaged bed. Dates are counted
 * from today, so every page always has something on it. Never real names, emails or phone numbers.
 * Every table gets at least two rows (the automatic tests archive one and compare it with another).
 */
import { customerEntity } from '@/core/records/core-entities';
import type { Scope } from '@/core/db/scope';
import { fakePerson, seedRecords, seededRandom } from '@/core/sandbox/seeding';
import { addDays, localDay } from '../_shared/shop/days';
import type { ShopAddress, ShopLine } from '../_shared/shop/types';
import { seedMessages } from '../_shared/storefront/messages';
import { chargeEntity, messageEntity, noteEntity, orderEntity, rentalEntity, stockChangeEntity, stockEntity, syncEntity, termEntity, visitEntity } from './entities';
import { termKeyOf, type BedSize, type ReturnCondition } from './rules';

type Seed = { ordered: number; size: BedSize; place: [building: string, room: string] | null; state: 'new' | 'planned' | 'late' | 'out' | 'back' | 'unrecorded' | 'refunded'; visitIn?: number; crew?: string; condition?: ReturnCondition; last?: boolean; beds?: number; risk?: 'high' };
// prettier-ignore
const BEDS: Seed[] = [
  { ordered: 1, size: 'full', place: ['Mews Hall', '312'], state: 'new' },
  { ordered: 2, size: 'mid', place: null, state: 'new' },
  { ordered: 3, size: 'full', place: ['Toni Morrison Hall', '204'], state: 'new', risk: 'high' },
  { ordered: 4, size: 'full', place: ['Court-Kay-Bauer Hall', '118'], state: 'planned', visitIn: 0, crew: 'Example Crew' },
  { ordered: 4, size: 'mid', place: ['Court-Kay-Bauer Hall', '221'], state: 'planned', visitIn: 0, crew: 'Example Crew' },
  { ordered: 5, size: 'full', place: ['Mary Donlon Hall', '534'], state: 'planned', visitIn: 0 },
  { ordered: 6, size: 'full', place: ['William Keeton House', '410'], state: 'planned', visitIn: 2 },
  { ordered: 7, size: 'full', place: ['Hans Bethe House', '305'], state: 'late', visitIn: -1 },
  { ordered: 9, size: 'full', place: ['Low Rise 6', '6342'], state: 'new', beds: 2 },
  { ordered: 12, size: 'mid', place: ['Balch Hall', '3214'], state: 'refunded' },
  { ordered: 40, size: 'full', place: ['Clara Dickson Hall', '5414'], state: 'out' },
  { ordered: 42, size: 'full', place: ['Risley Residential College', '212'], state: 'out' },
  { ordered: 44, size: 'mid', place: ['Alice Cook House', '109'], state: 'out' },
  { ordered: 260, size: 'full', place: ['Flora Rose House', '417'], state: 'out', last: true },
  { ordered: 262, size: 'full', place: null, state: 'unrecorded', last: true },
  { ordered: 265, size: 'mid', place: ['Baker Tower', '22'], state: 'unrecorded', last: true },
  { ordered: 300, size: 'full', place: ['Carl Becker House', '231'], state: 'back', condition: 'damaged', last: true },
  { ordered: 301, size: 'full', place: ['Jameson Hall', '7102'], state: 'back', condition: 'good', last: true },
  { ordered: 302, size: 'mid', place: ['Schuyler House', '14'], state: 'back', condition: 'needs_cleaning', last: true },
];
const PRICE: Record<BedSize, number> = { full: 39500, mid: 33500 };
const SIZE_TEXT: Record<BedSize, string> = { full: 'Full XL (54" X 80" X 10")', mid: 'Mid Size (46" X 80" X 10")' };

/** The school year a day falls in: 2026 for anything from July 2026 to June 2027. */
const schoolYear = (day: string) => Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) >= 7 ? 0 : 1);
const termLabel = (year: number) => `Full Year '${String(year).slice(2)} - '${String(year + 1).slice(2)}`;
const address = (name: string, place: Seed['place']): ShopAddress => ({ name, company: null, address1: place ? `${place[0]} ${place[1]}` : '100 Example Street', address2: null, city: place ? 'Ithaca' : 'Example City', province: 'NY', zip: '00000', phone: null });

export async function seedDemoData(s: Scope): Promise<void> {
  const random = seededRandom(`${s.ctx.business.code}:${s.ctx.environment}`);
  const today = localDay(new Date(), s.ctx.business.timeZone);
  const at = (day: string) => new Date(`${day}T16:00:00Z`);
  const year = schoolYear(today);
  const label = (b: Seed) => termLabel(b.last ? year - 1 : year);

  const people = await seedRecords(s, customerEntity, BEDS.map((_, i) => ({ ...fakePerson(random, i + 1), kind: 'person' as const, externalRef: String(9_000_000 + i) })));
  const name = (i: number) => `${people[i].firstName} ${people[i].lastName}`;
  const terms = await seedRecords(s, termEntity, [
    { key: termKeyOf(termLabel(year)), label: termLabel(year), deliverFrom: `${year}-08-10`, deliverBy: addDays(today, 30), pickupFrom: addDays(today, 120), pickupBy: addDays(today, 130) },
    { key: termKeyOf(termLabel(year - 1)), label: termLabel(year - 1), deliverFrom: addDays(today, -300), deliverBy: addDays(today, -240), pickupFrom: addDays(today, -30), pickupBy: addDays(today, -5) },
  ]);

  const orders = await seedRecords(
    s,
    orderEntity,
    BEDS.map((b, i) => {
      const n = b.beds ?? 1;
      const lines: ShopLine[] = [{ lineId: String(7000 + i), title: 'Cornell Bigger Bed', variant: `${label(b)} / ${SIZE_TEXT[b.size]} / Sheets ($0.00)`, quantity: n, currentQuantity: b.state === 'refunded' ? 0 : n, netCents: PRICE[b.size] * n, properties: [] }];
      const refunded = b.state === 'refunded' ? PRICE[b.size] : 0;
      return { orderNumber: String(3001 + BEDS.length - i), placedAt: at(addDays(today, -b.ordered)), totalCents: PRICE[b.size] * n, refundedCents: refunded, financialStatus: refunded ? 'refunded' : 'paid', customerId: people[i].id, buyerName: name(i), buyerEmail: people[i].email, buyerPhone: people[i].phone, shipTo: address(name(i), b.place), shippingMethod: 'Free installation', risk: b.risk ?? ('low' as const), lines };
    }),
  );

  const rows = BEDS.flatMap((b, i) => Array.from({ length: b.beds ?? 1 }, (_, n) => ({ b, i, ordinal: n + 1 })));
  const rentals = await seedRecords(
    s,
    rentalEntity,
    rows.map(({ b, i, ordinal }) => {
      const delivered = addDays(today, -b.ordered + 3);
      const work =
        b.state === 'out' ? { stage: 'with_student' as const, deliveredOn: delivered }
        : b.state === 'back' ? { stage: 'returned' as const, deliveredOn: delivered, returnedOn: addDays(today, -6), condition: b.condition }
        : {};
      return { orderId: orders[i].id, orderNumber: orders[i].orderNumber, ordinal, lineKey: String(7000 + i), customerId: people[i].id, placedOn: addDays(today, -b.ordered), termId: terms[b.last ? 1 : 0].id, size: b.size, sheets: true, canceledInShopify: b.state === 'refunded', studentName: name(i), phone: people[i].phone, email: people[i].email, building: b.place?.[0] ?? null, room: b.place?.[1] ?? null, ...work };
    }),
  );
  const rentalOf = (seed: Seed) => rentals[rows.findIndex((r) => r.b === seed)].id;

  await seedRecords(s, visitEntity, [
    ...BEDS.filter((b) => b.visitIn !== undefined).map((b) => ({ rentalId: rentalOf(b), kind: 'delivery' as const, day: addDays(today, b.visitIn!), windowStart: '14:00', windowEnd: '17:00', crew: b.crew ?? null })),
    ...BEDS.filter((b) => b.state === 'out').map((b) => ({ rentalId: rentalOf(b), kind: 'delivery' as const, day: addDays(today, -b.ordered + 3), status: 'done' as const, finishedAt: at(addDays(today, -b.ordered + 3)), finishedBy: 'Example Crew' })),
  ]);
  const stock = await seedRecords(s, stockEntity, [
    { name: 'Full XL (54")', size: 'full' as const, owned: 24, countedOn: addDays(today, -20) },
    { name: 'Mid size (46")', size: 'mid' as const, owned: 10, countedOn: addDays(today, -20) },
    { name: 'Sheet sets', owned: 40, countedOn: addDays(today, -20) },
  ]);
  await seedRecords(s, stockChangeEntity, stock.map((i) => ({ stockId: i.id, ownedBefore: 0, ownedAfter: i.owned, reason: 'First count', byName: 'Example Manager' })));
  const damaged = BEDS.find((b) => b.condition === 'damaged')!;
  const late = BEDS.find((b) => b.state === 'late')!;
  await seedRecords(s, chargeEntity, [
    { rentalId: rentalOf(damaged), kind: 'damage' as const, amountCents: 30000, addedOn: addDays(today, -5), note: 'Frame cracked' },
    { rentalId: rentalOf(late), kind: 'missed_visit' as const, amountCents: 4999, addedOn: addDays(today, -1), status: 'waived' as const, settledOn: today },
  ]);
  await seedRecords(s, noteEntity, [
    { rentalId: rentalOf(BEDS[0]), body: 'Asked for a delivery after 3 PM.', authorName: 'Example Manager' },
    { customerId: people[0].id, body: 'Prefers a text over a call.', authorName: 'Example Manager' },
  ]);
  await seedRecords(s, messageEntity, seedMessages);
  await seedRecords(s, syncEntity, [
    { kind: 'customers_file' as const, byName: 'Example Manager', rowsRead: people.length, created: people.length },
    { kind: 'orders_file' as const, byName: 'Example Manager', rowsRead: orders.length, created: orders.length },
  ]);
}
