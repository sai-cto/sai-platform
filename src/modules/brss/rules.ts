/**
 * BRSS business rules as pure functions: no database, no clock (callers pass "now").
 * Each rule reproduces what Salesforce did; the numbers come from the settings and the price
 * list, never from this file. Money is integer cents. tests/integration/brss-rules.test.ts has
 * one case per rule with the same figures as the Salesforce tests.
 */
import { CLOSED_APPOINTMENT_STATUSES, OFF_CAMPUS_BUILDINGS, TIME_WINDOWS, TIME_ZONE } from './constants';
import type { AppointmentStatus, AppointmentType, ArticleStatus, ArticleType, LineKind, OrderStatus, OrderType } from './schema';

// ---- money -----------------------------------------------------------------------------------

/** Round half up to a whole cent (Salesforce: setScale(2, HALF_UP)). */
export function roundCents(value: number): number {
  return Math.sign(value) * Math.floor(Math.abs(value) + 0.5 + 1e-9);
}

/** unit price × quantity, quantity in hundredths (150 = 1.5). */
export function lineTotalCents(unitPriceCents: number, quantityHundredths: number): number {
  return roundCents((unitPriceCents * quantityHundredths) / 100);
}

export type Amounts = { subtotalCents: number; discountCents: number; taxCents: number; tipCents: number; totalCents: number };

/**
 * Subtotal → discount → tax → tip → total, exactly as the crew checkout did:
 * the discount is capped at maxDiscountPercent of the subtotal, tax is on (subtotal − discount),
 * the tip is not taxed.
 */
export function computeAmounts(input: {
  subtotalCents: number;
  discountCents?: number;
  /** 100 for managers, the setting for crew. */
  maxDiscountPercent?: number;
  taxPercent: number;
  tipCents?: number;
  taxed?: boolean;
}): Amounts {
  const subtotalCents = Math.max(0, Math.round(input.subtotalCents));
  const maxPercent = Math.min(Math.max(input.maxDiscountPercent ?? 0, 0), 100);
  const maxDiscount = roundCents((subtotalCents * maxPercent) / 100);
  const discountCents = Math.min(Math.max(Math.round(input.discountCents ?? 0), 0), maxDiscount);
  const taxCents = input.taxed === false ? 0 : roundCents(((subtotalCents - discountCents) * input.taxPercent) / 100);
  const tipCents = Math.max(0, Math.round(input.tipCents ?? 0));
  return { subtotalCents, discountCents, taxCents, tipCents, totalCents: subtotalCents + taxCents + tipCents - discountCents };
}

/** The tip pre-filled on the crew screen: a percentage of the subtotal BEFORE any discount. */
export function suggestedTipCents(subtotalCents: number, minTipPercent: number): number {
  return roundCents((subtotalCents * minTipPercent) / 100);
}

/**
 * The tip after the subtotal changes (Salesforce applyMinimumTip): re-suggested when the
 * subtotal changed and the current tip is below the suggestion; a higher tip is always kept,
 * and a lower one typed by the crew is kept while the subtotal is unchanged.
 */
export function applySuggestedTip(input: { subtotalCents: number; tipCents: number; lastPrefillSubtotalCents: number | null; minTipPercent: number }): number {
  const suggested = suggestedTipCents(input.subtotalCents, input.minTipPercent);
  if (input.subtotalCents !== input.lastPrefillSubtotalCents && input.tipCents < suggested) return suggested;
  return input.tipCents;
}

/** A fee plus tax: what a late-change or no-show fee comes to. */
export function feeWithTaxCents(feeCents: number, taxPercent: number): number {
  return computeAmounts({ subtotalCents: feeCents, taxPercent }).totalCents;
}

/** "Subtotal = … Discount = … Tax = … Tip = … Total = …" kept on each payment, as before. */
export function amountDescription(a: Amounts): string {
  const d = (cents: number) => (cents / 100).toFixed(2);
  return `Subtotal = ${d(a.subtotalCents)}\nDiscount = ${d(a.discountCents)}\nTax = ${d(a.taxCents)}\nTip = ${d(a.tipCents)}\nTotal = ${d(a.totalCents)}`;
}

