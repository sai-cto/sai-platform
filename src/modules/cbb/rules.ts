/** The rules of renting beds, as plain functions with no database code (rules.test.ts). */
import { addDays, daysBetween } from '../_shared/shop/days';
import { unitsKept } from '../_shared/shop/money';
import type { ShopLine } from '../_shared/shop/types';

export type BedSize = 'mid' | 'full';
export type RentalStage = 'to_deliver' | 'with_student' | 'returned' | 'canceled';
export type VisitKind = 'delivery' | 'pickup';
export type VisitStatus = 'scheduled' | 'done' | 'missed' | 'canceled';
export type ReturnCondition = 'good' | 'needs_cleaning' | 'damaged' | 'missing';
export type ChargeKind = 'damage' | 'missed_visit' | 'custom_pickup' | 'senior_extension' | 'cleaning' | 'other';
export type ChargeStatus = 'owed' | 'paid' | 'waived';

export const SIZES: { key: BedSize; label: string; short: string }[] = [
  { key: 'mid', label: 'Mid size (46")', short: 'Mid' },
  { key: 'full', label: 'Full XL (54")', short: 'Full XL' },
];
export const sizeLabel = (size: BedSize | null | undefined): string => SIZES.find((s) => s.key === size)?.label ?? 'Size not given';
export const sizeShort = (size: BedSize | null | undefined): string => SIZES.find((s) => s.key === size)?.short ?? 'Size?';

export const STAGES: { key: RentalStage; label: string }[] = [
  { key: 'to_deliver', label: 'To deliver' },
  { key: 'with_student', label: 'With the student' },
  { key: 'returned', label: 'Picked up' },
];
export const stageLabel = (stage: RentalStage): string => (stage === 'canceled' ? 'Cancelled' : STAGES.find((s) => s.key === stage)!.label);

export const CONDITIONS: { key: ReturnCondition; label: string; help: string }[] = [
  { key: 'good', label: 'Good', help: 'Goes back in stock' },
  { key: 'needs_cleaning', label: 'Needs cleaning', help: 'Back in stock once it is clean' },
  { key: 'damaged', label: 'Damaged', help: 'Set aside, not rented out again' },
  { key: 'missing', label: 'Missing', help: 'Not there to pick up' },
];
export const conditionLabel = (c: ReturnCondition | null): string => CONDITIONS.find((x) => x.key === c)?.label ?? 'Not recorded';
/** Conditions that take a bed out of use until somebody fixes, cleans or writes it off. */
export const isOutOfUse = (c: ReturnCondition | null): boolean => c !== null && c !== 'good';

export const CHARGE_LABELS: Record<ChargeKind, string> = {
  damage: 'Damaged or missing bed',
  missed_visit: 'Missed delivery or pickup',
  custom_pickup: 'Custom pickup time',
  senior_extension: 'Senior extension',
  cleaning: 'Cleaning',
  other: 'Other',
};

// ---- reading an order's beds -----------------------------------------------------------------------

export type Bed = { lineKey: string; termKey: string | null; termLabel: string | null; size: BedSize | null; sheets: boolean | null };

const TERM = /\b(year|fall|spring|summer|winter|semester|term)\b|'\s?\d{2}\b/i;

/** "full-year-26-27": the same term however it was typed or spaced. */
export const termKeyOf = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function sizeIn(text: string): BedSize | null {
  if (/\bmid\b|\b46\b/i.test(text)) return 'mid';
  if (/\bfull\b|\b54\b/i.test(text)) return 'full';
  return null;
}

/** `Full Year '26 - '27 / Mid Size (46" X 80" X 10") / Sheets ($0.00)` → its term, size and sheets. */
export function readVariant(title: string, variant: string | null): Omit<Bed, 'lineKey'> {
  const parts = (variant ?? '').split(/\s+\/\s+/).map((p) => p.trim()).filter(Boolean);
  const term = parts.find((p) => TERM.test(p) && !/sheet/i.test(p)) ?? null;
  const sheets = parts.find((p) => /sheet/i.test(p));
  // "Full Year" is a term, never a size.
  const rest = parts.filter((p) => p !== term && p !== sheets);
  return {
    termKey: term ? termKeyOf(term) : null,
    termLabel: term,
    size: rest.map(sizeIn).find(Boolean) ?? sizeIn(title.replace(/full\s+year/gi, '')),
    sheets: sheets === undefined ? null : !/\b(no|without)\b/i.test(sheets),
  };
}

