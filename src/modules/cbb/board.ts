/**
 * What each bed needs next, worked out from its rental, its term's dates and its planned visit.
 * Every list, count and to-do in the app reads these answers, so they can never disagree.
 * No database code (board.test.ts).
 */
import { deliveryLikelyDone, isOutOfUse, isPickupSeason, nextVisitFor, pickupOverdue, type TermDates, type VisitKind } from './rules';
import type { cbbOrders, cbbRentals, cbbTerms, cbbVisits } from './schema';

export type Rental = typeof cbbRentals.$inferSelect;
export type Term = typeof cbbTerms.$inferSelect;
export type Visit = typeof cbbVisits.$inferSelect;
export type Order = typeof cbbOrders.$inferSelect;

export type BedFacts = { rental: Rental; term: Term | null; visit: Visit | null; missed: number; risk: Order['risk']; /** The address as the buyer typed it. */ shipTo: Order['shipTo'] };
export type BedGroup = 'to_deliver' | 'with_student' | 'returned' | 'canceled';

export type Bed = BedFacts & {
  group: BedGroup;
  /** The visit it waits for, planned or not. */
  waitsFor: VisitKind | null;
  /** No building or room yet for a visit that is coming up. */
  needsAddress: boolean;
  /** Nothing recorded, but its delivery season is over: it very likely happened before the console. */
  likelyDelivered: boolean;
  toSchedule: boolean;
  /** Planned for a day that has passed, and nobody said how it went. */
  late: boolean;
  /** Its pickup season is over. */
  overdue: boolean;
  /** Refunded or cancelled in Shopify while the student still has the bed. */
  refundedButOut: boolean;
  outOfUse: boolean;
};

const datesOf = (term: Term | null): TermDates | undefined => (term ? { deliverFrom: term.deliverFrom, deliverBy: term.deliverBy, pickupFrom: term.pickupFrom, pickupBy: term.pickupBy } : undefined);

export function groupOf(rental: Pick<Rental, 'stage' | 'canceledInShopify'>): BedGroup {
  if (rental.stage === 'canceled') return 'canceled';
  if (rental.canceledInShopify && rental.stage === 'to_deliver') return 'canceled';
  return rental.stage;
}

export function readBed(facts: BedFacts, today: string): Bed {
  const { rental, term, visit } = facts;
  const group = groupOf(rental);
  const waiting = { placedOn: rental.placedOn, termLabel: term?.label ?? null };
  const open = group === 'to_deliver' || group === 'with_student';
  const likelyDelivered = group === 'to_deliver' && !visit && deliveryLikelyDone(waiting, datesOf(term), today);
  const refundedButOut = group === 'with_student' && rental.canceledInShopify;
  const overdue = group === 'with_student' && pickupOverdue(waiting, datesOf(term), today);
  const pickupDue = group === 'with_student' && (refundedButOut || overdue || isPickupSeason(datesOf(term), today));
  return {
    ...facts,
    group,
    waitsFor: open ? nextVisitFor(rental.stage) : null,
    needsAddress: ((group === 'to_deliver' && !likelyDelivered) || pickupDue) && (!rental.building || !rental.room),
    likelyDelivered,
    toSchedule: !visit && ((group === 'to_deliver' && !likelyDelivered) || pickupDue),
    late: Boolean(open && visit && visit.day < today),
    overdue,
    refundedButOut,
    outOfUse: group === 'returned' && isOutOfUse(rental.condition) && !rental.conditionOutcome,
  };
}

export const FILTERS = [
  { key: 'open', label: 'All active', test: (b: Bed) => b.group === 'to_deliver' || b.group === 'with_student' },
  { key: 'to-deliver', label: 'To deliver', test: (b: Bed) => b.group === 'to_deliver' && !b.likelyDelivered },
  { key: 'no-record', label: 'Delivery not recorded', test: (b: Bed) => b.likelyDelivered },
  { key: 'to-schedule', label: 'To schedule', test: (b: Bed) => b.toSchedule },
  { key: 'address', label: 'Address needed', test: (b: Bed) => b.needsAddress },
  { key: 'with-student', label: 'With students', test: (b: Bed) => b.group === 'with_student' },
  { key: 'overdue', label: 'Overdue', test: (b: Bed) => b.overdue || b.refundedButOut },
  { key: 'returned', label: 'Picked up', test: (b: Bed) => b.group === 'returned' },
  { key: 'canceled', label: 'Cancelled', test: (b: Bed) => b.group === 'canceled' },
] as const;
export type FilterKey = (typeof FILTERS)[number]['key'];
export const filterKey = (text: string | undefined): FilterKey => FILTERS.find((f) => f.key === text)?.key ?? 'open';

export const countBeds = (beds: Bed[]): Record<FilterKey, number> => Object.fromEntries(FILTERS.map((f) => [f.key, beds.filter(f.test).length])) as Record<FilterKey, number>;

const LOWER = (text: string | null | undefined) => (text ?? '').toLowerCase();
/** Finds a bed by order number, student, email, phone, building or room. */
export function matches(bed: Bed, query: string): boolean {
  const typed = LOWER(query).trim();
  if (!typed) return true;
  const r = bed.rental;
  const phone = (r.phone ?? '').replace(/\D/g, '');
  const digits = typed.replace(/\D/g, '');
  if (digits.length >= 4 && phone.includes(digits)) return true;
  // Word by word, so "donlon 534" finds Mary Donlon Hall 534.
  const about = [r.orderNumber, r.studentName, r.email, r.building, r.room].map(LOWER).join('\n');
  return typed.split(/\s+/).every((word) => about.includes(word.replace(/^#/, '')));
}

/** "2 Full XL, 1 Mid, 3 sheet sets": what to load before leaving. */
export function loadList(beds: Bed[]): { size: string; count: number }[] {
  const count = (label: string, test: (b: Bed) => boolean) => ({ size: label, count: beds.filter(test).length });
  return [count('Full XL', (b) => b.rental.size === 'full'), count('Mid', (b) => b.rental.size === 'mid'), count('size not given', (b) => !b.rental.size), count('sheet sets', (b) => b.rental.sheets === true)].filter((row) => row.count > 0);
}
