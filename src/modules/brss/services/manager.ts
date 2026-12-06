/** Manager tools: the dashboard numbers, campus move requests, the issue log, housing import. */
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { nextRecordNumber } from '@/core/records/numbering';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { ALL_BUILDINGS, ISSUE_AREAS, MOVE_STATUSES } from '../constants';
import { appointmentEntity, issueEntity, moveRequestEntity, orderEntity } from '../entities';
import { P } from '../permissions';
import { addDays, matchBuilding, parseHousingCsv } from '../rules';
import { brssAppointments, brssArticles, brssIssues, brssMoveRequests, brssOrders } from '../schema';
import { PAGE_SIZE, blankToNull, dollarsToCents, isUuid, oneOf, optionalDay, today } from './common';
import { missingLocationCondition } from './items';

const notTest = sql`(${brssOrders.isTest} is null or ${brssOrders.isTest} = false)`;

/** Monday of the week a day is in. */
export function mondayOf(day: string): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, weekday === 0 ? -6 : 1 - weekday);
}

export function dashboard(ctx: BusinessContext) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const day = today();
    const monday = mondayOf(day);
    const sunday = addDays(monday, 6);
    const visits = await s.db
      .select({ day: brssAppointments.day, type: brssAppointments.type, n: sql<number>`count(*)::int` })
      .from(brssAppointments)
      .leftJoin(brssOrders, eq(brssOrders.id, brssAppointments.orderId))
      .where(and(s.where(brssAppointments), gte(brssAppointments.day, monday), lte(brssAppointments.day, sunday), sql`${brssAppointments.status} not in ('cancelled', 'no_show')`, notTest))
      .groupBy(brssAppointments.day, brssAppointments.type);
    const count = (type: string, onlyToday: boolean) => visits.filter((v) => v.type === type && (!onlyToday || v.day === day)).reduce((sum, v) => sum + v.n, 0);
    const [unconfirmed] = await s.db.select({ n: sql<number>`count(*)::int` }).from(brssAppointments).leftJoin(brssOrders, eq(brssOrders.id, brssAppointments.orderId)).where(and(s.where(brssAppointments), eq(brssAppointments.status, 'unconfirmed'), gte(brssAppointments.day, day), notTest));
    const [unpaid] = await s.db
      .select({ n: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(greatest(${brssOrders.totalCents} - ${brssOrders.paidCents}, 0)), 0)::bigint` })
      .from(brssOrders)
      .where(and(s.where(brssOrders), sql`${brssOrders.unpaidItems} > 0`, ne(brssOrders.status, 'cancelled'), eq(brssOrders.isTest, false)));
    const [missing] = await s.db.select({ n: sql<number>`count(*)::int` }).from(brssArticles).where(and(s.where(brssArticles), missingLocationCondition()));
    const [moves] = await s.db.select({ n: sql<number>`count(*)::int` }).from(brssMoveRequests).where(and(s.where(brssMoveRequests), eq(brssMoveRequests.status, 'new')));
    const [issues] = await s.db.select({ n: sql<number>`count(*)::int` }).from(brssIssues).where(and(s.where(brssIssues), eq(brssIssues.resolved, false)));
    const [ending] = await s.db
      .select({ n: sql<number>`count(*)::int` })
      .from(brssOrders)
      .where(and(s.where(brssOrders), sql`${brssOrders.types} @> '["storage"]'::jsonb`, isNull(brssOrders.deliveredOn), isNull(brssOrders.itemsDiscardedOn), inArray(brssOrders.status, ['open', 'activated']), lte(brssOrders.storageExpirationDate, addDays(day, 14)), eq(brssOrders.isTest, false)));
    return {
      day,
      monday,
      sunday,
      today: { pickups: count('pickup', true), deliveries: count('delivery', true), supplies: count('supplies', true), packing: count('packing', true) },
      week: { pickups: count('pickup', false), deliveries: count('delivery', false), supplies: count('supplies', false), packing: count('packing', false) },
      unconfirmed: unconfirmed?.n ?? 0,
      unpaidOrders: unpaid?.n ?? 0,
      unpaidCents: Number(unpaid?.cents ?? 0),
      missingLocations: missing?.n ?? 0,
      newMoveRequests: moves?.n ?? 0,
      openIssues: issues?.n ?? 0,
      storageEnding: ending?.n ?? 0,
    };
  });
}

// ---- campus move requests --------------------------------------------------------------------

export type MoveInput = { contactName?: string; contactEmail?: string; contactPhone?: string; fromBuilding?: string; toBuilding?: string; moveDate?: string; whatIsMoving?: string; quote?: string; status?: string; notes?: string };

function moveValues(raw: MoveInput) {
  const contactName = blankToNull(raw.contactName, 120);
  if (!contactName) throw new ValidationError('Enter who is asking.');
  return {
    contactName,
    contactEmail: blankToNull(raw.contactEmail, 200),
    contactPhone: blankToNull(raw.contactPhone, 40),
    fromBuilding: blankToNull(raw.fromBuilding, 120),
    toBuilding: blankToNull(raw.toBuilding, 120),
    moveDate: optionalDay(raw.moveDate, 'The move date'),
    whatIsMoving: blankToNull(raw.whatIsMoving, 1000),
    quoteCents: dollarsToCents(raw.quote, 'The quote'),
    status: raw.status ? oneOf(raw.status, MOVE_STATUSES, 'a status') : ('new' as const),
    notes: blankToNull(raw.notes, 2000),
  };
}

export function listMoveRequests(ctx: BusinessContext, f: { status?: string; page: number }) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const where = and(s.where(brssMoveRequests), f.status && (MOVE_STATUSES as readonly string[]).includes(f.status) ? eq(brssMoveRequests.status, f.status as (typeof MOVE_STATUSES)[number]) : undefined);
    const rows = await s.db.select().from(brssMoveRequests).where(where).orderBy(desc(brssMoveRequests.createdAt)).limit(PAGE_SIZE).offset((f.page - 1) * PAGE_SIZE);
    return { rows, total: await s.db.$count(brssMoveRequests, where) };
  });
}

export function getMoveRequest(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.ordersRead, async (s) => {
    if (!isUuid(id)) throw new NotFoundError();
    const [row] = await s.db.select().from(brssMoveRequests).where(and(s.where(brssMoveRequests), eq(brssMoveRequests.id, id))).limit(1);
    if (!row) throw new NotFoundError();
    return row;
  });
}

export function createMoveRequest(ctx: BusinessContext, raw: MoveInput) {
  return withScope(ctx, P.movesManage, async (s) => {
    const [requestNumber] = await nextRecordNumber(s, moveRequestEntity, brssMoveRequests.requestNumber, 'MR');
    return createRecord(s, moveRequestEntity, { requestNumber, ...moveValues(raw) });
  });
}

export function updateMoveRequest(ctx: BusinessContext, id: string, raw: MoveInput) {
  return withScope(ctx, P.movesManage, (s) => updateRecord(s, moveRequestEntity, id, moveValues(raw)));
}

// ---- error and issue log ---------------------------------------------------------------------

export function listIssues(ctx: BusinessContext, f: { open?: boolean; area?: string; page: number }) {
  return withScope(ctx, P.ordersRead, async (s) => {
    const conditions: (SQL | undefined)[] = [s.where(brssIssues)];
    if (f.open) conditions.push(eq(brssIssues.resolved, false));
    if (f.area) conditions.push(eq(brssIssues.area, f.area));
    const where = and(...conditions);
    const rows = await s.db.select().from(brssIssues).where(where).orderBy(desc(brssIssues.occurredAt)).limit(PAGE_SIZE).offset((f.page - 1) * PAGE_SIZE);
    const areas = await s.db.selectDistinct({ area: brssIssues.area }).from(brssIssues).where(s.where(brssIssues)).orderBy(asc(brssIssues.area));
    return { rows, total: await s.db.$count(brssIssues, where), areas: [...new Set([...ISSUE_AREAS, ...areas.map((a) => a.area)])] };
  });
}

export function setIssueResolved(ctx: BusinessContext, id: string, resolved: boolean) {
  return withScope(ctx, P.movesManage, (s) => updateRecord(s, issueEntity, id, { resolved }));
}

// ---- housing import (August: where returning customers live now) -----------------------------

export type HousingResult = { line: number; netId: string; status: 'Ready' | 'No change' | 'Problem' | 'Updated' | 'Not a customer'; detail: string; orderNumber?: string };

async function housingPlan(s: Scope, text: string) {
  const parsed = parseHousingCsv(text);
  if (parsed.error) throw new ValidationError(parsed.error);
  // Orders still in storage, by NetID.
  const stored = await s.db
    .select({ id: brssOrders.id, orderNumber: brssOrders.orderNumber, netId: brssOrders.netId, currentBuilding: brssOrders.currentBuilding, currentRoom: brssOrders.currentRoom })
    .from(brssOrders)
    .where(and(s.where(brssOrders), sql`${brssOrders.types} @> '["storage"]'::jsonb`, inArray(brssOrders.status, ['open', 'activated']), isNull(brssOrders.deliveredOn), isNull(brssOrders.itemsDiscardedOn), sql`${brssOrders.netId} is not null`));
  const byNetId = new Map<string, typeof stored>();
  for (const order of stored) byNetId.set((order.netId as string).toLowerCase(), [...(byNetId.get((order.netId as string).toLowerCase()) ?? []), order]);
  const seen = new Set<string>();
  const results: (HousingResult & { apply?: { orderIds: string[]; building: string | null; room: string | null } })[] = [];
  for (const row of parsed.rows) {
    if (!row.netId) {
      results.push({ line: row.line, netId: '', status: 'Problem', detail: 'No NetID on this row.' });
      continue;
    }
    if (seen.has(row.netId)) {
      results.push({ line: row.line, netId: row.netId, status: 'Problem', detail: 'This NetID is on the list twice: only the first row is used.' });
      continue;
    }
    seen.add(row.netId);
    const orders = byNetId.get(row.netId);
    if (!orders) {
      results.push({ line: row.line, netId: row.netId, status: 'Not a customer', detail: 'No order in storage for this NetID.' });
      continue;
    }
    const match = matchBuilding(row.building, ALL_BUILDINGS);
    if (match.problem) {
      results.push({ line: row.line, netId: row.netId, status: 'Problem', detail: match.problem, orderNumber: orders[0].orderNumber });
      continue;
    }
    // A blank never erases what is already known.
    const building = match.building ?? orders[0].currentBuilding;
    const room = row.room.trim() || orders[0].currentRoom;
    const changed = orders.some((o) => o.currentBuilding !== building || o.currentRoom !== room);
    results.push({ line: row.line, netId: row.netId, status: changed ? 'Ready' : 'No change', detail: `${building ?? 'no building'}${room ? `, room ${room}` : ''}`, orderNumber: orders.map((o) => o.orderNumber).join(', '), apply: changed ? { orderIds: orders.map((o) => o.id), building, room } : undefined });
  }
  return results;
}

function strip(row: HousingResult & { apply?: unknown }): HousingResult {
  return { line: row.line, netId: row.netId, status: row.status, detail: row.detail, orderNumber: row.orderNumber };
}

/** Step 1: check the list and show what would change. Nothing is saved. */
export function previewHousing(ctx: BusinessContext, text: string): Promise<HousingResult[]> {
  return withScope(ctx, P.ordersWrite, async (s) => (await housingPlan(s, text)).map(strip));
}

/** Step 2: save the building and room on each matched order and its upcoming delivery visits. */
export function applyHousing(ctx: BusinessContext, text: string): Promise<{ updated: number; results: HousingResult[] }> {
  return withScope(ctx, P.ordersWrite, async (s) => {
    const plan = await housingPlan(s, text);
    let updated = 0;
    for (const row of plan) {
      if (!row.apply) continue;
      for (const orderId of row.apply.orderIds) {
        await updateRecord(s, orderEntity, orderId, { currentBuilding: row.apply.building, currentRoom: row.apply.room, housingUpdatedAt: new Date() });
        const deliveries = await s.db.select({ id: brssAppointments.id }).from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.orderId, orderId), eq(brssAppointments.type, 'delivery'), inArray(brssAppointments.status, ['unconfirmed', 'confirmed', 'truck_en_route'])));
        for (const visit of deliveries) await updateRecord(s, appointmentEntity, visit.id, { building: row.apply.building, room: row.apply.room });
      }
      row.status = 'Updated';
      updated += 1;
    }
    return { updated, results: plan.map(strip) };
  });
}
