/**
 * Fake data for test mode (the sandbox) and the local demo database: a day in the mailroom, with
 * packages at every step, a held one, a late one, a missing room and some weeks of history. Dates
 * are counted from today. Never real names, emails or phone numbers.
 * Every table gets at least two rows (the automatic tests archive one and compare it with another).
 */
import { customerEntity } from '@/core/records/core-entities';
import type { Scope } from '@/core/db/scope';
import { fakePerson, seedRecords, seededRandom } from '@/core/sandbox/seeding';
import { addDays, localDay } from '../_shared/shop/days';
import type { ShopLine } from '../_shared/shop/types';
import { seedMessages } from '../_shared/storefront/messages';
import { attemptEntity, messageEntity, noteEntity, orderEntity, packageEntity, runEntity, syncEntity } from './entities';
import { SIZES, carrierOf, trackingKey, type PackageSize, type PackageStatus } from './rules';

type Seed = { ordered: number; size: PackageSize; place: [building: string, room: string | null]; status: PackageStatus; due?: number; shelf?: string; actual?: PackageSize; noNumber?: boolean; risk?: 'high'; refunded?: boolean; person?: number };
const PRICE: Record<PackageSize, number> = { small: 800, medium: 1000, large: 1400, oversized: 2000 };
// prettier-ignore
const TODAY: Seed[] = [
  { ordered: 0, size: 'medium', place: ['Mews Hall', '312'], status: 'here', due: 0, shelf: 'A1' },
  { ordered: 0, size: 'small', place: ['Mews Hall', '312'], status: 'here', due: 0, shelf: 'A1', person: 0 },
  { ordered: 0, size: 'small', place: ['Toni Morrison Hall', '204'], status: 'here', due: 0, shelf: 'A2', actual: 'large' },
  { ordered: 1, size: 'large', place: ['Hans Bethe House', '305'], status: 'here', due: -1, shelf: 'B1' },
  { ordered: 1, size: 'medium', place: ['Clara Dickson Hall', null], status: 'here', due: 0, shelf: 'A3' },
  { ordered: 0, size: 'oversized', place: ['Ganędagǫ: Hall', '415'], status: 'here', due: 1, shelf: 'Floor' },
  { ordered: 0, size: 'medium', place: ['Alice Cook House', '109'], status: 'expected' },
  { ordered: 1, size: 'small', place: ['Mary Donlon Hall', '534'], status: 'expected' },
  { ordered: 1, size: 'large', place: ['Jameson Hall', '7102'], status: 'expected', noNumber: true },
  { ordered: 6, size: 'medium', place: ['Balch Hall', '3214'], status: 'expected' },
  { ordered: 0, size: 'large', place: ['Carl Becker House', '231'], status: 'expected', risk: 'high' },
  { ordered: 3, size: 'small', place: ['Low Rise 6', '6342'], status: 'expected', refunded: true },
  { ordered: 30, size: 'medium', place: ['Risley Residential College', '212'], status: 'expected' },
  { ordered: 33, size: 'small', place: ['Schuyler House', '14'], status: 'expected' },
];
const DORMS: [string, string][] = [['Mews Hall', '118'], ['William Keeton House', '410'], ['Court-Kay-Bauer Hall', '221'], ['Flora Rose House', '417'], ['Baker Tower', '22']];
const PAST: Seed[] = Array.from({ length: 24 }, (_, i): Seed => ({ ordered: 1 + i * 3, size: SIZES[i % 4].key, place: DORMS[i % DORMS.length], status: 'delivered', due: -(1 + i * 3) }));

