/** When autopay pays, as plain functions of the calendar. */
import { monthOf, nextMonth } from '../billing-rules';
import { dayInZone } from '../rules';
import type { sareAutopays } from './schema';

type Schedule = Pick<typeof sareAutopays.$inferSelect, 'authorizedAt' | 'dayOfMonth'>;

/** Before rent turns late (the 6th), with time for a problem to be noticed. */
export const AUTOPAY_DAYS = [1, 2, 3, 4, 5] as const;
/**
 * A run that was missed, or rent posted a little late, is still paid up to this day. After it
 * autopay waits for the next month: a charge added late in the month is never taken unannounced.
 */
export const LAST_AUTOPAY_DAY = 10;

/** The first month an autopay pays: the one it was set up in only if its day had not passed yet. */
export function firstMonth(autopay: Schedule): string {
  const day = dayInZone(autopay.authorizedAt);
  return Number(day.slice(8)) < autopay.dayOfMonth ? monthOf(day) : nextMonth(monthOf(day));
}

/** Is it time to pay, on this day? */
export function runsOn(autopay: Schedule, day: string): boolean {
  const n = Number(day.slice(8));
  return monthOf(day) >= firstMonth(autopay) && n >= autopay.dayOfMonth && n <= LAST_AUTOPAY_DAY;
}

/** The next day it will pay, seen from this day. `paid`: it already paid this month. */
export function nextRun(autopay: Schedule, day: string, paid = false): string {
  const first = firstMonth(autopay);
  const month = !paid && Number(day.slice(8)) <= autopay.dayOfMonth ? monthOf(day) : nextMonth(monthOf(day));
  return `${month > first ? month : first}-${String(autopay.dayOfMonth).padStart(2, '0')}`;
}

/** One payment per autopay and month, whatever happens: the key holds both. */
export const autopayKey = (autopayId: string, month: string) => `autopay:${autopayId}:${month}`;