/** Reads the text above back (payments imported from Salesforce). */
export function parseAmountDescription(text: string | null | undefined): Partial<Amounts> {
  if (!text) return {};
  const read = (label: string) => {
    const match = new RegExp(`\\b${label}\\s*=\\s*\\$?(-?[\\d,]*\\.?\\d+)`, 'i').exec(text);
    return match ? roundCents(Number(match[1].replace(/,/g, '')) * 100) : undefined;
  };
  return { subtotalCents: read('Subtotal'), discountCents: read('Discount'), taxCents: read('Tax'), tipCents: read('Tip'), totalCents: read('Total') };
}

// ---- weight ----------------------------------------------------------------------------------

/**
 * Billable weight: the larger of the scale weight and length × width × height ÷ divisor,
 * rounded up. Salesforce charged with divisor 139 (its stored formula); see decision log.
 */
export function billableWeight(input: { weightLbs?: number | null; lengthIn?: number | null; widthIn?: number | null; heightIn?: number | null }, divisor = 139): number {
  const dimensional = ((input.lengthIn ?? 0) * (input.widthIn ?? 0) * (input.heightIn ?? 0)) / divisor;
  return Math.max(0, Math.ceil(Math.max(input.weightLbs ?? 0, dimensional) - 1e-9));
}

export const BILLABLE_WEIGHT_ERROR = 'Billable weight must be within 1-150 lbs range.';

export function isOverweight(billable: number, thresholdLbs = 70): boolean {
  return billable >= thresholdLbs;
}

// ---- storage lines ---------------------------------------------------------------------------

export type TermProduct = { termMonths: number; isOverweight: boolean; productId: string; priceCents: number };

/** The per-pound storage product for a term: the exact term, else the nearest SHORTER one. */
export function pickTermProduct(rows: TermProduct[], termMonths: number, overweight: boolean): TermProduct | null {
  const candidates = rows.filter((row) => row.isOverweight === overweight && row.termMonths <= termMonths);
  if (candidates.length === 0) return null;
  return candidates.reduce((best, row) => (row.termMonths > best.termMonths ? row : best));
}

export type PricedLine = { productId: string | null; unitPriceCents: number; quantityHundredths: number; description: string };

/**
 * The storage charge for one item (always quantity 1):
 *  - standard box: the term product's per-pound price × billable weight (already for the whole term)
 *  - "Other" non-boxed item: the price the crew typed, once, never × the term
 *  - any other non-boxed item and a flat-rate box: the monthly price × the term
 * Returns null when no line should be made (no term, or no term product).
 */
export function storageLine(input: {
  type: ArticleType;
  billableWeight: number | null;
  product: { id: string; name: string; priceCents: number; isOther: boolean } | null;
  otherStoragePriceCents: number | null;
  termMonths: number | null;
  termProducts: (TermProduct & { name: string })[];
  overweightThresholdLbs?: number;
}): PricedLine | null {
  const term = input.termMonths ?? 0;
  if (!(term > 0)) return null;
  if (input.type === 'standard_box') {
    const weight = input.billableWeight ?? 0;
    const row = pickTermProduct(input.termProducts, term, isOverweight(weight, input.overweightThresholdLbs));
    if (!row) return null;
    const name = input.termProducts.find((p) => p.productId === row.productId)?.name ?? 'Storage';
    return { productId: row.productId, unitPriceCents: roundCents(row.priceCents * weight), quantityHundredths: 100, description: `${name} (${weight} lb)` };
  }
  if (!input.product) return null;
  if (input.product.isOther)
    return { productId: input.product.id, unitPriceCents: input.otherStoragePriceCents ?? 0, quantityHundredths: 100, description: `${input.product.name} (price for the whole term)` };
  return { productId: input.product.id, unitPriceCents: input.product.priceCents * term, quantityHundredths: 100, description: `${input.product.name} (${term} months)` };
}

// ---- shipping --------------------------------------------------------------------------------

export type ZipZoneRow = { zipLow: string; zipHigh: string; zone: number };

/**
 * FedEx zone for a zip: an exact 5-digit range wins, then the 3-digit prefix. ZIP+4 is
 * accepted ("98101-1234"). Null when there is no match or the zip is not numeric.
 */
export function zoneForZip(zip: string | null | undefined, rows: ZipZoneRow[]): number | null {
  const zip5 = (zip ?? '').trim().slice(0, 5);
  if (zip5.length < 3 || !/^\d+$/.test(zip5)) return null;
  const within = (value: number, row: ZipZoneRow) => Number(row.zipLow) <= value && value <= Number(row.zipHigh);
  if (zip5.length === 5) {
    const exact = rows.find((row) => Number(row.zipLow) >= 1000 && within(Number(zip5), row));
    if (exact) return exact.zone;
  }
  const prefix = Number(zip5.slice(0, 3));
  const byPrefix = rows.find((row) => Number(row.zipLow) < 1000 && within(prefix, row));
  return byPrefix ? byPrefix.zone : null;
}