export async function seedDemoData(s: Scope): Promise<void> {
  const random = seededRandom(`${s.ctx.business.code}:${s.ctx.environment}`);
  const zone = s.ctx.business.timeZone;
  const today = localDay(new Date(), zone);
  const at = (day: string, time = '15:00') => new Date(`${day}T${time}:00Z`);
  const all = [...TODAY, ...PAST];
  const runner = 'Example Runner';

  const people = await seedRecords(s, customerEntity, Array.from({ length: 18 }, (_, i) => ({ ...fakePerson(random, i + 1), kind: 'person' as const, externalRef: String(8_000_000 + i) })));
  const personOf = (seed: Seed, i: number) => people[seed.person ?? i % people.length];
  const name = (seed: Seed, i: number) => `${personOf(seed, i).firstName} ${personOf(seed, i).lastName}`;
  const number = (i: number) => `TBA${String(333_000_000_000 + i * 7919)}`;

  const orders = await seedRecords(s, orderEntity, all.map((p, i) => {
    const typed = p.noNumber ? 'Not yet' : number(i);
    const properties = Object.entries({ 'Package size': SIZES.find((x) => x.key === p.size)!.label, Carrier: 'Amazon', 'Tracking number': typed, 'Dorm / building': p.place[0], 'Room number': p.place[1] ?? '', 'Waiver agreed': 'Yes' }).map(([key, value]) => ({ key, value }));
    const lines: ShopLine[] = [{ lineId: String(6000 + i), title: 'Same Day Package Delivery', variant: SIZES.find((x) => x.key === p.size)!.label, quantity: 1, currentQuantity: p.refunded ? 0 : 1, netCents: PRICE[p.size], properties }];
    const done = p.status === 'delivered';
    return { orderNumber: String(2100 - i), placedAt: at(addDays(today, -p.ordered)), totalCents: PRICE[p.size], refundedCents: p.refunded ? PRICE[p.size] : 0, financialStatus: p.refunded ? 'refunded' : 'paid', fulfillmentStatus: done ? 'fulfilled' : 'unfulfilled', customerId: personOf(p, i).id, buyerName: name(p, i), buyerEmail: personOf(p, i).email, buyerPhone: personOf(p, i).phone, risk: p.risk ?? ('low' as const), lines };
  }));

  const runs = await seedRecords(s, runEntity, [1, 4, 7].map((ago) => ({ day: addDays(today, -ago), runner, startedAt: at(addDays(today, -ago), '23:10'), finishedAt: at(addDays(today, -ago), '23:55') })));
  const packages = await seedRecords(s, packageEntity, all.map((p, i) => {
    const typed = p.noNumber ? 'Not yet' : number(i);
    const day = addDays(today, -p.ordered);
    const arrived = p.status !== 'expected';
    const done = p.status === 'delivered';
    const extra = p.actual ? PRICE[p.actual] - PRICE[p.size] : 0;
    return {
      orderId: orders[i].id, orderNumber: orders[i].orderNumber, lineKey: String(6000 + i), customerId: personOf(p, i).id, orderedAt: at(day), paidSize: p.size, priceCents: PRICE[p.size], canceledInShopify: Boolean(p.refunded),
      recipient: name(p, i), phone: personOf(p, i).phone, email: personOf(p, i).email, carrier: 'Amazon', tracking: typed, trackingKey: p.noNumber ? null : trackingKey(typed), building: p.place[0], room: p.place[1],
      status: p.status, shelf: p.shelf ?? null, actualSize: arrived ? (p.actual ?? p.size) : null, extraCents: extra, extraStatus: extra ? ('owed' as const) : null,
      receivedAt: arrived ? at(day, '16:30') : null, receivedBy: arrived ? runner : null, dueOn: arrived ? addDays(today, p.due ?? 0) : null,
      // Two of the older ones were a day late, so the on-time figure is not a perfect 100.
      deliveredAt: done ? at(addDays(day, i % 12 === 0 ? 1 : 0), '23:30') : null, deliveredBy: done ? runner : null, handover: done ? ((i % 2 ? 'door' : 'person') as 'door' | 'person') : null, runId: done ? (runs.find((r) => r.day === day)?.id ?? null) : null,
    };
  }));
  await seedRecords(s, packageEntity, ['1Z999AA10123456784', '334010442113'].map((tracking, i) => ({ status: 'here' as const, recipient: i ? null : 'Sample Student', carrier: carrierOf(tracking), tracking, trackingKey: tracking, actualSize: 'medium' as const, shelf: 'Held', receivedAt: at(addDays(today, -i)), receivedBy: runner })));
  await seedRecords(s, attemptEntity, [
    { packageId: packages[3].id, runId: runs[0].id, at: at(addDays(today, -1), '23:40'), byName: runner, reason: 'Nobody home' },
    { packageId: packages[15].id, at: at(addDays(today, -4), '23:20'), byName: runner, reason: 'Could not get into the building' },
  ]);
  await seedRecords(s, noteEntity, [
    { packageId: packages[4].id, body: 'Asked for the room number.', authorName: 'Example Manager' },
    { customerId: people[0].id, body: 'Roommate can take packages.', authorName: 'Example Manager' },
  ]);
  await seedRecords(s, messageEntity, seedMessages);
  await seedRecords(s, syncEntity, [
    { kind: 'customers_file' as const, byName: 'Example Manager', rowsRead: people.length, created: people.length },
    { kind: 'orders_file' as const, byName: 'Example Manager', rowsRead: orders.length, created: orders.length },
  ]);
}
