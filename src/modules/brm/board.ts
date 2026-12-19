/**
 * What each package needs next. Today, the route, the lists and every count read these answers, so
 * they can never disagree. No database code (board.test.ts).
 */
import { byRoom, areaOf, AREAS, type CampusArea } from '../_shared/campus/dorms';
import { addDays, dayDistance, localDay } from '../_shared/shop/days';
import { SLOW_DAYS, STALE_DAYS } from './rules';
import type { brmPackages } from './schema';

export type Package = typeof brmPackages.$inferSelect;
export type Read = Package & {
  /** Refunded before it arrived, or closed by hand. */
  closed: boolean;
  /** Arrived, and nobody knows whose order it is. */
  held: boolean;
  /** Promised for a day that has passed. */
  late: boolean;
  /** In the mailroom and promised for today or earlier. */
  deliverNow: boolean;
  /** Ordered long ago with nothing recorded: handled before the app, or it never came. */
  stale: boolean;
  /** Ordered some days ago and still not here. */
  slow: boolean;
  /** No building or room for a package that is here or coming. */
  needsPlace: boolean;
  refundedButHere: boolean;
};

export function readPackage(p: Package, today: string, timeZone: string): Read {
  const closed = p.status === 'canceled' || p.status === 'returned' || (p.canceledInShopify && p.status === 'expected');
  const waiting = p.status === 'expected' && !closed;
  const inHand = p.status === 'here' || p.status === 'out';
  const ordered = p.orderedAt ? localDay(p.orderedAt, timeZone) : today;
  const stale = waiting && ordered < addDays(today, -STALE_DAYS);
  const held = p.status === 'here' && !p.orderId;
  return {
    ...p,
    closed,
    held,
    stale,
    late: inHand && Boolean(p.dueOn) && p.dueOn! < today,
    deliverNow: p.status === 'here' && !held && !p.canceledInShopify && Boolean(p.dueOn) && p.dueOn! <= today,
    slow: waiting && !stale && ordered < addDays(today, -SLOW_DAYS),
    needsPlace: ((waiting && !stale) || inHand) && !held && (!p.building || !p.room),
    refundedButHere: p.canceledInShopify && inHand,
  };
}

export const placeOf = (p: Pick<Package, 'building' | 'room'>): string => (p.building ? (p.room ? `${p.building} ${p.room}` : `${p.building}, room missing`) : p.room ? `Room ${p.room}, building missing` : 'No dorm yet');

const areaRank = (building: string | null): number => AREAS.indexOf(areaOf(building));
/** Walking order: part of campus, building, room. */
export const byDoor = (a: Package, b: Package): number => areaRank(a.building) - areaRank(b.building) || (a.building ?? '~').localeCompare(b.building ?? '~') || byRoom(a, b) || (a.recipient ?? '').localeCompare(b.recipient ?? '');

/** One door to knock on: everything for the same person in the same room. */
export type Door = { key: string; building: string | null; room: string | null; recipient: string | null; packages: Package[] };
export const doorKey = (p: Package): string => [p.building, p.room, p.recipient].map((x) => (x ?? '').trim().toLowerCase()).join('|');

export function doorsOf(packages: Package[]): Door[] {
  const doors = new Map<string, Door>();
  for (const p of [...packages].sort(byDoor)) {
    const key = doorKey(p);
    const door = doors.get(key) ?? { key, building: p.building, room: p.room, recipient: p.recipient, packages: [] };
    doors.set(key, { ...door, packages: [...door.packages, p] });
  }
  return [...doors.values()];
}

export function byArea(doors: Door[]): { area: CampusArea; buildings: { building: string | null; doors: Door[] }[] }[] {
  return AREAS.map((area) => {
    const here = doors.filter((d) => areaOf(d.building) === area);
    const names = [...new Set(here.map((d) => d.building))];
    return { area, buildings: names.map((building) => ({ building, doors: here.filter((d) => d.building === building) })) };
  }).filter((group) => group.buildings.length > 0);
}

/** The words of a text message with a package's own details filled in. */
export function fillMessage(template: string, p: Pick<Package, 'recipient' | 'building' | 'room' | 'dueOn'>, today: string): string {
  const first = p.recipient?.trim().split(/[\s,]+/)[0] ?? 'there';
  const day = p.dueOn && p.dueOn > today ? dayDistance(p.dueOn, today) : 'today';
  return template.replaceAll('{name}', first).replaceAll('{place}', p.building ? `${p.building}${p.room ? ` ${p.room}` : ''}` : 'your dorm').replaceAll('{day}', day);
}
