/** Money a student owes outside the rental: written down and followed up here, collected in Shopify. Nothing is ever charged from the console. */
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { createRecord, getRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { check, moneyField, requireId, textField } from '../../_shared/kit/services';
import { chargeEntity } from '../entities';
import { P } from '../permissions';
import { CHARGE_LABELS, type ChargeKind, type ChargeStatus } from '../rules';
import { cbbCharges, cbbRentals } from '../schema';
import { getBed, todayIn } from './beds';

export type Charge = typeof cbbCharges.$inferSelect;
export type ChargeRow = { charge: Charge; orderNumber: string; studentName: string | null };

const chargeSchema = z.object({ kind: z.enum(Object.keys(CHARGE_LABELS) as [ChargeKind, ...ChargeKind[]], 'Choose what it is for.'), amount: moneyField(), note: textField('The note', 300) });

export async function addCharge(ctx: BusinessContext, rentalId: string, raw: Record<string, string>): Promise<void> {
  const { kind, amount, note } = check(chargeSchema, raw);
  await withScope(ctx, P.moneyWrite, async (s) => {
    await getBed(s, rentalId);
    await createRecord(s, chargeEntity, { rentalId, kind, amountCents: amount, note, addedOn: todayIn(s) });
  });
}

export async function settleCharge(ctx: BusinessContext, id: string, status: string): Promise<void> {
  requireId(id, 'charge');
  const next = check(z.enum(['owed', 'paid', 'waived'] satisfies [ChargeStatus, ...ChargeStatus[]]), status);
  await withScope(ctx, P.moneyWrite, async (s) => {
    await getRecord(s, chargeEntity, id);
    await updateRecord(s, chargeEntity, id, { status: next, settledOn: next === 'owed' ? null : todayIn(s) });
  });
}

export const listCharges = (s: Scope, status?: ChargeStatus): Promise<ChargeRow[]> =>
  s.db
    .select({ charge: cbbCharges, orderNumber: cbbRentals.orderNumber, studentName: cbbRentals.studentName })
    .from(cbbCharges)
    .innerJoin(cbbRentals, eq(cbbRentals.id, cbbCharges.rentalId))
    .where(and(s.where(cbbCharges), status ? eq(cbbCharges.status, status) : undefined))
    .orderBy(desc(cbbCharges.addedOn), desc(cbbCharges.createdAt))
    .limit(500);

export const chargesOf = (s: Scope, rentalIds: string[]): Promise<Charge[]> => (rentalIds.length ? s.db.select().from(cbbCharges).where(and(s.where(cbbCharges), inArray(cbbCharges.rentalId, rentalIds))).orderBy(desc(cbbCharges.addedOn)) : Promise.resolve([]));
