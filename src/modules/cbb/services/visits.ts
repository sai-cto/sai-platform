/** Planning deliveries and pickups, and recording how they went. */
import { and, desc, eq, gte, lte, ne } from 'drizzle-orm';
import { z } from 'zod';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { createRecord, getRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { savePhoto, type Photo } from '../../_shared/kit/photos';
import { check, checkPerson, dayField, requireId, requireIds, requiredDay, textField } from '../../_shared/kit/services';
import { plural } from '../../_shared/shop/text';
import type { Bed, Visit } from '../board';
import { rentalEntity, visitEntity } from '../entities';
import { P } from '../permissions';
import { CONDITIONS, isTime, nextVisitFor, visitNoun, type ReturnCondition, type VisitKind } from '../rules';
import { cbbVisits } from '../schema';
import { bedsByIds, getBed, todayIn } from './beds';

export const VISIT_PHOTO = 'cbb.visit';
const lockSchedule = (s: Scope) => takeLock(s, 'cbb.schedule');

const timeField = z.string().trim().refine((v) => v === '' || isTime(v), 'That time is not a real time.').transform((v) => v || null);
const planSchema = z
  .object({ day: requiredDay('Choose the day.'), windowStart: timeField, windowEnd: timeField, crew: textField('The name', 120) })
  .refine((p) => !p.windowStart || !p.windowEnd || p.windowStart < p.windowEnd, 'The end of the window must be after its start.')
  .refine((p) => Boolean(p.windowStart) || !p.windowEnd, 'Enter the start of the window too.');

async function selected(s: Scope, ids: string[]): Promise<Bed[]> {
  const beds = await bedsByIds(s, ids);
  if (beds.length !== ids.length) throw new NotFoundError('One of these rentals was not found. Refresh the page and try again.');
  return beds;
}

/** Plans (or moves) the next visit of every selected bed: a delivery or a pickup, whichever it waits for. */
export async function scheduleVisits(ctx: BusinessContext, rawIds: string[], raw: Record<string, string>): Promise<string> {
  const ids = requireIds(rawIds, 'rental');
  const plan = check(planSchema, raw);
  const crew = await checkPerson(ctx, plan.crew);
  return withScope(ctx, P.rentalsWrite, async (s) => {
    await lockSchedule(s);
    if (plan.day < todayIn(s)) throw new ValidationError('That day has passed. Choose today or later.');
    const beds = await selected(s, ids);
    const done = beds.filter((b) => !b.waitsFor);
    if (done.length) throw new ValidationError(`${plural(done.length, 'of these rentals needs', 'of these rentals need')} no visit: #${done.map((b) => b.rental.orderNumber).join(', #')}. Untick ${done.length === 1 ? 'it' : 'them'} first.`);
    for (const bed of beds) {
      const values = { day: plan.day, windowStart: plan.windowStart, windowEnd: plan.windowEnd, crew };
      if (bed.visit) await updateRecord(s, visitEntity, bed.visit.id, values);
      else await createRecord(s, visitEntity, { rentalId: bed.rental.id, kind: bed.waitsFor!, ...values });
    }
    return `${plural(beds.length, 'visit')} planned.`;
  });
}

export async function cancelVisit(ctx: BusinessContext, id: string): Promise<void> {
  requireId(id, 'visit');
  await withScope(ctx, P.rentalsWrite, async (s) => {
    await lockSchedule(s);
    const visit = await openVisit(s, id);
    await updateRecord(s, visitEntity, visit.id, { status: 'canceled', finishedAt: new Date(), finishedBy: ctx.actor.name });
  });
}

async function openVisit(s: Scope, id: string): Promise<Visit> {
  const visit = await getRecord(s, visitEntity, id);
  if (visit.status !== 'scheduled') throw new ValidationError('This visit was already recorded. Refresh the page to see how it went.');
  return visit;
}

export type VisitOutcome = { condition?: string; note?: string; photo?: Photo | null };

/** Delivered, or picked up. For a pickup the bed's condition is part of the answer. */
export async function completeVisit(ctx: BusinessContext, id: string, outcome: VisitOutcome): Promise<{ rentalId: string; kind: VisitKind }> {
  requireId(id, 'visit');
  const note = check(textField('The note', 500), outcome.note ?? '');
  return withScope(ctx, P.visitsWrite, async (s) => {
    await lockSchedule(s);
    const visit = await openVisit(s, id);
    const { rental } = await getBed(s, visit.rentalId);
    if (nextVisitFor(rental.stage) !== visit.kind) throw new ValidationError('This bed has moved on since the visit was planned. Refresh the page.');
    const today = todayIn(s);
    if (visit.kind === 'delivery') {
      if (rental.canceledInShopify) throw new ValidationError('This order was refunded or cancelled in Shopify. Do not deliver it.');
      await updateRecord(s, rentalEntity, rental.id, { stage: 'with_student', deliveredOn: today, recordedLater: false });
    } else {
      const condition = CONDITIONS.find((c) => c.key === outcome.condition)?.key;
      if (!condition) throw new ValidationError('Choose what shape the bed is in.');
      await updateRecord(s, rentalEntity, rental.id, { stage: 'returned', returnedOn: today, condition, recordedLater: false });
    }
    if (outcome.photo) await savePhoto(s, outcome.photo, VISIT_PHOTO, visit.id);
    await updateRecord(s, visitEntity, visit.id, { status: 'done', finishedAt: new Date(), finishedBy: ctx.actor.name, outcomeNote: note });
    return { rentalId: rental.id, kind: visit.kind };
  });
}

/** Nobody there, or it could not be done. The bed goes back on the "to schedule" list. */
export async function missVisit(ctx: BusinessContext, id: string, reason: string, photo: Photo | null = null): Promise<{ rentalId: string }> {
  requireId(id, 'visit');
  const note = check(z.string().trim().min(1, 'Say what happened.').max(500, 'That is too long (at most 500 characters).'), reason);
  return withScope(ctx, P.visitsWrite, async (s) => {
    await lockSchedule(s);
    const visit = await openVisit(s, id);
    if (photo) await savePhoto(s, photo, VISIT_PHOTO, visit.id);
    await updateRecord(s, visitEntity, visit.id, { status: 'missed', finishedAt: new Date(), finishedBy: ctx.actor.name, outcomeNote: note });
    return { rentalId: visit.rentalId };
  });
}

/** Catching up on what happened before the console was in use, for many beds at once. The day may be unknown. */
export async function recordEarlier(ctx: BusinessContext, rawIds: string[], what: 'delivered' | 'returned', rawDay: string): Promise<string> {
  const ids = requireIds(rawIds, 'rental');
  const day = check(dayField, rawDay);
  return withScope(ctx, P.rentalsWrite, async (s) => {
    await lockSchedule(s);
    if (day && day > todayIn(s)) throw new ValidationError('That day has not happened yet.');
    const beds = await selected(s, ids);
    const from = what === 'delivered' ? 'to_deliver' : 'with_student';
    const wrong = beds.filter((b) => b.group !== from);
    if (wrong.length) throw new ValidationError(`#${wrong.map((b) => b.rental.orderNumber).join(', #')} ${wrong.length === 1 ? 'is' : 'are'} not ${what === 'delivered' ? 'waiting for a delivery' : 'with a student'}. Untick ${wrong.length === 1 ? 'it' : 'them'} first.`);
    for (const bed of beds) {
      if (day && bed.rental.deliveredOn && what === 'returned' && day < bed.rental.deliveredOn) throw new ValidationError(`#${bed.rental.orderNumber} was delivered after that day.`);
      await updateRecord(s, rentalEntity, bed.rental.id, what === 'delivered' ? { stage: 'with_student', deliveredOn: day, recordedLater: true } : { stage: 'returned', returnedOn: day, condition: 'good' as ReturnCondition, recordedLater: true });
      if (bed.visit) await updateRecord(s, visitEntity, bed.visit.id, { status: 'canceled', outcomeNote: 'Recorded as done earlier' });
    }
    return `${plural(beds.length, 'bed')} marked as ${what === 'delivered' ? 'delivered' : 'picked up'}.`;
  });
}

export async function getVisit(s: Scope, id: string): Promise<{ visit: Visit; bed: Bed }> {
  requireId(id, 'visit');
  const visit = await getRecord(s, visitEntity, id);
  return { visit, bed: await getBed(s, visit.rentalId) };
}

export const visitsOf = (s: Scope, rentalId: string): Promise<Visit[]> => s.db.select().from(cbbVisits).where(and(s.where(cbbVisits), eq(cbbVisits.rentalId, rentalId))).orderBy(desc(cbbVisits.day), desc(cbbVisits.createdAt));
/** Every stop of a stretch of days, finished ones included; not the ones taken off the schedule. */
export const stopsBetween = (s: Scope, from: string, to: string): Promise<Visit[]> => s.db.select().from(cbbVisits).where(and(s.where(cbbVisits), gte(cbbVisits.day, from), lte(cbbVisits.day, to), ne(cbbVisits.status, 'canceled')));
export const visitTitle = (visit: Visit, bed: Bed): string => `${visitNoun(visit.kind)} · ${bed.rental.studentName ?? `#${bed.rental.orderNumber}`}`;
