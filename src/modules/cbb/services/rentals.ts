/** Fixing a rental by hand: where it goes, where it is, and its notes. */
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { customers } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { createRecord, getRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { readDorm, readRoom } from '../../_shared/campus/dorms';
import type { NoteRow } from '../../_shared/kit/kit';
import { check, dayField, noteField, requireId, requireUnchanged, textField } from '../../_shared/kit/services';
import { noteEntity, rentalEntity, termEntity, visitEntity } from '../entities';
import { P } from '../permissions';
import { CONDITIONS, nextVisitFor, type RentalStage } from '../rules';
import { cbbNotes, cbbRentals, cbbTerms } from '../schema';
import { bedsOfOrder, getBed, todayIn } from './beds';

const emailField = textField('The email', 200).refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'That email is not complete.');
const placeSchema = z.object({
  studentName: textField('The name', 120),
  phone: textField('The phone number', 40),
  email: emailField,
  building: textField('The building', 120).transform((v) => readDorm(v) ?? v),
  room: textField('The room', 40).transform((v) => (v ? (readRoom(v) ?? v) : null)),
  placeNotes: textField('The directions', 500),
});

export async function updatePlace(ctx: BusinessContext, id: string, raw: Record<string, string>): Promise<string> {
  requireId(id, 'rental');
  const place = check(placeSchema, raw);
  return withScope(ctx, P.rentalsWrite, async (s) => {
    const { rental } = await getBed(s, id);
    requireUnchanged(rental, raw.seenAt);
    const beds = raw.wholeOrder ? (await bedsOfOrder(s, rental.orderId)).map((b) => b.rental) : [rental];
    for (const bed of beds) await updateRecord(s, rentalEntity, bed.id, { ...place, placeEdited: true });
    return beds.length > 1 ? `Saved for all ${beds.length} beds.` : 'Saved.';
  });
}

const STAGE_KEYS = ['to_deliver', 'with_student', 'returned', 'canceled'] as const satisfies readonly RentalStage[];
const correctSchema = z
  .object({
    stage: z.enum(STAGE_KEYS, 'Choose where the bed is.'),
    deliveredOn: dayField,
    returnedOn: dayField,
    condition: z.union([z.literal(''), z.enum(CONDITIONS.map((c) => c.key) as [string, ...string[]])]).transform((v) => (v || null) as (typeof CONDITIONS)[number]['key'] | null),
    cancelReason: textField('The reason', 300),
  })
  .refine((v) => v.stage !== 'returned' || v.condition, 'Choose what shape the bed came back in.')
  .refine((v) => v.stage !== 'canceled' || v.cancelReason, 'Say why this rental is called off.')
  .refine((v) => !v.deliveredOn || !v.returnedOn || v.deliveredOn <= v.returnedOn, 'The pickup day is before the delivery day.');

/** Puts a rental right when something was recorded wrongly. Only the answers that fit the chosen state are kept. */
export async function correctRental(ctx: BusinessContext, id: string, raw: Record<string, string>): Promise<void> {
  requireId(id, 'rental');
  const v = check(correctSchema, raw);
  await withScope(ctx, P.rentalsWrite, async (s) => {
    const { rental, visit } = await getBed(s, id);
    requireUnchanged(rental, raw.seenAt);
    const today = todayIn(s);
    if ([v.deliveredOn, v.returnedOn].some((day) => day && day > today)) throw new ValidationError('That day has not happened yet.');
    const out = v.stage === 'with_student' || v.stage === 'returned';
    const back = v.stage === 'returned';
    const sameShape = back && v.condition === rental.condition;
    await updateRecord(s, rentalEntity, id, {
      stage: v.stage,
      deliveredOn: out ? v.deliveredOn : null,
      returnedOn: back ? v.returnedOn : null,
      condition: back ? v.condition : null,
      conditionOutcome: sameShape ? rental.conditionOutcome : null,
      conditionSettledOn: sameShape ? rental.conditionSettledOn : null,
      cancelReason: v.stage === 'canceled' ? v.cancelReason : null,
      recordedLater: true,
    });
    if (visit && nextVisitFor(v.stage) !== visit.kind) await updateRecord(s, visitEntity, visit.id, { status: 'canceled', outcomeNote: 'No longer needed after a correction' });
  });
}

// ---- terms -----------------------------------------------------------------------------------------

const termSchema = z
  .object({ deliverFrom: dayField, deliverBy: dayField, pickupFrom: dayField, pickupBy: dayField })
  .refine((t) => [t.deliverFrom, t.deliverBy, t.pickupFrom, t.pickupBy].filter(Boolean).every((day, i, all) => i === 0 || all[i - 1]! <= day!), 'These dates are out of order. Deliveries come first, then pickups, and each ends after it starts.');

export async function setTermDates(ctx: BusinessContext, id: string, raw: Record<string, string>): Promise<void> {
  requireId(id, 'term');
  const dates = check(termSchema, raw);
  await withScope(ctx, P.rentalsWrite, (s) => updateRecord(s, termEntity, id, dates));
}

export const listTerms = (s: Scope) =>
  s.db
    .select({ term: cbbTerms, beds: sql<number>`(select count(*)::int from ${cbbRentals} r where r.term_id = ${cbbTerms.id} and r.archived_at is null and not r.canceled_in_shopify)` })
    .from(cbbTerms)
    .where(s.where(cbbTerms))
    .orderBy(desc(cbbTerms.createdAt), cbbTerms.label);

// ---- notes -----------------------------------------------------------------------------------------

export type NoteSubject = { rentalId: string } | { customerId: string };

export function notesFor(s: Scope, subject: NoteSubject): Promise<NoteRow[]> {
  const on = 'rentalId' in subject ? eq(cbbNotes.rentalId, subject.rentalId) : eq(cbbNotes.customerId, subject.customerId);
  return s.db.select().from(cbbNotes).where(and(s.where(cbbNotes), on)).orderBy(desc(cbbNotes.createdAt)).limit(200);
}

export async function addNote(ctx: BusinessContext, subject: NoteSubject, raw: string): Promise<void> {
  const body = check(noteField, raw);
  const about = 'rentalId' in subject ? { rentalId: subject.rentalId } : { customerId: subject.customerId };
  requireId(Object.values(about)[0], 'record');
  await withScope(ctx, P.visitsWrite, async (s) => {
    if ('rentalId' in about && about.rentalId) await getRecord(s, rentalEntity, about.rentalId);
    else {
      const [customer] = await s.db.select({ id: customers.id }).from(customers).where(and(s.where(customers), eq(customers.id, (about as { customerId: string }).customerId))).limit(1);
      if (!customer) throw new NotFoundError('That customer was not found.');
    }
    await createRecord(s, noteEntity, { ...about, body, authorName: ctx.actor.name });
  });
}
