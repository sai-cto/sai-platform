/** The rules of the mailroom, as plain functions with no database code (rules.test.ts). */
import { addDays, isWeekend, localDay, localMinutes } from '../_shared/shop/days';
import { unitsKept } from '../_shared/shop/money';
import type { ShopLine } from '../_shared/shop/types';
import { readDorm, readRoom } from '../_shared/campus/dorms';

export type PackageSize = 'small' | 'medium' | 'large' | 'oversized';
export type PackageStatus = 'expected' | 'here' | 'out' | 'delivered' | 'returned' | 'canceled';
export type Service = 'same_day' | 'full_service';
export type Handover = 'person' | 'door';
export type ExtraStatus = 'owed' | 'paid' | 'waived';

export const SIZES: { key: PackageSize; label: string; help: string }[] = [
  { key: 'small', label: 'Small', help: 'up to 12 in' },
  { key: 'medium', label: 'Medium', help: 'up to 18 in' },
  { key: 'large', label: 'Large', help: 'up to 24 in' },
  { key: 'oversized', label: 'Oversized', help: 'over 24 in' },
];
export const sizeLabel = (size: PackageSize | null | undefined): string => SIZES.find((s) => s.key === size)?.label ?? 'Size not given';
const rank = (size: PackageSize) => SIZES.findIndex((s) => s.key === size);

export const STEPS: { key: PackageStatus; label: string }[] = [
  { key: 'expected', label: 'On its way to us' },
  { key: 'here', label: 'In the mailroom' },
  { key: 'out', label: 'Out for delivery' },
  { key: 'delivered', label: 'Delivered' },
];
export const statusLabel = (status: PackageStatus): string => STEPS.find((s) => s.key === status)?.label ?? (status === 'returned' ? 'Sent back' : 'Cancelled');

export const CARRIERS = ['UPS', 'FedEx', 'USPS', 'Amazon', 'DHL', 'OnTrac', 'Other'];

/** The customer's own words for the carrier ("Fedex Ground", "amazon logistics") as one of ours; null when none fits. */
export function readCarrier(text: string | null): string | null {
  const typed = (text ?? '').toLowerCase().replace(/[^a-z]/g, '');
  return CARRIERS.find((c) => c !== 'Other' && typed.includes(c.toLowerCase())) ?? (/postal|postoffice/.test(typed) ? 'USPS' : null);
}

// ---- tracking numbers ------------------------------------------------------------------------------

