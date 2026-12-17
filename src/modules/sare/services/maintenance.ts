/** Maintenance: the work order queue, one work order, and the vendors list. */
import { and, asc, eq, ilike, inArray, notInArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { workOrderEntity } from '../entities';
import { P } from '../permissions';
import { tellAboutOrder } from '../portal/maintenance';
import { sareProperties, sareUnits, sareVendors, sareWorkOrders, type WorkOrderPriority, type WorkOrderStatus, type WorkOrderType } from '../schema';
import { CLOSED_WORK_ORDER_STATUSES } from './dashboard';
import { PAGE_SIZE, requireId } from './leases';
import { today } from './portfolio';

export const WORK_ORDER_STATUSES: WorkOrderStatus[] = ['new', 'assigned', 'scheduled', 'waiting', 'work_done', 'completed', 'canceled'];
export const WORK_ORDER_PRIORITIES: WorkOrderPriority[] = ['urgent', 'normal', 'low'];
export const WORK_ORDER_TYPES: WorkOrderType[] = ['resident', 'internal', 'unit_turn'];

export type WorkOrderFilter = { status?: string; unit?: string; q?: string; page: number };

/** Work orders: "open" (the default) is everything not completed or canceled, urgent first. */
export async function listWorkOrders(s: Scope, filter: WorkOrderFilter) {
  const open = notInArray(sareWorkOrders.status, [...CLOSED_WORK_ORDER_STATUSES]);
  const statusWhere = filter.status === 'all' ? undefined : (WORK_ORDER_STATUSES as string[]).includes(filter.status ?? '') ? eq(sareWorkOrders.status, filter.status as WorkOrderStatus) : open;
  const q = filter.q?.trim();
  const where = and(
    s.where(sareWorkOrders),
    statusWhere,
    filter.unit ? eq(sareWorkOrders.unitId, filter.unit) : undefined,
    q ? or(ilike(sareWorkOrders.description, `%${q}%`), ilike(sareWorkOrders.number, `%${q}%`), ilike(sareUnits.name, `%${q}%`)) : undefined,
  );
  const [rows, [count], counts] = await Promise.all([
    s.db
      .select({ order: sareWorkOrders, unitName: sareUnits.name, vendor: sareVendors.company })
      .from(sareWorkOrders)
      .leftJoin(sareUnits, eq(sareUnits.id, sareWorkOrders.unitId))
      .leftJoin(sareVendors, eq(sareVendors.id, sareWorkOrders.vendorId))
      .where(where)
      .orderBy(sql`case when ${sareWorkOrders.status} in ('completed', 'canceled') then 1 else 0 end`, sql`case ${sareWorkOrders.priority} when 'urgent' then 0 when 'normal' then 1 else 2 end`, sql`${sareWorkOrders.requestedAt} desc nulls last`, asc(sareWorkOrders.id))
      .limit(PAGE_SIZE)
      .offset((filter.page - 1) * PAGE_SIZE),
    s.db.select({ n: sql<number>`count(*)::int` }).from(sareWorkOrders).leftJoin(sareUnits, eq(sareUnits.id, sareWorkOrders.unitId)).where(where),
    s.db.select({ status: sareWorkOrders.status, n: sql<number>`count(*)::int` }).from(sareWorkOrders).where(s.where(sareWorkOrders)).groupBy(sareWorkOrders.status),
  ]);
  const byStatus = Object.fromEntries(counts.map((c) => [c.status, c.n])) as Partial<Record<WorkOrderStatus, number>>;
  const openCount = counts.filter((c) => !(CLOSED_WORK_ORDER_STATUSES as readonly string[]).includes(c.status)).reduce((sum, c) => sum + c.n, 0);
  return { rows, total: count.n, byStatus, openCount, allCount: counts.reduce((sum, c) => sum + c.n, 0) };
}

export async function getWorkOrder(s: Scope, id: string) {
  requireId(id, 'work order');
  const [row] = await s.db
    .select({ order: sareWorkOrders, unitName: sareUnits.name, property: sareProperties.name })
    .from(sareWorkOrders)
    .leftJoin(sareUnits, eq(sareUnits.id, sareWorkOrders.unitId))
    .leftJoin(sareProperties, eq(sareProperties.id, sareWorkOrders.propertyId))
    .where(and(s.where(sareWorkOrders), eq(sareWorkOrders.id, id)));
  if (!row) throw new NotFoundError('That work order was not found.');
  return row;
}

export function listVendors(s: Scope) {
  return s.db.select().from(sareVendors).where(s.where(sareVendors)).orderBy(asc(sareVendors.doNotUse), asc(sareVendors.company));
}

/** Units for a picker: id and name, apartments first. */
export function unitOptions(s: Scope) {
  return s.db.select({ id: sareUnits.id, name: sareUnits.name, propertyId: sareUnits.propertyId }).from(sareUnits).where(s.where(sareUnits)).orderBy(asc(sareUnits.name));
}

/** How many work orders each vendor has had (all time). */
export async function vendorUse(s: Scope): Promise<Map<string, number>> {
  const rows = await s.db.select({ vendorId: sareWorkOrders.vendorId, n: sql<number>`count(*)::int` }).from(sareWorkOrders).where(and(s.where(sareWorkOrders), sql`${sareWorkOrders.vendorId} is not null`)).groupBy(sareWorkOrders.vendorId);
  return new Map(rows.map((r) => [r.vendorId!, r.n]));
}

const newOrder = z.object({
  unitId: z.string().uuid('Choose a unit'),
  description: z.string().trim().min(3, 'Say what needs doing').max(4000),
  priority: z.enum(['urgent', 'normal', 'low']),
  type: z.enum(['resident', 'internal', 'unit_turn']),
  requestedBy: z.string().trim().max(200).optional(),
});

/** The next number after the highest one used ("947" after AppFolio's "946-1"). */
export async function nextNumber(s: Scope): Promise<string> {
  const [row] = await s.db.select({ max: sql<number>`coalesce(max(nullif(regexp_replace(${sareWorkOrders.number}, '-.*$', ''), '')::int), 0)` }).from(sareWorkOrders).where(and(s.where(sareWorkOrders, 'include'), sql`${sareWorkOrders.number} ~ '^[0-9]+(-[0-9]+)?$'`));
  return String(Number(row.max) + 1);
}

export function createWorkOrder(ctx: BusinessContext, raw: unknown) {
  const parsed = newOrder.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  return withScope(ctx, P.maintenanceWrite, async (s) => {
    const [unit] = await s.db.select({ id: sareUnits.id, propertyId: sareUnits.propertyId }).from(sareUnits).where(and(s.where(sareUnits), eq(sareUnits.id, parsed.data.unitId)));
    if (!unit) throw new ValidationError('Choose a unit from the list.');
    return createRecord(s, workOrderEntity, {
      number: await nextNumber(s), unitId: unit.id, propertyId: unit.propertyId, description: parsed.data.description, priority: parsed.data.priority, type: parsed.data.type,
      status: 'new', requestedBy: parsed.data.requestedBy || null, requestedAt: new Date(),
    });
  });
}

const orderUpdate = z.object({
  status: z.enum(['new', 'assigned', 'scheduled', 'waiting', 'work_done', 'completed', 'canceled']),
  assignee: z.string().trim().max(200),
  vendorId: z.string().uuid().or(z.literal('')),
  scheduledOn: z.string().date('The scheduled date must be a real date').or(z.literal('')),
  statusNotes: z.string().trim().max(2000),
});

/** Move a work order along: status, who has it, when. Completing it stamps today's date. */
export function updateWorkOrder(ctx: BusinessContext, id: string, raw: unknown) {
  const parsed = orderUpdate.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const input = parsed.data;
  return withScope(ctx, P.maintenanceWrite, async (s) => {
    const { order } = await getWorkOrder(s, id);
    if (input.vendorId) {
      const [vendor] = await s.db.select({ id: sareVendors.id, doNotUse: sareVendors.doNotUse }).from(sareVendors).where(and(s.where(sareVendors), inArray(sareVendors.id, [input.vendorId])));
      if (!vendor) throw new ValidationError('Choose a vendor from the list.');
      if (vendor.doNotUse && vendor.id !== order.vendorId) throw new ValidationError('That vendor is marked "do not use".');
    }
    if (input.status === 'scheduled' && !input.scheduledOn) throw new ValidationError('Give the date it is scheduled for.');
    const completedOn = input.status === 'completed' ? (order.completedOn ?? today()) : null;
    const updated = await updateRecord(s, workOrderEntity, id, { status: input.status, assignee: input.assignee || null, vendorId: input.vendorId || null, scheduledOn: input.scheduledOn || null, statusNotes: input.statusNotes || null, completedOn });
    await tellAboutOrder(s, order, updated);
    return updated;
  });
}