export type ZoneRate = { zone: number; weightLbs: number; shipHomeCents: number | null; shipCornellCents: number | null };

/** The ship-home price of one box: the exact zone and whole-pound row, no fallback. */
export function shipHomeRateCents(zone: number | null, weight: number, rates: ZoneRate[]): number | null {
  if (zone == null) return null;
  return rates.find((rate) => rate.zone === zone && rate.weightLbs === weight)?.shipHomeCents ?? null;
}

/**
 * Ship-home lines for an order's standard boxes. A box is never shipped for $0: a box with no
 * rate (or a $0 rate) gets no line and the crew is stopped with the message returned here.
 */
export function shipHomeLines(input: { zone: number | null; boxes: { articleId: string; billableWeight: number }[]; rates: ZoneRate[] }): {
  lines: { articleId: string; unitPriceCents: number }[];
  error: string | null;
} {
  if (input.boxes.length === 0) return { lines: [], error: null };
  if (input.zone == null)
    return { lines: [], error: "Shipping can't be priced: there is no shipping zone for this order's ship-home zip code. Please call a manager before you charge." };
  const lines: { articleId: string; unitPriceCents: number }[] = [];
  const unpriced: number[] = [];
  for (const box of input.boxes) {
    const rate = shipHomeRateCents(input.zone, box.billableWeight, input.rates);
    if (rate != null && rate > 0) lines.push({ articleId: box.articleId, unitPriceCents: rate });
    else unpriced.push(box.billableWeight);
  }
  const error =
    unpriced.length === 0
      ? null
      : `Shipping can't be priced for ${unpriced.length} standard box(es) (${unpriced.join(', ')} lb) to zone ${input.zone}: there is no shipping rate for that zone and weight. Please call a manager before you charge.`;
  return { lines, error };
}

// ---- insurance -------------------------------------------------------------------------------

export type InsuranceSettings = { insuranceBaseCoverCents: number; insuranceStepCents: number; insurancePricePerStepCents: number; insuranceMaxCoverCents: number };

/** The most extra cover per item that can be bought (default $1,900 above the included $100). */
export function maxExtraCoverCents(s: InsuranceSettings): number {
  const max = s.insuranceMaxCoverCents >= s.insuranceBaseCoverCents ? s.insuranceMaxCoverCents : 200000;
  return Math.floor((max - s.insuranceBaseCoverCents) / s.insuranceStepCents) * s.insuranceStepCents;
}

/** $10 for each $100 of extra cover (rounded up to a step), once for the whole order. */
export function insurancePriceCents(extraCoverCents: number | null | undefined, s: InsuranceSettings): number {
  if (!extraCoverCents || extraCoverCents <= 0) return 0;
  return Math.ceil(extraCoverCents / s.insuranceStepCents) * s.insurancePricePerStepCents;
}

export function insuranceCoverText(extraCoverCents: number, s: InsuranceSettings): string {
  const dollars = (cents: number) => `$${(cents / 100).toLocaleString('en-US')}`;
  return extraCoverCents > 0
    ? `Every item is covered up to ${dollars(s.insuranceBaseCoverCents + extraCoverCents)} (+${dollars(extraCoverCents)} chosen at booking).`
    : `Every item is covered up to ${dollars(s.insuranceBaseCoverCents)} (no extra insurance).`;
}

// ---- packing and peak ------------------------------------------------------------------------

/** Hours charged for packing: under an hour is one hour, then up to the next half hour. */
export function packingQuantityHundredths(hours: number | null | undefined): number | null {
  if (hours == null || !(hours > 0)) return null;
  return Math.round(Math.max(1, Math.ceil(hours * 2 - 1e-9) / 2) * 100);
}

export function isPackingPeak(day: string | null | undefined, peakMonths: number[]): boolean {
  if (!day) return false;
  return peakMonths.includes(Number(day.slice(5, 7)));
}

/**
 * Is the service day inside the peak-fee window? Start and end are "MM-DD"; the year is
 * ignored, both ends count, and a window may wrap New Year (start after end).
 */
