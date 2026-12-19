/**
 * Who is sent on each visit (Part 5, docs/brss/field-crew.md).
 *
 * Managers put one or more of the business's people on a visit. A crew member (BRSS Staff) sees
 * and works on a visit only when they are on it, and only on its day (crew.ts checks both on the
 * server for every page and every change). The list holds console account ids, so a person is
 * the same whatever their name; someone who leaves the business drops off every list's names.
 */
import { and, asc, eq, gt, lte, ne, sql } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { activeMembers } from '@/core/people/member-names';
import { authorize } from '@/core/rbac/permissions';
import { updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { appointmentEntity } from '../entities';
import { P } from '../permissions';
import { brssAppointments, brssOrders } from '../schema';
import { findAppointment, type Appointment } from './appointments';
import { addDays } from '../rules';
import { isUuid, today } from './common';

/** At most this many people on one visit. */
export const MAX_CREW = 8;

/** Is this person on the visit's crew? */
export function isOnCrew(appointment: Pick<Appointment, 'crewUserIds'>, userId: string | null): boolean {
  return userId !== null && (appointment.crewUserIds ?? []).includes(userId);
}

/** The SQL condition "this person is on the visit". */
export function crewIncludes(userId: string | null) {
  return userId === null ? sql`false` : sql`${brssAppointments.crewUserIds} @> ARRAY[${userId}]::uuid[]`;
}

/** The people a manager can put on a visit: the business's active members who can use the crew app. */
export async function crewChoices(ctx: BusinessContext): Promise<{ userId: string; name: string }[]> {
  authorize(ctx, P.appointmentsManage);
  return activeMembers(ctx, { permission: P.crewUse });
}

/** Names for crew ids (anyone no longer an active member is left out). Any BRSS member may see coworkers' names. */
export async function crewNames(ctx: BusinessContext): Promise<Map<string, string>> {
  return new Map((await activeMembers(ctx)).map((m) => [m.userId, m.name]));
}

export function namesOf(ids: readonly string[] | null | undefined, names: Map<string, string>): string[] {
  return (ids ?? []).map((id) => names.get(id)).filter((n): n is string => Boolean(n));
}

/** Managers: the visit's crew is exactly these people (none = nobody yet). */
export function setAppointmentCrew(ctx: BusinessContext, appointmentId: string, rawIds: string[]) {
  return withScope(ctx, P.appointmentsManage, async (s) => {
    const appointment = await findAppointment(s, appointmentId);
    const ids = [...new Set(rawIds.map((id) => id.trim()).filter(Boolean))];
    if (ids.some((id) => !isUuid(id))) throw new ValidationError('Choose people from the list.');
    if (ids.length > MAX_CREW) throw new ValidationError(`At most ${MAX_CREW} people on one visit.`);
    const members = new Set((await activeMembers(ctx, { permission: P.crewUse })).map((m) => m.userId));
    if (ids.some((id) => !members.has(id))) throw new ValidationError('Someone you chose is no longer a member of this business, or cannot use the crew app. Reload the page and choose again.');
    const same = ids.length === appointment.crewUserIds.length && ids.every((id) => appointment.crewUserIds.includes(id));
    if (!same) await updateRecord(s, appointmentEntity, appointment.id, { crewUserIds: ids });
    return ids.length;
  });
}

/** The visits this person is on in the next two weeks, after today (to plan; opened on the day). */
export function comingVisitsFor(s: Scope, userId: string | null) {
  const day = today();
  return s.db
    .select({ id: brssAppointments.id, day: brssAppointments.day, timeWindow: brssAppointments.timeWindow, type: brssAppointments.type, building: brssAppointments.building, room: brssAppointments.room, address1: brssAppointments.address1 })
    .from(brssAppointments)
    .leftJoin(brssOrders, eq(brssOrders.id, brssAppointments.orderId))
    // A website order is shown to nobody until its card has gone through (orders.ts › awaitingPayment).
    .where(and(s.where(brssAppointments), crewIncludes(userId), gt(brssAppointments.day, day), lte(brssAppointments.day, addDays(day, 14)), ne(brssAppointments.status, 'cancelled'), sql`${brssOrders.awaitingPayment} is not true`))
    .orderBy(asc(brssAppointments.day), asc(brssAppointments.appointmentNumber));
}

/** Crew: the visits they are on in the next two weeks, after today. */
export function myComingVisits(ctx: BusinessContext) {
  return withScope(ctx, P.crewUse, (s) => comingVisitsFor(s, ctx.actor.id));
}
