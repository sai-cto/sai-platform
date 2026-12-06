/**
 * CSV downloads (BRSS Admin only: brss.exports). Each is the same query its page shows, without
 * the page limit, and every download is written to the activity log. Never card details.
 */
import { withScope, type Scope } from '@/core/db/scope';
import type { StaffExport } from '@/core/modules/contract';
import { csvText, logListExport } from '@/core/records/export';
import type { BusinessContext } from '@/core/tenancy/context';
import { APPOINTMENT_STATUS_LABELS, APPOINTMENT_TYPE_LABELS, ARTICLE_STATUS_LABELS, ARTICLE_TYPE_LABELS, ORDER_STATUS_LABELS, ORDER_TYPE_LABELS } from '../constants';
import { P } from '../permissions';
import { addDays, locationText } from '../rules';
import { queryAppointments } from './appointments';
import { today } from './common';
import { queryCustomers } from './customers';
import { queryItems } from './items';
import { queryOrders } from './orders';
import { deliveriesByDorm, paidByYear, referrers, remindersSent, storageEnding, unpaidOrders } from './reports';

export const EXPORT_LISTS = ['orders', 'appointments', 'customers', 'items', 'deliveries', 'referrers', 'unpaid', 'reminders', 'storage', 'paid'] as const;
export type ExportList = (typeof EXPORT_LISTS)[number];

const dollars = (cents: number | null | undefined) => (cents == null ? '' : (Number(cents) / 100).toFixed(2));
const LIMIT = 5000;

type Table = { label: string; entityType: string; header: string[]; rows: unknown[][] };

