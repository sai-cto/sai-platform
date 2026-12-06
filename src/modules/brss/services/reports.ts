/**
 * Reports (managers). Test orders are left out of every one. Each report is also a CSV
 * download (exports.ts); every download is logged.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { addDays, isOverdue, storageEndDue } from '../rules';
import { brssAppointments, brssCustomerProfiles, brssOrders, brssPayments } from '../schema';
import { today } from './common';
import { loadSettings } from './settings';

const notTestOrder = sql`(${brssOrders.isTest} is null or ${brssOrders.isTest} = false)`;

/** Deliveries by dorm: delivery visits (not cancelled, not no-show) for a date range, by building. */
export async function deliveriesByDorm(s: Scope, from: string, to: string) {
  return s.db
    .select({
      building: sql<string>`coalesce(${brssAppointments.building}, ${brssAppointments.region}, 'No building')`,
      day: brssAppointments.day,
      timeWindow: brssAppointments.timeWindow,
      room: brssAppointments.room,
      address1: brssAppointments.address1,
      city: brssAppointments.city,
      customer: sql<string>`coalesce(nullif(trim(${customers.firstName} || ' ' || ${customers.lastName}), ''), ${brssAppointments.contactName}, '')`,
      phone: sql<string | null>`coalesce(${brssAppointments.contactPhone}, ${customers.phone})`,
      orderId: brssOrders.id,
      orderNumber: brssOrders.orderNumber,
      warehouseNotes: brssOrders.warehouseNotes,
      orderLocation: brssOrders.orderLocation,
      estimatedBoxes: brssAppointments.estimatedBoxes,
      estimatedNonBoxed: brssAppointments.estimatedNonBoxed,
      status: brssAppointments.status,
      appointmentNumber: brssAppointments.appointmentNumber,
      appointmentId: brssAppointments.id,
    })
    .from(brssAppointments)
    .leftJoin(brssOrders, eq(brssOrders.id, brssAppointments.orderId))
    .leftJoin(customers, eq(customers.id, brssAppointments.customerId))
    .where(and(s.where(brssAppointments), eq(brssAppointments.type, 'delivery'), sql`${brssAppointments.status} not in ('cancelled', 'no_show')`, gte(brssAppointments.day, from), lte(brssAppointments.day, to), notTestOrder))
    .orderBy(asc(sql`coalesce(${brssAppointments.building}, ${brssAppointments.region}, 'No building')`), asc(brssAppointments.day), asc(brssAppointments.room))
    .limit(5000);
}

/** How customers found us: customers by referrer and the month they signed up. */
export async function referrers(s: Scope) {
  return s.db
    .select({ referrer: sql<string>`coalesce(${brssCustomerProfiles.referrer}, 'Not answered')`, month: sql<string>`to_char(coalesce(${brssCustomerProfiles.sfCreatedAt}, ${brssCustomerProfiles.createdAt}), 'YYYY-MM')`, n: sql<number>`count(*)::int` })
    .from(brssCustomerProfiles)
    .where(s.where(brssCustomerProfiles))
    .groupBy(sql`1`, sql`2`)
    .orderBy(sql`1`, sql`2 desc`);
}

/** Orders with unpaid lines (cancelled and test orders left out). */
export async function unpaidOrders(s: Scope) {
  return s.db
    .select({ id: brssOrders.id, orderNumber: brssOrders.orderNumber, status: brssOrders.status, orderDate: brssOrders.orderDate, unpaidItems: brssOrders.unpaidItems, totalCents: brssOrders.totalCents, paidCents: brssOrders.paidCents, customer: sql<string>`coalesce(trim(${customers.firstName} || ' ' || ${customers.lastName}), '')`, email: customers.email, phone: customers.phone })
    .from(brssOrders)
    .leftJoin(customers, eq(customers.id, brssOrders.customerId))
    .where(and(s.where(brssOrders), sql`${brssOrders.unpaidItems} > 0`, ne(brssOrders.status, 'cancelled'), eq(brssOrders.isTest, false)))
    .orderBy(desc(brssOrders.orderDate))
    .limit(5000);
}

