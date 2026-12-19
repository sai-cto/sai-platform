/**
 * Checking a visit typed on the website: the required fields of the old form, and the date rules
 * (earliest day, blocked days and windows, Ithaca College's own days, delivery after pickup). The
 * same rules run again inside the booking services when the visit is saved.
 */
import { and, eq, gte } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { BUILDINGS, REGIONS, TIME_WINDOWS, isStreetAddressRegion } from '../constants';
import { addDays, blockedDateError, parseCount, windowStartMinutes } from '../rules';
import { brssAppointments, brssBlockedDates } from '../schema';
import type { AppointmentInput } from '../services/appointments';
import { today } from '../services/common';
import type { BrssSettings } from '../settings';
import { ITHACA_COLLEGE_DAYS, REQUIRED, type Errors, type VisitDraft } from './forms';
import { mediumDay, parseUsDay } from './html';

export type BlockedRow = { startDate: string; endDate: string; allDay: boolean; windows: string[]; buildings: string[]; reason: string | null };

export function loadUpcomingBlocked(s: Scope): Promise<BlockedRow[]> {
  return s.db
    .select({ startDate: brssBlockedDates.startDate, endDate: brssBlockedDates.endDate, allDay: brssBlockedDates.allDay, windows: brssBlockedDates.windows, buildings: brssBlockedDates.buildings, reason: brssBlockedDates.reason })
    .from(brssBlockedDates)
    .where(and(s.where(brssBlockedDates), gte(brssBlockedDates.endDate, today())))
    .limit(5000);
}

export type VisitContext = { settings: BrssSettings; blocked: BlockedRow[] };

export function earliestDay(settings: BrssSettings): string {
  return addDays(today(), settings.enforceMinNotice ? settings.minNoticeDays : 0);
}

export type VisitChecks = { address?: boolean; email?: boolean; dateRequired?: boolean; minDay: string; maxDay?: string | null; /** For the building, when the form itself has no address. */ place?: { region: string; building: string } };

export function checkVisit(group: string, v: VisitDraft, ctx: VisitContext, o: VisitChecks): Errors {
  const errors: Errors = {};
  const need = (field: keyof VisitDraft) => {
    if (!String(v[field]).trim()) errors[`${group}.${field}`] = REQUIRED;
  };
  if (o.address) {
    need('region');
    if (v.region && !(REGIONS as readonly string[]).includes(v.region)) errors[`${group}.region`] = REQUIRED;
    if (isStreetAddressRegion(v.region)) (['address1', 'city', 'zip'] as const).forEach(need);
    else if (v.region && !(BUILDINGS[v.region] ?? []).includes(v.building)) errors[`${group}.building`] = REQUIRED;
    need('room');
    need('phone');
  }
  if (o.email) {
    need('email');
    if (v.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) errors[`${group}.email`] = 'Invalid Email Address';
  }
  const dateErrors = checkDate(group, v, ctx, o);
  return { ...errors, ...dateErrors };
}

function checkDate(group: string, v: VisitDraft, ctx: VisitContext, o: VisitChecks): Errors {
  const date = `${group}.date`;
  const time = `${group}.time`;
  if (!v.date && !v.time && o.dateRequired === false) return {};
  if (!v.date) return { [date]: REQUIRED };
  const day = parseUsDay(v.date);
  if (!day) return { [date]: 'Invalid date' };
  if (day < o.minDay) return { [date]: `Please pick ${mediumDay(o.minDay)} or a later date.` };
  if (o.maxDay && day > o.maxDay) return { [date]: `Please pick ${mediumDay(o.maxDay)} or an earlier date.` };
  if (!(TIME_WINDOWS as readonly string[]).includes(v.time)) return { [time]: REQUIRED };
  // Only where the place is chosen: supplies before it, and moving a visit, are not held to these days.
  if (o.address && v.region === 'Ithaca College' && !ITHACA_COLLEGE_DAYS.includes(day)) return { [date]: 'Ithaca College pickups are on May 9, 10 and 11, 2027 only.' };
  const blocked = ctx.settings.enforceBlockedDates ? blockedDateError({ day, window: v.time, building: (o.place?.building ?? v.building) || null, blocked: ctx.blocked.map((b) => ({ ...b, reason: null })) }) : null;
  return blocked ? { [date]: 'That date or time is not available. Please pick another one.' } : {};
}

/** Below zero when a is earlier than b: by day, then by the start of the window. */
export function compareSlots(a: { date: string; time: string }, b: { date: string; time: string }): number {
  const [x, y] = [parseUsDay(a.date) ?? '', parseUsDay(b.date) ?? ''];
  if (x !== y) return x < y ? -1 : 1;
  return windowStartMinutes(a.time) - windowStartMinutes(b.time);
}

/** The order's latest pickup that was not cancelled: a storage delivery has to come after it. */
export async function latestPickup(s: Scope, orderId: string): Promise<string | null> {
  const rows = await s.db.select({ day: brssAppointments.day, status: brssAppointments.status }).from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.orderId, orderId), eq(brssAppointments.type, 'pickup')));
  return rows.filter((r) => r.day && r.status !== 'cancelled').map((r) => r.day!).sort().at(-1) ?? null;
}

/** The typed visit as the booking service takes it. */
export function toAppointment(type: 'pickup' | 'delivery' | 'supplies' | 'packing', v: VisitDraft, extra: Partial<AppointmentInput> = {}): AppointmentInput {
  const street = isStreetAddressRegion(v.region);
  const counted = v.boxes !== '' || v.nonBoxed !== '';
  return {
    type,
    day: parseUsDay(v.date) ?? '',
    timeWindow: v.time,
    region: v.region,
    building: street ? '' : v.building,
    room: v.room,
    address1: street ? v.address1 : '',
    address2: street ? v.address2 : '',
    city: street ? v.city : '',
    zip: street ? v.zip : '',
    state: street ? 'New York' : '',
    elevator: v.elevator,
    contactPhone: v.phone,
    contactEmail: v.email,
    estimatedBoxes: v.boxes ? String(parseCount(v.boxes)) : '',
    estimatedNonBoxed: v.nonBoxed ? String(parseCount(v.nonBoxed)) : '',
    notes: v.notes,
    bookedOnline: counted && parseCount(v.boxes) + parseCount(v.nonBoxed) > 0,
    ...extra,
  };
}