export function inPeakWindow(day: string | null | undefined, start: string | null | undefined, end: string | null | undefined): boolean {
  if (!day || !start || !end) return false;
  const key = (mmdd: string) => Number(mmdd.slice(0, 2)) * 100 + Number(mmdd.slice(3, 5));
  const d = key(day.slice(5));
  const s = key(start);
  const e = key(end);
  return s <= e ? d >= s && d <= e : d >= s || d <= e;
}

// ---- supplies --------------------------------------------------------------------------------

export const SUPPLIES_DELIVERY_NAME = '* Supplies Delivery';

/**
 * A supplies order: the delivery fee is added once when anything is chosen, and the total
 * before tax (delivery included) must reach the minimum.
 */
export function suppliesOrder(input: { lines: { priceCents: number; quantity: number }[]; deliveryFeeCents: number; minimumCents: number }): {
  subtotalCents: number;
  deliveryFeeCents: number;
  error: string | null;
} {
  const chosen = input.lines.filter((line) => line.quantity > 0);
  if (chosen.length === 0) return { subtotalCents: 0, deliveryFeeCents: 0, error: 'You must select at least 1 product.' };
  const subtotalCents = chosen.reduce((sum, line) => sum + line.priceCents * line.quantity, 0) + input.deliveryFeeCents;
  const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
  const error =
    subtotalCents < input.minimumCents
      ? `Supplies orders have a ${dollars(input.minimumCents)} minimum (before tax), including the ${dollars(input.deliveryFeeCents)} delivery fee. This order comes to ${dollars(subtotalCents)}.`
      : null;
  return { subtotalCents, deliveryFeeCents: input.deliveryFeeCents, error };
}

// ---- dates and times -------------------------------------------------------------------------

/** 'YYYY-MM-DD' of a moment in New York. */
export function dayInZone(at: Date, timeZone = TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
}

/** Salesforce ADDMONTHS: same day of the month, clamped to the month's last day; a last day stays a last day. */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const lastOf = (year: number, monthIndex: number) => new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const total = y * 12 + (m - 1) + Math.trunc(months);
  const year = Math.floor(total / 12);
  const monthIndex = ((total % 12) + 12) % 12;
  const wasLast = d === lastOf(y, m - 1);
  const dayOfMonth = wasLast ? lastOf(year, monthIndex) : Math.min(d, lastOf(year, monthIndex));
  return `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}-${String(dayOfMonth).padStart(2, '0')}`;
}

/** Storage ends: the effective date (the day of the pickup) plus the term. */
export function storageExpiration(effectiveDate: string | null | undefined, termMonths: number | null | undefined): string | null {
  if (!effectiveDate || termMonths == null) return null;
  return addMonths(effectiveDate, termMonths);
}

/** Minutes after midnight at which a window starts: "9 AM - 11 AM" → 540; blank → 0. */
export function windowStartMinutes(window: string | null | undefined): number {
  const match = /^\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i.exec(window ?? '');
  if (!match) return 0;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === 'PM') hour += 12;
  return hour * 60 + Number(match[2] ?? 0);
}

/** The moment a visit starts: its day plus the start of its window, on the New York clock. */
export function appointmentStart(day: string | null | undefined, window: string | null | undefined, timeZone = TIME_ZONE): Date | null {
  if (!day) return null;
  const minutes = windowStartMinutes(window);
  const asUtc = Date.parse(`${day}T${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00Z`);
  // Find the zone's offset at that wall-clock time (twice, to land on the right side of a clock change).
  const offsetAt = (instant: number) => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(instant));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - instant;
  };
  let instant = asUtc - offsetAt(asUtc);
  instant = asUtc - offsetAt(instant);
  return new Date(instant);
}

export function hasStarted(now: Date, start: Date | null): boolean {
  return start != null && now.getTime() >= start.getTime();
}

/** A change is "late" from exactly lateHours before the start until the start. */
export function isLateChange(now: Date, start: Date | null, lateHours: number): boolean {
  if (!start) return false;
  const hours = lateHours >= 0 ? lateHours : 48;
  return now.getTime() < start.getTime() && now.getTime() >= start.getTime() - hours * 3600000;
}

export function isClosedStatus(status: AppointmentStatus): boolean {
  return CLOSED_APPOINTMENT_STATUSES.includes(status);
}

