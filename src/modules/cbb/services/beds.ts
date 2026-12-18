/** Loading beds with everything that decides what they need next. */
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { NotFoundError } from '@/core/errors';
import { byRoom } from '../../_shared/campus/dorms';
import { requireId } from '../../_shared/kit/services';
import { localDay } from '../../_shared/shop/days';
import { readBed, type Bed } from '../board';
import { cbbOrders, cbbRentals, cbbTerms, cbbVisits } from '../schema';

export const todayIn = (s: Scope, now: Date = new Date()): string => localDay(now, s.ctx.business.timeZone);

async function read(s: Scope, where: SQL | undefined, today: string): Promise<Bed[]> {
  const r = cbbRentals;
  const rows = await s.db
    .select({ rental: r, term: cbbTerms, risk: cbbOrders.risk, shipTo: cbbOrders.shipTo })
    .from(r)
    .innerJoin(cbbOrders, eq(cbbOrders.id, r.orderId))
    .leftJoin(cbbTerms, eq(cbbTerms.id, r.termId))
    .where(and(s.where(r), where))
    .orderBy(desc(r.placedOn), desc(r.orderNumber), asc(r.ordinal));
  if (!rows.length) return [];
  const v = cbbVisits;
  const open = await s.db.select().from(v).where(and(s.where(v), eq(v.status, 'scheduled')));
  const missed = await s.db.select({ rentalId: v.rentalId, kind: v.kind, n: sql<number>`count(*)::int` }).from(v).where(and(s.where(v), eq(v.status, 'missed'))).groupBy(v.rentalId, v.kind);
  const visitOf = new Map(open.map((x) => [x.rentalId, x]));
  const missedOf = new Map(missed.map((x) => [`${x.rentalId}:${x.kind}`, x.n]));
  return rows.map((row) => readBed({ ...row, visit: visitOf.get(row.rental.id) ?? null, missed: missedOf.get(`${row.rental.id}:${row.rental.stage === 'to_deliver' ? 'delivery' : 'pickup'}`) ?? 0 }, today));
}

export const loadBeds = (s: Scope, today: string = todayIn(s)): Promise<Bed[]> => read(s, undefined, today);
export const bedsOfOrder = (s: Scope, orderId: string): Promise<Bed[]> => read(s, eq(cbbRentals.orderId, orderId), todayIn(s));
export const bedsOfCustomer = (s: Scope, customerId: string): Promise<Bed[]> => read(s, eq(cbbRentals.customerId, customerId), todayIn(s));
export const bedsByIds = async (s: Scope, ids: string[]): Promise<Bed[]> => (ids.length ? read(s, inArray(cbbRentals.id, ids), todayIn(s)) : []);

export async function getBed(s: Scope, id: string): Promise<Bed> {
  requireId(id, 'rental');
  const [bed] = await read(s, eq(cbbRentals.id, id), todayIn(s));
  if (!bed) throw new NotFoundError('That rental was not found.');
  return bed;
}

/** Walking order: building, then room. Beds without an address come last. */
export const byDoor = (a: Bed, b: Bed): number => Number(!a.rental.building) - Number(!b.rental.building) || (a.rental.building ?? '').localeCompare(b.rental.building ?? '') || byRoom(a.rental, b.rental) || a.rental.orderNumber.localeCompare(b.rental.orderNumber);
