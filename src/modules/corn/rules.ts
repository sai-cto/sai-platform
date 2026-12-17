/**
 * The Cornellian's rules, with no database code: the steps of a dedication, an ad and a page; what
 * a Shopify line item is; and calendar-day arithmetic. Tested in rules.test.ts.
 */
import type { AdStage, DeadlineArea, DedicationStage, PageSize, PageStatus } from './schema';
import type { ProductKind } from './types';

// ---- steps ---------------------------------------------------------------------------------------

/** One step of a pipeline. `next` is the button that moves a record on to the following step. */
export type Step<K extends string> = { key: K; label: string; next: string | null };

export const DEDICATION_STEPS: Step<DedicationStage>[] = [
  { key: 'paid', label: 'Paid', next: 'Form received' },
  { key: 'form_submitted', label: 'Form submitted', next: 'Start design' },
  { key: 'in_design', label: 'In design', next: 'Proof sent' },
  { key: 'proof_sent', label: 'Proof sent', next: 'Buyer approved' },
  { key: 'approved', label: 'Approved', next: 'Place on page' },
  { key: 'placed', label: 'Placed on page', next: null },
];

export const AD_STEPS: Step<AdStage>[] = [
  { key: 'paid', label: 'Paid', next: 'Files received' },
  { key: 'files_received', label: 'Files received', next: 'Start design' },
  { key: 'in_design', label: 'In design', next: 'Approved' },
  { key: 'approved', label: 'Approved', next: 'Place in the Register' },
  { key: 'placed', label: 'Placed', next: null },
];

export const PAGE_STEPS: Step<PageStatus>[] = [
  { key: 'not_started', label: 'Not started', next: 'Start collecting' },
  { key: 'collecting', label: 'Collecting content', next: 'Start design' },
  { key: 'in_design', label: 'In design', next: 'Send to proof' },
  { key: 'proof', label: 'Proof', next: 'Mark done' },
  { key: 'done', label: 'Done', next: null },
];

export const stepLabel = <K extends string>(steps: Step<K>[], key: K): string => steps.find((s) => s.key === key)?.label ?? key;

/** The step after this one, or null at the end. */
export function nextStep<K extends string>(steps: Step<K>[], key: K): Step<K> | null {
  const at = steps.findIndex((s) => s.key === key);
  return at === -1 ? null : (steps[at + 1] ?? null);
}

export const SIZES: { key: PageSize; label: string }[] = [
  { key: 'quarter', label: 'Quarter page' },
  { key: 'half', label: 'Half page' },
  { key: 'full', label: 'Full page' },
];
export const sizeLabel = (size: PageSize | null | undefined): string => SIZES.find((s) => s.key === size)?.label ?? 'Size not given';

export const AREA_LABELS: Record<DeadlineArea, string> = { dedications: 'Dedications', ads: 'Ads', production: 'Production', general: 'General' };

// ---- Shopify line items --------------------------------------------------------------------------

export const KIND_LABELS: Record<ProductKind, string> = {
  yearbook: 'New yearbooks',
  past_yearbook: 'Past yearbooks',
  dedication: 'Dedications',
  ad: 'Register ads',
  register: 'Freshman Register',
  merch: 'Hoodies and totes',
  shipping: 'Shipping service',
  other: 'Other',
};

const KIND_TESTS: [ProductKind, RegExp][] = [
  // Order matters: the bundle's title also says "hoodie", the ads' title also says "Register".
  ['ad', /\badvert/i],
  ['dedication', /\bdedication/i],
  ['dedication', /^\s*(quarter|half|full)[\s-]*page\b/i],
  ['register', /freshman register/i],
  ['shipping', /\bshipping\b/i],
  ['merch', /\b(hoodie|tote)\b/i],
  ['past_yearbook', /previous\b.*\byearbook|^\s*(18|19|20)\d{2}\s*$/i],
  ['yearbook', /yearbook/i],
];

/** What a line item is, from its product title (or a CSV's "Title - Variant"). */
export function productKind(title: string): ProductKind {
  return KIND_TESTS.find(([, test]) => test.test(title))?.[0] ?? 'other';
}

export const isHoodie = (title: string): boolean => /\bhoodie\b/i.test(title) && productKind(title) === 'merch';