export function formatLongDay(day: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${day}T12:00:00Z`));
}

type DatedVisit = { id?: string | null; type: AppointmentType; status: AppointmentStatus; day: string | null };

/**
 * Storage orders only: a delivery must be AFTER the latest pickup, and a pickup BEFORE the
 * earliest delivery that is not yet completed. Cancelled visits do not count.
 */
export function deliveryAfterPickupError(input: { orderTypes: OrderType[]; visit: DatedVisit; others: DatedVisit[] }): string | null {
  const { visit } = input;
  if (!input.orderTypes.includes('storage')) return null;
  if (!visit.day || visit.status === 'cancelled') return null;
  if (visit.type !== 'pickup' && visit.type !== 'delivery') return null;
  const others = input.others.filter((other) => other.id !== visit.id && other.day && other.status !== 'cancelled');
  if (visit.type === 'delivery') {
    const pickups = others.filter((other) => other.type === 'pickup').map((other) => other.day as string).sort();
    const latest = pickups[pickups.length - 1];
    if (latest && visit.day <= latest) return `Your delivery has to be after your pickup on ${formatLongDay(latest)}. Please pick a later date.`;
    return null;
  }
  const deliveries = others.filter((other) => other.type === 'delivery' && other.status !== 'completed').map((other) => other.day as string).sort();
  const earliest = deliveries[0];
  if (earliest && visit.day >= earliest) return `The pickup has to be before the delivery on ${formatLongDay(earliest)}. Please pick an earlier date, or move the delivery first.`;
  return null;
}

export type BlockedDate = { startDate: string; endDate: string; allDay: boolean; windows: string[]; buildings: string[]; reason?: string | null };

/** Is this day and window blocked (for this building)? Returns why, or null. */
export function blockedDateError(input: { day: string; window: string | null; building: string | null; blocked: BlockedDate[] }): string | null {
  for (const block of input.blocked) {
    if (input.day < block.startDate || input.day > block.endDate) continue;
    if (block.buildings.length > 0 && (!input.building || !block.buildings.includes(input.building))) continue;
    const whole = block.allDay || block.windows.length === 0 || block.windows.length >= TIME_WINDOWS.length;
    if (whole) return `${formatLongDay(input.day)} is blocked${block.reason ? ` (${block.reason})` : ''}: no appointments that day.`;
    if (input.window && block.windows.includes(input.window)) return `${input.window} on ${formatLongDay(input.day)} is blocked${block.reason ? ` (${block.reason})` : ''}.`;
  }
  return null;
}

/** Minimum notice: the earliest day that can be booked is today + minNoticeDays. */
export function minNoticeError(input: { day: string; today: string; minNoticeDays: number }): string | null {
  const earliest = addDays(input.today, input.minNoticeDays);
  if (input.day >= earliest) return null;
  return `Appointments need ${input.minNoticeDays} day${input.minNoticeDays === 1 ? '' : 's'} of notice: the earliest date is ${formatLongDay(earliest)}.`;
}

// ---- late changes ----------------------------------------------------------------------------

export type LateChange = 'reschedule' | 'cancel' | 'no_show';

/**
 * What changing a visit costs right now: no fee before the late window, the fee inside it,
 * and nothing can be changed once it has started (managers excepted).
 */
export function lateChangeFor(input: { now: Date; day: string | null; window: string | null; lateHours: number; feeCents: number }): { late: boolean; started: boolean; feeCents: number } {
  const start = appointmentStart(input.day, input.window);
  const started = hasStarted(input.now, start);
  const late = isLateChange(input.now, start, input.lateHours);
  return { late, started, feeCents: late && input.feeCents > 0 ? input.feeCents : 0 };
}

// ---- storage end and overdue -----------------------------------------------------------------

export type StorageState = {
  types: OrderType[];
  status: OrderStatus;
  storageExpirationDate: string | null;
  deliveredOn: string | null;
  itemsDiscardedOn: string | null;
  prearrival: boolean;
};

export function isStillStored(order: StorageState): boolean {
  return order.types.includes('storage') && !!order.storageExpirationDate && !order.deliveredOn && !order.itemsDiscardedOn && order.status !== 'closed' && order.status !== 'cancelled';
}

/**
 * What is due for a stored order today: a notice 14 to 8 days before the end, a final warning
 * on the last 2 days, and (only when the overdue switch is on) a monthly charge for 7 days from
 * each due date after the grace period.
 */
export function storageEndDue(input: {
  order: StorageState;
  today: string;
  graceDays: number;
  deliveryArranged: boolean;
  monthsCharged: number;
  chargeOverdueStorage: boolean;
  sendStorageEndEmails: boolean;
  noticeSentFor?: string | null;
  finalWarningSentFor?: string | null;
}): 'charge' | 'final_warning' | 'notice' | null {
  const { order, today } = input;
  const end = order.storageExpirationDate;
  if (!end || !isStillStored(order)) return null;
  const graceEnd = addDays(end, input.graceDays);
  if (today >= graceEnd) {
    if (!input.chargeOverdueStorage || order.prearrival || order.types.includes('ship_to_home')) return null;
    const due = addMonths(graceEnd, input.monthsCharged);
    return today >= due && today < addDays(due, 7) ? 'charge' : null;
  }
  if (!input.sendStorageEndEmails || order.prearrival || input.deliveryArranged) return null;
  if (today >= addDays(end, -2) && today < end && input.finalWarningSentFor !== end) return 'final_warning';
  if (today >= addDays(end, -14) && today < addDays(end, -7) && input.noticeSentFor !== end) return 'notice';
  return null;
}

/** The overdue monthly fee: a quarter of everything paid on the order (charges less refunds). */
export function overdueMonthlyFeeCents(totalPaidCents: number): number {
  return roundCents(totalPaidCents / 4);
}

/** Items are held for three months after storage ends. */
export function holdEnd(storageExpirationDate: string): string {
  return addMonths(storageExpirationDate, 3);
}

/** Overdue = storage has ended, the items are still with us, and no delivery is arranged. */
export function isOverdue(order: StorageState, today: string): boolean {
  return isStillStored(order) && (order.storageExpirationDate as string) < today;
}

// ---- items -----------------------------------------------------------------------------------

/** An item with warehouse, section, row and pallet all filled in is "Stored". */
export function statusFromLocation(input: { status: ArticleStatus | null; warehouse: string | null; section: string | null; row: string | null; pallet: string | null }): ArticleStatus | null {
  const complete = !!input.warehouse && !!input.section && !!input.row && !!input.pallet;
  if (complete && (input.status == null || input.status === 'in_warehouse' || input.status === 'on_truck_to_warehouse')) return 'stored';
  return input.status;
}

export function hasLocation(item: { warehouse: string | null; section: string | null; row: string | null; pallet: string | null }): boolean {
  return !!(item.warehouse || item.section || item.row || item.pallet);
}

/** "Mecklenburg, Boxes, row C, pallet 12" or "NO LOCATION RECORDED". */
export function locationText(item: { warehouse: string | null; section: string | null; row: string | null; pallet: string | null }, orderLocation?: string | null): string {
  const parts = [item.warehouse, item.section, item.row ? `row ${item.row}` : null, item.pallet ? `pallet ${item.pallet}` : null].filter(Boolean);
  if (parts.length > 0) return parts.join(', ');
  if (orderLocation) return `with the order (${orderLocation})`;
  return 'NO LOCATION RECORDED';
}

export function missingLocationWarning(count: number): string | null {
  return count > 0 ? `Warning: ${count} item(s) have no warehouse location recorded. Call a manager before you search.` : null;
}

export const QUANTITY_ERROR = 'Quantity must be a whole number from 1 to 50.';

/** How many copies of an item to add: 1 to 50, blank means 1. */
export function parseItemQuantity(raw: string | number | null | undefined): number {
  if (raw == null || raw === '') return 1;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 50) throw new RangeError(QUANTITY_ERROR);
  return n;
}

// ---- booking notes ---------------------------------------------------------------------------

/** "15+" → 15. */
export function parseCount(raw: string | number | null | undefined): number {
  const digits = String(raw ?? '').replace(/\D/g, '');
  return digits ? Number(digits) : 0;
}

/** "Booked online: 15 boxes, 1 non-boxed item." in front of the notes (once, 255 characters at most). */
export function bookedOnlineNote(boxes: number, nonBoxed: number, notes: string | null | undefined): string {
  const summary = `Booked online: ${boxes} ${boxes === 1 ? 'box' : 'boxes'}, ${nonBoxed} non-boxed ${nonBoxed === 1 ? 'item' : 'items'}.`;
  const rest = (notes ?? '').trim();
  if (rest.startsWith('Booked online:')) return rest.slice(0, 255);
  return (rest ? `${summary} ${rest}` : summary).slice(0, 255);
}

export function estimateBucket(total: number): '1-3' | '4-7' | '8-11' | '12+' {
  if (total <= 3) return '1-3';
  if (total <= 7) return '4-7';
  if (total <= 11) return '8-11';
  return '12+';
}

/** On-Campus or Off-Campus from the first visit's building (Counter is set by hand). */
export function campusCategory(building: string | null | undefined, region?: string | null): 'On-Campus' | 'Off-Campus' | null {
  if (!building && !region) return null;
  if (building && OFF_CAMPUS_BUILDINGS.has(building)) return 'Off-Campus';
  if (!building && (region === 'Other Address' || region === 'Ithaca College')) return 'Off-Campus';
  return 'On-Campus';
}

// ---- test orders -----------------------------------------------------------------------------

export const TEST_MARKERS = ['BRSS-GOLIVE-TEST', 'SIM-TEST'];

/** A test order: the tick box, or one of the test markers anywhere in its texts. */
export function isTestOrder(flag: boolean | null | undefined, ...texts: (string | null | undefined)[]): boolean {
  if (flag) return true;
  return texts.some((text) => !!text && TEST_MARKERS.some((marker) => text.toUpperCase().includes(marker)));
}

// ---- housing import --------------------------------------------------------------------------

const HOUSING_ALIASES: Record<'netId' | 'building' | 'room', string[]> = {
  netId: ['netid', 'net id', 'email', 'cornell email', 'e-mail'],
  building: ['building', 'hall', 'dorm', 'residence', 'residence hall'],
  room: ['room', 'apt', 'apartment', 'room number', 'room #'],
};

export type HousingRow = { line: number; netId: string; building: string; room: string };

/** Splits one CSV line (quotes and doubled quotes handled). */
export function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === '\t') {
      cells.push(cell.trim());
      cell = '';
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

/** Reads the housing list: a header row naming NetID (or email), building and room, in any order. */
export function parseHousingCsv(text: string, maxRows = 20000): { rows: HousingRow[]; error: string | null } {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length < 2) return { rows: [], error: 'Paste the list with its header row: NetID, Building, Room.' };
  const header = splitCsvLine(lines[0]).map((cell) => cell.toLowerCase());
  const find = (key: keyof typeof HOUSING_ALIASES) => header.findIndex((cell) => HOUSING_ALIASES[key].includes(cell));
  const columns = { netId: find('netId'), building: find('building'), room: find('room') };
  if (columns.netId < 0 || columns.building < 0) return { rows: [], error: 'The first row must name the columns: NetID (or Email), Building and Room.' };
  if (lines.length - 1 > maxRows) return { rows: [], error: `That is more than ${maxRows.toLocaleString('en-US')} rows. Split the list and import it in parts.` };
  const rows = lines.slice(1).map((line, i) => {
    const cells = splitCsvLine(line);
    return {
      line: i + 2,
      netId: (cells[columns.netId] ?? '').toLowerCase().replace(/@.*$/, '').trim(),
      building: cells[columns.building] ?? '',
      room: columns.room >= 0 ? (cells[columns.room] ?? '') : '',
    };
  });
  return { rows, error: null };
}

/** A building by its exact name, or by a prefix that only one building starts with. */
export function matchBuilding(raw: string, buildings: string[]): { building: string | null; problem: string | null } {
  const wanted = raw.trim().toLowerCase();
  if (!wanted) return { building: null, problem: null };
  if (wanted.includes('?')) return { building: null, problem: `Building "${raw}" is marked with a question mark.` };
  const exact = buildings.find((b) => b.toLowerCase() === wanted);
  if (exact) return { building: exact, problem: null };
  const starts = buildings.filter((b) => b.toLowerCase().startsWith(wanted));
  if (starts.length === 1) return { building: starts[0], problem: null };
  return { building: null, problem: starts.length > 1 ? `Building "${raw}" matches ${starts.length} buildings.` : `Building "${raw}" is not on the building list.` };
}

// ---- performance: date ranges, buckets and service groups -------------------------------------

export const RANGE_PRESETS = ['this_week', 'this_month', 'last_month', 'this_year', 'last_12_months', 'all'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];
export const RANGE_PRESET_LABELS: Record<RangePreset, string> = {
  this_week: 'This week',
  this_month: 'This month',
  last_month: 'Last month',
  this_year: 'This year',
  last_12_months: 'Last 12 months',
  all: 'All time',
};
/** Inclusive days (yyyy-mm-dd); null = open end. */
export type DayRange = { from: string | null; to: string | null };

const firstOfMonth = (day: string, monthsBack = 0) => {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - monthsBack, 1)).toISOString().slice(0, 10);
};
const lastOfMonth = (day: string) => {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** The presets, as HHMC's Performance has them: weeks run Monday to Sunday; months and years run to their last day. */
export function presetRange(preset: RangePreset, today: string): DayRange {
  switch (preset) {
    case 'this_week': {
      const weekday = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = Sunday
      const from = addDays(today, -((weekday + 6) % 7));
      return { from, to: addDays(from, 6) };
    }
    case 'this_month':
      return { from: firstOfMonth(today), to: lastOfMonth(today) };
    case 'last_month': {
      const from = firstOfMonth(today, 1);
      return { from, to: lastOfMonth(from) };
    }
    case 'this_year':
      return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
    case 'last_12_months':
      return { from: firstOfMonth(today, 11), to: lastOfMonth(today) };
    case 'all':
      return { from: null, to: null };
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** ?range=<preset>, or ?from=&to= (a custom range); nothing valid = this month. */
export function parseRange(q: { range?: string; from?: string; to?: string }, today: string): { range: DayRange; preset: RangePreset | null } {
  const preset = RANGE_PRESETS.find((p) => p === q.range);
  if (preset) return { range: presetRange(preset, today), preset };
  const from = q.from && DAY.test(q.from) ? q.from : null;
  const to = q.to && DAY.test(q.to) ? q.to : null;
  if (!from && !to) return { range: presetRange('this_month', today), preset: 'this_month' };
  return from && to && from > to ? { range: { from: to, to: from }, preset: null } : { range: { from, to }, preset: null };
}

/** The same range one year earlier (for "vs last year"); null for all time. */
export function yearEarlier(range: DayRange): DayRange | null {
  if (!range.from || !range.to) return null;
  const back = (d: string) => {
    const [y, m, day] = d.split('-').map(Number);
    const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
    return `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
  };
  return { from: back(range.from), to: back(range.to) };
}