/** Reminders sent in the last N days, by kind. */
export async function remindersSent(s: Scope, days = 7) {
  const since = new Date(Date.now() - days * 86400000);
  return s.db
    .select({ lastReminderType: brssAppointments.lastReminderType, lastReminderSentAt: brssAppointments.lastReminderSentAt, appointmentId: brssAppointments.id, appointmentNumber: brssAppointments.appointmentNumber, type: brssAppointments.type, day: brssAppointments.day, timeWindow: brssAppointments.timeWindow, status: brssAppointments.status, customer: sql<string>`coalesce(trim(${customers.firstName} || ' ' || ${customers.lastName}), '')`, orderNumber: brssOrders.orderNumber, orderId: brssOrders.id })
    .from(brssAppointments)
    .leftJoin(brssOrders, eq(brssOrders.id, brssAppointments.orderId))
    .leftJoin(customers, eq(customers.id, brssAppointments.customerId))
    .where(and(s.where(brssAppointments), gte(brssAppointments.lastReminderSentAt, since), notTestOrder))
    .orderBy(asc(brssAppointments.lastReminderType), desc(brssAppointments.lastReminderSentAt))
    .limit(5000);
}

/**
 * Storage ending and overdue: stored orders whose storage ends within 30 days or has ended,
 * with what the storage-end rules say is due today. Nothing is charged or sent from here.
 */
export async function storageEnding(s: Scope) {
  const settings = await loadSettings(s);
  const day = today();
  const rows = await s.db
    .select({ order: brssOrders, customer: sql<string>`coalesce(trim(${customers.firstName} || ' ' || ${customers.lastName}), '')`, email: customers.email, delivery: sql<boolean>`exists (select 1 from ${brssAppointments} a where a.order_id = ${brssOrders.id} and a.archived_at is null and a.type = 'delivery' and a.status not in ('cancelled', 'no_show'))` })
    .from(brssOrders)
    .leftJoin(customers, eq(customers.id, brssOrders.customerId))
    .where(and(s.where(brssOrders), sql`${brssOrders.types} @> '["storage"]'::jsonb`, isNull(brssOrders.deliveredOn), isNull(brssOrders.itemsDiscardedOn), inArray(brssOrders.status, ['open', 'activated']), lte(brssOrders.storageExpirationDate, addDays(day, 30)), eq(brssOrders.isTest, false)))
    .orderBy(asc(brssOrders.storageExpirationDate))
    .limit(5000);
  return rows.map((row) => {
    const deliveryArranged = row.delivery || row.order.types.includes('ship_to_home');
    return {
      ...row,
      deliveryArranged,
      overdue: isOverdue(row.order, day),
      due: storageEndDue({ order: row.order, today: day, graceDays: settings.storageGraceDays, deliveryArranged, monthsCharged: row.order.overdueMonthsCharged, chargeOverdueStorage: settings.chargeOverdueStorage, sendStorageEndEmails: settings.sendStorageEndEmails }),
    };
  });
}

/** Money received by year: payments (charges less refunds), test orders left out. */
export async function paidByYear(s: Scope) {
  return s.db
    .select({ year: sql<number>`extract(year from ${brssPayments.paidAt} at time zone 'America/New_York')::int`, payments: sql<number>`count(*)::int`, paidCents: sql<number>`coalesce(sum(${brssPayments.amountCents}), 0)::bigint`, refundedCents: sql<number>`coalesce(sum(${brssPayments.refundedCents}), 0)::bigint` })
    .from(brssPayments)
    .leftJoin(brssOrders, eq(brssOrders.id, brssPayments.orderId))
    .where(and(s.where(brssPayments), eq(brssPayments.kind, 'charge'), notTestOrder))
    .groupBy(sql`1`)
    .orderBy(sql`1 desc`);
}

export type ReportKey = 'deliveries' | 'referrers' | 'unpaid' | 'reminders' | 'storage' | 'paid';

export function runReport<T>(ctx: BusinessContext, fn: (s: Scope) => Promise<T>): Promise<T> {
  return withScope(ctx, P.reportsRead, fn);
}
