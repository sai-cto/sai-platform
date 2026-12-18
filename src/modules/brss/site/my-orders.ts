/**
 * "Order & Appointment Management" (BRSS_OrdersDashboard): the customer's own orders, and what every
 * page about one order loads first. A customer only ever reaches their own: each query here is
 * narrowed to their id, and an order that is someone else's is "not found".
 */
import { and, asc, desc, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { APPOINTMENT_TYPE_LABELS, ORDER_STATUS_LABELS, ORDER_TYPE_LABELS } from '../constants';
import { P } from '../permissions';
import { windowStartMinutes } from '../rules';
import { brssAppointments, brssArticles, brssOrderArticles, brssOrders, brssPayments } from '../schema';
import type { Appointment } from '../services/appointments';
import { loadCatalog } from '../services/catalog';
import { isUuid } from '../services/common';
import { activeLines, type Order } from '../services/orders';
import { loadSettings } from '../services/settings';
import type { SiteCustomer } from './accounts';
import { attrs, html, paddedDay, usd, type Html } from './html';

export const PAGE_TITLE = 'Order & Appointment Management';

/** A delivery is arranged: a live (or finished) delivery visit, or a day to ship the stored items home. */
export function deliveryScheduled(order: Pick<Order, 'types' | 'shipHomeDate'>, visits: Pick<Appointment, 'type' | 'status'>[]): boolean {
  return (order.types.includes('ship_to_home') && !!order.shipHomeDate) || visits.some((v) => v.type === 'delivery' && v.status !== 'cancelled' && v.status !== 'no_show');
}

/** By day, then by the start of the window; visits without a day come last. */
export const bySlot = (a: Appointment, b: Appointment): number => (a.day ?? '9').localeCompare(b.day ?? '9') || windowStartMinutes(a.timeWindow) - windowStartMinutes(b.timeWindow);

export const ownOrders = (s: Scope, me: SiteCustomer) => and(s.where(brssOrders), eq(brssOrders.customerId, me.customer.id), eq(brssOrders.awaitingPayment, false));

/** The customer's order, or null when there is none with this id (or it is not theirs). */
export async function ownOrder(s: Scope, me: SiteCustomer, id: string | null): Promise<Order | null> {
  if (!isUuid(id)) return null;
  const [order] = await s.db.select().from(brssOrders).where(and(ownOrders(s, me), eq(brssOrders.id, id))).limit(1);
  return order ?? null;
}

/** An order with everything its page shows. */
export async function loadOwnOrder(s: Scope, me: SiteCustomer, id: string | null) {
  const order = await ownOrder(s, me, id);
  if (!order) return null;
  const items = await s.db
    .select({ article: brssArticles, imported: brssOrderArticles.sfId })
    .from(brssOrderArticles)
    .innerJoin(brssArticles, eq(brssArticles.id, brssOrderArticles.articleId))
    .where(and(s.where(brssOrderArticles), eq(brssOrderArticles.orderId, order.id), isNull(brssArticles.archivedAt)))
    .orderBy(desc(brssArticles.articleNumber));
  const visits = await s.db.select().from(brssAppointments).where(and(s.where(brssAppointments), eq(brssAppointments.orderId, order.id)));
  const payments = await s.db.select().from(brssPayments).where(and(s.where(brssPayments), eq(brssPayments.orderId, order.id))).orderBy(desc(brssPayments.paidAt));
  return {
    order,
    articles: items.map((row) => row.article),
    /** Items added in the console: the pricing rules still own their first-term charge. */
    newArticleIds: items.filter((row) => row.imported === null).map((row) => row.article.id),
    visits: visits.sort(bySlot),
    payments,
    lines: await activeLines(s, order.id),
    catalog: await loadCatalog(s),
    settings: await loadSettings(s),
  };
}
export type OwnOrder = NonNullable<Awaited<ReturnType<typeof loadOwnOrder>>>;

const MOST_ORDERS = 500;

async function loadDashboard(me: SiteCustomer, all: boolean) {
  return withScope(me.ctx, P.ordersRead, async (s) => {
    const orders = await s.db
      .select()
      .from(brssOrders)
      .where(and(ownOrders(s, me), all ? undefined : notInArray(brssOrders.status, ['closed', 'cancelled'])))
      .orderBy(desc(brssOrders.orderDate), desc(brssOrders.orderNumber))
      .limit(MOST_ORDERS);
    const ids = orders.map((o) => o.id);
    if (ids.length === 0) return [];
    const visits = await s.db.select().from(brssAppointments).where(and(s.where(brssAppointments), inArray(brssAppointments.orderId, ids))).orderBy(asc(brssAppointments.day));
    const items = await s.db
      .select({ orderId: brssOrderArticles.orderId })
      .from(brssOrderArticles)
      .innerJoin(brssArticles, eq(brssArticles.id, brssOrderArticles.articleId))
      .where(and(s.where(brssOrderArticles), inArray(brssOrderArticles.orderId, ids), isNull(brssArticles.archivedAt)));
    return orders.map((order) => {
      const own = visits.filter((v) => v.orderId === order.id).sort(bySlot);
      return { order, scheduled: deliveryScheduled(order, own), visits: all ? own : own.filter((v) => v.status !== 'completed' && v.status !== 'cancelled'), items: items.filter((i) => i.orderId === order.id).length };
    });
  });
}

const WELCOME = (firstName: string) => html`<div style="margin: 0 0 24px; padding: 20px 24px; background: #FFFFFF; border: 2px solid #1A1614; box-shadow: 6px 6px 0 #1A1614">
<p style="margin: 0 0 6px; font-weight: 800; font-size: 20px">Thanks for signing up, ${firstName}!</p>
<p style="margin: 0 0 16px">Your account is ready. Book storage or shipping, or order boxes and tape.</p>
<a href="/BRSS_CreateComplexOrder" style="display: inline-flex; align-items: center; min-height: 48px; padding: 0 24px; background: #B31B1B; color: #FFFFFF; font-weight: 800; text-decoration: none; text-transform: uppercase; letter-spacing: 0.05em; font-size: 14px">Create an order</a>
</div>`;

const COLUMNS = ['ID', 'Status', 'Type', 'Amount', 'No. Items', 'Order Placed', 'Storage Expiration', 'Delivery Scheduled', 'Appointments'];
const WIDTHS = ['10%', '6%', '10%', '10%', '7%', '10%', '10%', '8%'];

export async function dashboardPage(me: SiteCustomer, query: URLSearchParams): Promise<Html> {
  const all = query.get('all') === '1';
  const rows = await loadDashboard(me, all);
  return html`<div class="main orders-dashboard"><div class="wrapper">
<h1>${PAGE_TITLE}</h1>
${query.get('welcome') === '1' ? WELCOME(me.customer.firstName ?? '') : null}
<div class="clearfix">
<p class="orders-dashboard-info">To manage orders (i.e., view payments, extend storage, schedule delivery, request shipping) click on the Order ID number</p>
<div class="orders-toggle-container"><span class="orders-toggle-label">Active Only</span><a href="/BRSS_OrdersDashboard${all ? '' : '?all=1'}" class="orders-toggle ${all ? 'off' : 'on'}" aria-label="${all ? 'Show active orders only' : 'Show all orders'}"></a></div>
</div>
<br />
<table class="data-table"><colgroup span="9">${WIDTHS.map((width) => html`<col width="${width}" />`)}<col /></colgroup>
<thead><tr>${COLUMNS.map((name) => html`<th scope="col">${name}</th>`)}</tr></thead>
<tbody>${rows.map(({ order, visits, items, scheduled }) => {
    const cell = (content: Html | string | number) => html`<td${attrs({ class: all && order.status === 'closed' ? 'faded' : null })}>${content}</td>`;
    return html`<tr><td class="title"><a href="/BRSS_OrderDetails?id=${order.id}">${order.orderNumber}</a></td>
${cell(ORDER_STATUS_LABELS[order.status])}${cell(html`${order.types.map((type, i) => html`${i > 0 ? html`,<br />` : null}${ORDER_TYPE_LABELS[type]}`)}`)}${cell(usd(order.totalCents))}${cell(items)}${cell(paddedDay(order.orderDate))}${cell(paddedDay(order.storageExpirationDate))}
${cell(html`<i class="${scheduled ? 'fa fa-check-square fa18' : 'fa fa-square-o fa18'}" role="img" aria-label="${scheduled ? 'Yes' : 'No'}"></i>`)}
${cell(html`${visits.map((v) => html`<div>${paddedDay(v.day)}&nbsp;@${v.timeWindow} - ${APPOINTMENT_TYPE_LABELS[v.type]}</div>`)}`)}</tr>`;
  })}</tbody></table>
</div></div>`;
}