export type Bucket = 'day' | 'month' | 'year';
/** Days for up to 5 weeks, months for up to 3 years, else years. */
export function bucketFor(range: DayRange, firstDay: string | null, today: string): Bucket {
  const from = range.from ?? firstDay;
  const to = range.to ?? today;
  if (!from) return 'year';
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  return days <= 35 ? 'day' : days <= 3 * 366 ? 'month' : 'year';
}

/** Every bucket key in the range (yyyy-mm-dd, yyyy-mm or yyyy), so empty periods show as zero. */
export function bucketKeys(bucket: Bucket, from: string, to: string): string[] {
  const keys: string[] = [];
  if (bucket === 'day') for (let d = from; d <= to && keys.length < 400; d = addDays(d, 1)) keys.push(d);
  else if (bucket === 'month') {
    let [y, m] = from.split('-').map(Number);
    const end = to.slice(0, 7);
    while (keys.length < 400) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      if (key > end) break;
      keys.push(key);
      m += 1;
      if (m === 13) [y, m] = [y + 1, 1];
    }
  } else for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) keys.push(String(y));
  return keys;
}

/** What a charge line is for, on the Performance page. */
export const SERVICES = ['storage', 'shipping', 'supplies', 'packing', 'fees'] as const;
export type Service = (typeof SERVICES)[number];
export const SERVICE_LABELS: Record<Service, string> = { storage: 'Storage', shipping: 'Shipping', supplies: 'Supplies', packing: 'Packing', fees: 'Fees and other' };
const SERVICE_BY_KIND: Record<LineKind, Service> = {
  storage: 'storage',
  overdue_storage: 'storage',
  insurance: 'storage',
  ship_home: 'shipping',
  ship_cornell: 'shipping',
  flat_rate_shipping: 'shipping',
  prearrival: 'shipping',
  supplies: 'supplies',
  supplies_delivery: 'supplies',
  packing: 'packing',
  peak_fee: 'fees',
  late_reschedule: 'fees',
  late_cancel: 'fees',
  no_show: 'fees',
  manual: 'fees',
};
export const serviceOf = (kind: LineKind): Service => SERVICE_BY_KIND[kind] ?? 'fees';
