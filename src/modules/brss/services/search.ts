/** The console's search box (Ctrl/Cmd-K) on BRSS pages: orders, customers, appointments, items. */
import { withScope } from '@/core/db/scope';
import type { SearchHit } from '@/core/modules/contract';
import { listBusinessActivity } from '@/core/audit/read';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { APPOINTMENT_TYPE_LABELS, ORDER_STATUS_LABELS } from '../constants';
import { P } from '../permissions';
import { queryAppointments } from './appointments';
import { queryCustomers } from './customers';
import { queryItems } from './items';
import { queryOrders } from './orders';

/** Managers search everything by name, email, phone, order number or dorm. Crew get no search. */
export async function searchBrss(ctx: BusinessContext, query: string, basePath: string): Promise<SearchHit[]> {
  const q = query.trim();
  if (q.length < 2 || !can(ctx, P.ordersRead)) return [];
  return withScope(ctx, P.ordersRead, async (s) => {
    const [orders, people, visits, items] = await Promise.all([
      queryOrders(s, { q, limit: 8, tests: true }),
      queryCustomers(s, { q, limit: 8 }),
      queryAppointments(s, { q, limit: 6, tests: true }),
      queryItems(s, { q, limit: 6 }),
    ]);
    return [
      ...orders.rows.map(({ order, firstName, lastName }) => ({ group: 'Orders', label: `Order ${order.orderNumber}`, detail: `${`${firstName ?? ''} ${lastName ?? ''}`.trim() || 'No customer'} · ${ORDER_STATUS_LABELS[order.status]}`, href: `${basePath}/orders/${order.id}` })),
      ...people.rows.map(({ customer, profile }) => ({ group: 'Customers', label: `${customer.firstName} ${customer.lastName}`.trim() || 'Customer', detail: [customer.email, customer.phone, profile?.netId].filter(Boolean).join(' · '), href: `${basePath}/customers/${customer.id}` })),
      ...visits.rows.map(({ appointment, orderNumber }) => ({ group: 'Appointments', label: `${APPOINTMENT_TYPE_LABELS[appointment.type]} ${appointment.day ?? ''}`, detail: [appointment.building, orderNumber ? `order ${orderNumber}` : null].filter(Boolean).join(' · '), href: `${basePath}/appointments/${appointment.id}` })),
      ...items.rows.map(({ article, orderNumber }) => ({ group: 'Items', label: `Item ${article.articleNumber}`, detail: [article.description, orderNumber ? `order ${orderNumber}` : null].filter(Boolean).join(' · '), href: `${basePath}/items/${article.id}` })),
    ];
  });
}

/** The audit trail of one order: every change to it, its visits, its lines and its payments. */
export async function orderHistory(ctx: BusinessContext, ids: string[]) {
  if (!can(ctx, 'business.activity.read')) return [];
  const lists = await Promise.all(ids.slice(0, 60).map((id) => listBusinessActivity(ctx, { entityId: id, limit: 30, actors: 'all' }).then((r) => r.rows).catch(() => [])));
  return lists.flat().sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime()).slice(0, 120);
}