/** Scanners and people add spaces, dashes and (USPS) a "420 + ZIP" in front. None of that is the number. */
export function trackingKey(text: string | null | undefined): string | null {
  const plain = (text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const usps = /^420\d{5}(?:\d{4})?(9\d{19,21})$/.exec(plain);
  return (usps ? usps[1] : plain) || null;
}

/** A whole tracking number, and not "Jameson 7102" or somebody's order number: mostly digits, with no word in it. */
export const isTrackingNumber = (key: string | null): key is string =>
  key !== null && key.length >= 8 && key.replace(/\D/g, '').length * 2 >= key.length && (key.startsWith('1Z') || !/[A-Z]{4,}/.test(key));

const SHORTEST_ENDING = 10;

/** The same parcel? FedEx's barcode holds the printed number at its end, so a long enough ending counts. */
export function sameTracking(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.length >= SHORTEST_ENDING && long.endsWith(short);
}

/** The carrier a number clearly belongs to, or null. */
export function carrierOf(key: string | null): string | null {
  if (!key) return null;
  if (/^1Z[A-Z0-9]{16}$/.test(key)) return 'UPS';
  if (/^TB[ACM]\d{9,}$/.test(key)) return 'Amazon';
  if (/^9\d{19,21}$/.test(key) || /^[A-Z]{2}\d{9}US$/.test(key)) return 'USPS';
  if (/^[CD]\d{14}$/.test(key)) return 'OnTrac';
  if (/^\d{12}$|^\d{15}$|^\d{34}$/.test(key)) return 'FedEx';
  return null;
}

// ---- reading an order's packages -------------------------------------------------------------------

export type OrderedPackage = { lineKey: string; service: Service; paidSize: PackageSize | null; priceCents: number; carrier: string | null; tracking: string | null; trackingKey: string | null; building: string | null; room: string | null; /** The customer's own words for the hall. */ placeText: string | null };

const sizeIn = (text: string | null | undefined): PackageSize | null => (/over\s?size/i.test(text ?? '') ? 'oversized' : (SIZES.find((s) => new RegExp(`\\b${s.key}\\b`, 'i').test(text ?? ''))?.key ?? null));

export const isPackage = (line: Pick<ShopLine, 'title'>): boolean => /\b(package|parcel|delivery|box|over\s?size)/i.test(line.title) && !/\b(tip|fee|insurance|supplies)\b/i.test(line.title);

function answer(line: ShopLine, test: RegExp): string | null {
  return line.properties.find((p) => test.test(p.key))?.value.trim() || null;
}

type OrderFacts = { financialStatus: string; canceledAt: Date | null; refundedCents: number; lines: ShopLine[] };

/** One entry per package still on the order, with the answers the product page collected. */
export function packagesIn(order: OrderFacts): OrderedPackage[] {
  return order.lines.filter(isPackage).flatMap((line, at) => {
    const units = unitsKept(line, order);
    const typed = answer(line, /tracking/i);
    // "1Z…, TBA…" for two packages on one line: one number each.
    const numbers = (typed ?? '').split(/[,;\n]|\s+and\s+/i).map((t) => t.trim()).filter(Boolean);
    const placeText = answer(line, /dorm|building|hall|address/i);
    const roomText = answer(line, /room|apartment|suite/i);
    const given = answer(line, /carrier/i);
    return Array.from({ length: units }, (_, unit): OrderedPackage => {
      const tracking = numbers.length === units ? numbers[unit] : unit === 0 || !typed ? typed : null;
      const key = trackingKey(tracking);
      const usable = key && /\d{4,}/.test(key) ? key : null;
      return {
        lineKey: line.lineId ?? `line-${at + 1}`,
        service: /full\s+service/i.test(line.title) ? 'full_service' : 'same_day',
        paidSize: sizeIn(line.variant) ?? sizeIn(answer(line, /size/i)) ?? sizeIn(line.title),
        priceCents: line.quantity ? Math.round(line.netCents / line.quantity) : 0,
        carrier: readCarrier(given) ?? carrierOf(usable) ?? (given ? 'Other' : null),
        tracking,
        trackingKey: usable,
        building: readDorm(placeText) ?? placeText,
        room: readRoom(roomText) ?? roomText ?? readRoom(placeText),
        placeText,
      };
    });
  });
}

// ---- the promise -----------------------------------------------------------------------------------

export type Cutoffs = { weekday: string; weekend: string };
const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const isTime = (text: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(text);
export const cutoffFor = (day: string, cutoffs: Cutoffs): string => (isWeekend(day) ? cutoffs.weekend : cutoffs.weekday);

/** The day a package is promised for: the day it was both ordered and here, when that was before the cutoff; otherwise the next. */
export function dueDay(orderedAt: Date, receivedAt: Date, cutoffs: Cutoffs, timeZone: string): string {
  const ready = orderedAt > receivedAt ? orderedAt : receivedAt;
  const day = localDay(ready, timeZone);
  return localMinutes(ready, timeZone) <= minutesOf(cutoffFor(day, cutoffs)) ? day : addDays(day, 1);
}

/** Minutes until today's cutoff (negative once it has passed). */
export const minutesToCutoff = (now: Date, cutoffs: Cutoffs, timeZone: string): number => minutesOf(cutoffFor(localDay(now, timeZone), cutoffs)) - localMinutes(now, timeZone);

/** "2 h 15 min", "40 min". */
export function spell(minutes: number): string {
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h ? `${h} h` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}

// ---- sizes and extra money -------------------------------------------------------------------------

export type Prices = Record<PackageSize, number>;

/** What is still owed when a package turns out bigger than the size paid for. */
export function extraOwed(paid: PackageSize | null, actual: PackageSize | null, prices: Prices): number {
  if (!paid || !actual || rank(actual) <= rank(paid)) return 0;
  return Math.max(0, prices[actual] - prices[paid]);
}

/** An expected package this old was almost surely handled before the app was in use, or never came. */
export const STALE_DAYS = 14;
/** Ordered this long ago and still not here: worth asking the customer. */
export const SLOW_DAYS = 4;