async function build(s: Scope, list: ExportList, q: Record<string, string | undefined>): Promise<Table> {
  switch (list) {
    case 'orders': {
      const { rows } = await queryOrders(s, { q: q.q, status: q.status, type: q.type, unpaid: q.unpaid === '1', tests: q.tests === '1', stored: q.stored === '1', from: q.from, to: q.to, limit: LIMIT });
      return {
        label: 'Orders',
        entityType: 'brss.order',
        header: ['Order', 'Status', 'Placed', 'Customer', 'Email', 'Phone', 'Types', 'Storage term (months)', 'Storage starts', 'Storage ends', 'Subtotal', 'Discount', 'Tax', 'Tip', 'Total', 'Paid', 'Unpaid lines', 'Order location', 'Warehouse', 'Delivered', 'Test order', 'Salesforce id'],
        rows: rows.map(({ order: o, firstName, lastName, email, phone }) => [o.orderNumber, ORDER_STATUS_LABELS[o.status], o.orderDate, `${firstName ?? ''} ${lastName ?? ''}`.trim(), email, phone, o.types.map((t) => ORDER_TYPE_LABELS[t]).join('; '), o.storageTermMonths, o.storageEffectiveDate, o.storageExpirationDate, dollars(o.subtotalCents), dollars(o.discountCents), dollars(o.taxCents), dollars(o.tipCents), dollars(o.totalCents), dollars(o.paidCents), o.unpaidItems, o.orderLocation, o.warehouseNotes, o.deliveredOn, o.isTest ? 'Yes' : 'No', o.sfId]),
      };
    }
    case 'appointments': {
      const { rows } = await queryAppointments(s, { q: q.q, from: q.from, to: q.to, status: q.status, type: q.type, building: q.building, limit: LIMIT });
      return {
        label: 'Appointments',
        entityType: 'brss.appointment',
        header: ['Appointment', 'Type', 'Status', 'Date', 'Window', 'Region', 'Building', 'Room', 'Address', 'Customer', 'Phone', 'Order', 'Est. boxes', 'Est. non-boxed', 'Notes'],
        rows: rows.map(({ appointment: a, orderNumber, firstName, lastName, phone }) => [a.appointmentNumber, APPOINTMENT_TYPE_LABELS[a.type], APPOINTMENT_STATUS_LABELS[a.status], a.day, a.timeWindow, a.region, a.building, a.room, a.address1, `${firstName ?? ''} ${lastName ?? ''}`.trim() || a.contactName, a.contactPhone ?? phone, orderNumber, a.estimatedBoxes, a.estimatedNonBoxed, a.notes]),
      };
    }
    case 'customers': {
      const { rows } = await queryCustomers(s, { q: q.q, limit: LIMIT });
      return {
        label: 'Customers',
        entityType: 'core.customer',
        header: ['First name', 'Last name', 'Email', 'Phone', 'NetID', 'Class year', 'Major', 'College', 'How they found us', 'SMS marketing opt-in', 'Orders'],
        rows: rows.map(({ customer: c, profile: p, orders }) => [c.firstName, c.lastName, c.email, c.phone, p?.netId, p?.classYear, p?.major, p?.college, p?.referrer, p?.smsMarketingOptIn ? 'Yes' : 'No', orders]),
      };
    }
    case 'items': {
      const { rows } = await queryItems(s, { q: q.q, status: q.status, type: q.type, warehouse: q.warehouse, missing: q.missing === '1', limit: LIMIT });
      return {
        label: 'Items',
        entityType: 'brss.article',
        header: ['Item', 'Type', 'Description', 'Status', 'Billable weight', 'Warehouse', 'Section', 'Row', 'Pallet', 'Location', 'Customer', 'Order'],
        rows: rows.map(({ article: a, firstName, lastName, orderNumber }) => [a.articleNumber, ARTICLE_TYPE_LABELS[a.type], a.description, a.status ? ARTICLE_STATUS_LABELS[a.status] : '', a.billableWeight, a.warehouse, a.section, a.row, a.pallet, locationText(a), `${firstName ?? ''} ${lastName ?? ''}`.trim(), orderNumber]),
      };
    }
    case 'deliveries': {
      const from = q.from ?? addDays(today(), 1);
      const rows = await deliveriesByDorm(s, from, q.to ?? from);
      return {
        label: 'Deliveries by dorm',
        entityType: 'brss.appointment',
        header: ['Building', 'Date', 'Window', 'Room', 'Address', 'City', 'Customer', 'Phone', 'Order', 'Warehouse', 'Order location', 'Est. boxes', 'Est. non-boxed', 'Status', 'Appointment'],
        rows: rows.map((r) => [r.building, r.day, r.timeWindow, r.room, r.address1, r.city, r.customer, r.phone, r.orderNumber, r.warehouseNotes, r.orderLocation, r.estimatedBoxes, r.estimatedNonBoxed, APPOINTMENT_STATUS_LABELS[r.status], r.appointmentNumber]),
      };
    }
    case 'referrers': {
      const rows = await referrers(s);
      return { label: 'How customers found us', entityType: 'brss.customer_profile', header: ['How they found us', 'Month signed up', 'Customers'], rows: rows.map((r) => [r.referrer, r.month, r.n]) };
    }
    case 'unpaid': {
      const rows = await unpaidOrders(s);
      return { label: 'Unpaid orders', entityType: 'brss.order', header: ['Order', 'Status', 'Placed', 'Customer', 'Email', 'Phone', 'Unpaid lines', 'Total', 'Paid', 'Balance'], rows: rows.map((r) => [r.orderNumber, ORDER_STATUS_LABELS[r.status], r.orderDate, r.customer, r.email, r.phone, r.unpaidItems, dollars(r.totalCents), dollars(r.paidCents), dollars(Math.max(r.totalCents - r.paidCents, 0))]) };
    }
    case 'reminders': {
      const rows = await remindersSent(s);
      return { label: 'Reminders sent (last 7 days)', entityType: 'brss.appointment', header: ['Reminder', 'Sent', 'Appointment', 'Type', 'Date', 'Window', 'Status', 'Customer', 'Order'], rows: rows.map((r) => [r.lastReminderType, r.lastReminderSentAt?.toISOString(), r.appointmentNumber, APPOINTMENT_TYPE_LABELS[r.type], r.day, r.timeWindow, APPOINTMENT_STATUS_LABELS[r.status], r.customer, r.orderNumber]) };
    }
    case 'storage': {
      const rows = await storageEnding(s);
      return { label: 'Storage ending and overdue', entityType: 'brss.order', header: ['Order', 'Customer', 'Email', 'Storage ends', 'Overdue', 'Delivery arranged', 'Due today'], rows: rows.map((r) => [r.order.orderNumber, r.customer, r.email, r.order.storageExpirationDate, r.overdue ? 'Yes' : 'No', r.deliveryArranged ? 'Yes' : 'No', r.due ?? '']) };
    }
    case 'paid': {
      const rows = await paidByYear(s);
      return { label: 'Money received by year', entityType: 'brss.payment', header: ['Year', 'Payments', 'Received', 'Refunded', 'Net'], rows: rows.map((r) => [r.year, r.payments, dollars(Number(r.paidCents)), dollars(Number(r.refundedCents)), dollars(Number(r.paidCents) - Number(r.refundedCents))]) };
    }
  }
}

export async function staffExports(ctx: BusinessContext, list: string, query: Record<string, string | undefined>): Promise<StaffExport | null> {
  if (!(EXPORT_LISTS as readonly string[]).includes(list)) return null;
  return withScope(ctx, P.exports, async (s) => {
    const table = await build(s, list as ExportList, query);
    const filters = Object.fromEntries(Object.entries(query).filter(([key, value]) => value && key !== 'page').map(([key, value]) => [key, value ?? null]));
    await logListExport(s, { entityType: table.entityType, list, label: table.label, filters, rows: table.rows.length });
    return { filename: `brss-${list}-${today()}.csv`, csv: csvText(table.header, table.rows), rows: table.rows.length };
  });
}