/** Fees and extras are sold next to a bed, but are not one. */
export const isBed = (line: Pick<ShopLine, 'title' | 'variant'>): boolean =>
  !/\b(fee|insurance|cleaning|tip|deposit)\b/i.test(line.title) && (/\bbeds?\b/i.test(line.title) || readVariant(line.title, line.variant).size !== null);

type OrderFacts = { financialStatus: string; canceledAt: Date | null; refundedCents: number; lines: ShopLine[] };

/** One entry per bed still on the order: six beds on one line are six beds to deliver. */
export function bedsIn(order: OrderFacts): Bed[] {
  return order.lines.flatMap((line, at) => (isBed(line) ? Array.from({ length: unitsKept(line, order) }, () => ({ lineKey: line.lineId ?? `line-${at + 1}`, ...readVariant(line.title, line.variant) })) : []));
}

// ---- terms -----------------------------------------------------------------------------------------

export type TermDates = { deliverFrom: string | null; deliverBy: string | null; pickupFrom: string | null; pickupBy: string | null };

/**
 * Days by which a term's deliveries and pickups are surely over, worked out from its name alone:
 * used only to ask "did this already happen?", never saved and never shown as the term's dates.
 */
export function roughTermEnds(label: string | null): { delivered: string; pickedUp: string } | null {
  const years = [...(label ?? '').matchAll(/(?:20|')\s?(\d{2})\b/g)].map((m) => 2000 + Number(m[1]));
  if (!label || !years.length) return null;
  const [first, last] = [years[0], years.at(-1)!];
  if (/\bspring\b/i.test(label) && !/\bfall\b/i.test(label)) return { delivered: `${last}-03-01`, pickedUp: `${last}-06-30` };
  if (/\bsummer\b/i.test(label)) return { delivered: `${first}-07-01`, pickedUp: `${first}-08-31` };
  if (/\bfall\b/i.test(label) && !/\bspring\b/i.test(label)) return { delivered: `${first}-09-30`, pickedUp: `${first + 1}-01-31` };
  const ends = last > first ? last : first + 1;
  return { delivered: `${first}-09-30`, pickedUp: `${ends}-06-30` };
}

const GRACE_DAYS = 21;

type Waiting = { placedOn: string; termLabel: string | null };

/** Bought for a delivery season that is over, with nothing recorded: it very likely happened before the console did. */
export function deliveryLikelyDone(rental: Waiting, dates: TermDates | undefined, today: string): boolean {
  const over = dates?.deliverBy ?? roughTermEnds(rental.termLabel)?.delivered;
  // Bought after the season was over: that one is simply late, and still has to be delivered.
  return Boolean(over) && today > over! && rental.placedOn <= over! && daysBetween(rental.placedOn, today) > GRACE_DAYS;
}

/** Its pickup season is over and nobody recorded a pickup. */
export function pickupOverdue(rental: Waiting, dates: TermDates | undefined, today: string): boolean {
  const over = dates?.pickupBy ?? roughTermEnds(rental.termLabel)?.pickedUp;
  return Boolean(over) && today > over!;
}

/** Days before the pickup season opens that its beds start showing as "to schedule". */
export const PICKUP_LEAD_DAYS = 21;
export const isPickupSeason = (dates: TermDates | undefined, today: string): boolean => Boolean(dates?.pickupFrom) && today >= addDays(dates!.pickupFrom!, -PICKUP_LEAD_DAYS);

/** The last day the student may give the bed back for a refund; null before it is delivered or once that is over. */
export function refundUntil(deliveredOn: string | null, returnDays: number, today: string): string | null {
  if (!deliveredOn || returnDays <= 0) return null;
  const last = addDays(deliveredOn, returnDays);
  return last >= today ? last : null;
}

// ---- visits ----------------------------------------------------------------------------------------

export const visitVerb = (kind: VisitKind): string => (kind === 'delivery' ? 'Deliver' : 'Pick up');
export const visitNoun = (kind: VisitKind): string => (kind === 'delivery' ? 'Delivery' : 'Pickup');

/** Which visit a bed is waiting for next. */
export const nextVisitFor = (stage: RentalStage): VisitKind | null => (stage === 'to_deliver' ? 'delivery' : stage === 'with_student' ? 'pickup' : null);

export const isTime = (text: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(text);

// ---- stock -----------------------------------------------------------------------------------------

export type StockNumbers = { owned: number; outOfUse: number; withStudents: number; toDeliver: number };
/** In the storage room right now, and what is left once every paid order has its bed. */
export function stockLeft(n: StockNumbers): { onHand: number; free: number } {
  const onHand = n.owned - n.outOfUse - n.withStudents;
  return { onHand, free: onHand - n.toDeliver };
}