export function parseSize(text: string | null | undefined): PageSize | null {
  const match = /\b(quarter|half|full)\b/i.exec(text ?? '');
  return match ? (match[1].toLowerCase() as PageSize) : null;
}

/** "Yes", "Yes (+$50)", "TRUE" → true; "No" → false; anything else → not known. */
export function parseYesNo(text: string | null | undefined): boolean | null {
  const value = (text ?? '').trim();
  if (/^(y|yes|true|1|x|✓|✔)\b/i.test(value) || /^[✓✔]/.test(value)) return true;
  if (/^(n|no|false|0)\b/i.test(value)) return false;
  return null;
}

/** Design help from a dedication's variant: the last part of 'Quarter Page - 9" wide … / Yes'. */
export function designHelpOf(variant: string | null | undefined): boolean | null {
  const parts = (variant ?? '').split('/');
  return parts.length > 1 ? parseYesNo(parts[parts.length - 1]) : null;
}

/**
 * The order number two sources can be compared by: "#1042", "1042 " and "Order #1042" are all
 * "1042". Null when there is nothing usable.
 */
export function orderKey(text: string | null | undefined): string | null {
  const value = (text ?? '').trim();
  const digits = /\d{3,}/.exec(value);
  if (digits) return digits[0];
  const plain = value.replace(/^#/, '').replace(/\s+/g, '').toUpperCase();
  return plain || null;
}

// ---- pairing what a source lists with what is already here ------------------------------------------

type Unit = { size: PageSize | null; designHelp: boolean | null };

/**
 * An order's dedications as a source lists them, paired with the ones already saved. Sorting or
 * editing the sheet must not swap two dedications' work, so a unit first takes the saved one with
 * the same size and design help, then any saved one left over. Unpaired units are new.
 */
export function pairUnits<I extends Unit, E extends Unit & { ordinal: number }>(incoming: I[], existing: E[]): { incoming: I; existing: E | null }[] {
  const free = [...existing].sort((a, b) => a.ordinal - b.ordinal);
  const take = (test: (e: E) => boolean): E | null => {
    const at = free.findIndex(test);
    return at === -1 ? null : free.splice(at, 1)[0];
  };
  const exact = incoming.map((unit) => ({ incoming: unit, existing: take((e) => e.size === unit.size && e.designHelp === unit.designHelp) }));
  const bySize = exact.map((pair) => (pair.existing ? pair : { ...pair, existing: take((e) => e.size === pair.incoming.size) }));
  return bySize.map((pair) => (pair.existing ? pair : { ...pair, existing: take(() => true) }));
}

/** The same for ads, by package: a refunded ad must not hand its row to the one that stays. */
export function pairAds<I extends { packageName: string }, E extends { packageName: string | null; ordinal: number }>(incoming: I[], existing: E[]): { incoming: I; existing: E | null }[] {
  const free = [...existing].sort((a, b) => a.ordinal - b.ordinal);
  const take = (test: (e: E) => boolean): E | null => {
    const at = free.findIndex(test);
    return at === -1 ? null : free.splice(at, 1)[0];
  };
  return incoming
    .map((unit) => ({ incoming: unit, existing: take((e) => e.packageName === unit.packageName) }))
    .map((pair) => (pair.existing ? pair : { ...pair, existing: take(() => true) }));
}

// ---- calendar days ('YYYY-MM-DD') ------------------------------------------------------------------

/** A real calendar day. Read back, because `new Date` quietly turns Feb 30 into Mar 2. */
export function isDay(text: string | null | undefined): text is string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text ?? '')) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(`${text}T`);
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Days from one calendar day to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The calendar day a moment falls on, in a time zone. */
export function localDay(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** The same date a year earlier (Feb 29 → Feb 28). */
export function yearEarlier(day: string): string {
  const year = Number(day.slice(0, 4)) - 1;
  const moved = `${year}${day.slice(4)}`;
  return isDay(moved) ? moved : `${year}-02-28`;
}

/** "Today", "Tomorrow", "in 5 days", "3 days late". */
export function dueText(dueOn: string, today: string): string {
  const days = daysBetween(today, dueOn);
  if (days === 0) return 'due today';
  if (days === 1) return 'due tomorrow';
  if (days > 1) return `due in ${days} days`;
  return days === -1 ? '1 day late' : `${-days} days late`;
}

/** Monday of the day's week. */
export function weekStart(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}
