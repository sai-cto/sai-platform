/** Summer turnover: who moves out, who moves in, the deposits held, and deposit deductions. */
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { archiveRecord, createRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { depositDeductionEntity } from '../entities';
import { P } from '../permissions';
import { coversLeaseYear } from '../rules';
import { sareDepositDeductions, sareInspections, sareLeases, sareUnits, sareUnitTurns } from '../schema';
import { requireId } from './leases';
import { leaseNames, loadPortfolio, type Lease, type UnitState } from './portfolio';

export type MoveOut = { state: UnitState; lease: Lease; deductedCents: number; reRented: boolean };
export type MoveIn = { state: UnitState; lease: Lease; name: string | null };

/**
 * The turnover board for the coming summer: leases that end before next lease year starts
 * (move-outs) and future leases (move-ins), with what is held and already deducted.
 */
export async function turnoverBoard(s: Scope, now: Date = new Date()) {
  const portfolio = await loadPortfolio(s, now);
  const leaving = portfolio.units.filter((u) => u.active && u.property.kind === 'residential' && !coversLeaseYear(u.active, portfolio.nextYear));
  const futureLeases = await s.db.select().from(sareLeases).where(and(s.where(sareLeases), eq(sareLeases.status, 'future'))).orderBy(asc(sareLeases.startDate));
  const leaseIds = leaving.map((u) => u.active!.id);
  const [deductions, names] = await Promise.all([
    leaseIds.length ? s.db.select({ leaseId: sareDepositDeductions.leaseId, cents: sql<number>`sum(${sareDepositDeductions.amountCents})::bigint` }).from(sareDepositDeductions).where(and(s.where(sareDepositDeductions), inArray(sareDepositDeductions.leaseId, leaseIds))).groupBy(sareDepositDeductions.leaseId) : Promise.resolve([]),
    leaseNames(s, futureLeases.map((l) => l.id)),
  ]);
  const deducted = new Map(deductions.map((d) => [d.leaseId, Number(d.cents)]));
  const stateOfUnit = new Map(portfolio.units.map((u) => [u.unit.id, u]));
  const moveOuts: MoveOut[] = leaving.map((state) => ({ state, lease: state.active!, deductedCents: deducted.get(state.active!.id) ?? 0, reRented: !!state.next }));
  const moveIns: MoveIn[] = futureLeases.filter((l) => stateOfUnit.has(l.unitId)).map((lease) => ({ state: stateOfUnit.get(lease.unitId)!, lease, name: names.get(lease.id) ?? null }));
  const depositsHeldCents = portfolio.units.reduce((sum, u) => sum + (u.active?.depositCents ?? 0), 0);
  return { portfolio, moveOuts, moveIns, depositsHeldCents };
}

/** Past summers: how many units turned each year and how long a turn took. */
export async function turnHistory(s: Scope) {
  const rows = await s.db
    .select({ year: sql<number>`extract(year from ${sareUnitTurns.moveOutDate})::int`, turns: sql<number>`count(*)::int`, avgDays: sql<number | null>`round(avg(${sareUnitTurns.totalDays}))::int`, billedCents: sql<number>`coalesce(sum(${sareUnitTurns.billedCents}), 0)::bigint` })
    .from(sareUnitTurns)
    .where(and(s.where(sareUnitTurns), sql`${sareUnitTurns.moveOutDate} is not null`))
    .groupBy(sql`1`)
    .orderBy(desc(sql`1`));
  return rows.map((r) => ({ ...r, billedCents: Number(r.billedCents) }));
}

export function recentInspections(s: Scope, limit: number) {
  return s.db.select({ inspection: sareInspections, unitName: sareUnits.name }).from(sareInspections).leftJoin(sareUnits, eq(sareUnits.id, sareInspections.unitId)).where(s.where(sareInspections)).orderBy(sql`${sareInspections.day} desc nulls last`).limit(limit);
}

const deductionInput = z.object({
  description: z.string().trim().min(2, 'Say what the deduction is for').max(200),
  amount: z.string().trim().regex(/^\$?\d{1,6}(\.\d{1,2})?$/, 'Enter the amount in dollars, like 150.00'),
});

/** Record a deduction from a lease's deposit. It cannot take the total above the deposit held. */
export function addDeduction(ctx: BusinessContext, leaseId: string, raw: unknown) {
  const parsed = deductionInput.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const amountCents = Math.round(Number(parsed.data.amount.replace('$', '')) * 100);
  if (amountCents <= 0) throw new ValidationError('The amount must be more than zero.');
  requireId(leaseId, 'lease');
  return withScope(ctx, P.turnoverWrite, async (s) => {
    // Lock the lease while the total is checked, so two people adding at once cannot pass the deposit together.
    const [lease] = await s.db.select().from(sareLeases).where(and(s.where(sareLeases), eq(sareLeases.id, leaseId))).for('update');
    if (!lease) throw new NotFoundError('That lease was not found.');
    const [sum] = await s.db.select({ cents: sql<number>`coalesce(sum(${sareDepositDeductions.amountCents}), 0)::bigint` }).from(sareDepositDeductions).where(and(s.where(sareDepositDeductions), eq(sareDepositDeductions.leaseId, leaseId)));
    if (Number(sum.cents) + amountCents > lease.depositCents) throw new ValidationError('That would take the deductions above the deposit held. Anything beyond the deposit is a charge to the resident, which comes with payments in a later phase.');
    return createRecord(s, depositDeductionEntity, { leaseId, description: parsed.data.description, amountCents });
  });
}

export function removeDeduction(ctx: BusinessContext, id: string) {
  requireId(id, 'deduction');
  return withScope(ctx, P.turnoverWrite, (s) => archiveRecord(s, depositDeductionEntity, id));
}
