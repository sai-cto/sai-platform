/**
 * Big Red Shipping & Storage: orders (storage, ship to home, ship to Cornell, supplies,
 * packing), appointments, items and their warehouse locations, the crew's visit flow, and the
 * managers' tools. README.md in this folder explains the module; docs/brss/ has the parity
 * table, the decision log and the migration report.
 */
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { defineModule } from '@/core/modules/contract';
import { formatMoney, formatNumber } from '@/ui/format';
import { ENTITIES, orderEntity } from './entities';
import { CardReturnPage } from './pages/card-return';
import { AppointmentPage, AppointmentsPage, CalendarPage } from './pages/appointments';
import { CustomerPage, CustomersPage } from './pages/customers';
import { HomePage, TodayVisits, CrewHome, CrewPreviewPage } from './pages/home';
import { PerformancePage } from './pages/performance';
import { FindItemPage, ItemPage, ItemsPage } from './pages/items';
import { OutboxComposePage, OutboxMessagePage, OutboxPage } from './pages/emails';
import { HousingPage, IssuesPage, MovePage, MovesPage, ReportsPage } from './pages/manager';
import { MessagePage, MessagesPage } from './pages/messages';
import { NewOrderPage, OrderPage, OrdersPage } from './pages/orders';
import { PricesPage, SETTINGS_AREAS, SettingsPage } from './pages/settings';
import { VisitPage } from './pages/visit';
import { WebsiteOrderPage, WebsiteOrdersPage } from './pages/website-orders';
import { P, permissions } from './permissions';
import { addDays } from './rules';
import { brssAppointments, brssOrders, brssPayments } from './schema';
import { seedDemoData } from './seed';
import { today } from './services/common';
import { staffExports } from './services/exports';
import { searchBrss } from './services/search';
import { sendDueEmails } from './services/outbox';
import { catchUpCardAttempts, chargeOverdueStorage, handleCardEvent } from './services/payments';
import { queueReminderEmails } from './services/reminders';
import { submitWebsiteOrder, websiteOrderOrigins, websiteOrdersEnvironment } from './services/website-orders';
import { readCardEvent } from './payments/stripe';
import type { CardEvent } from './payments/types';
import { settleOpenCheckouts } from './site/checkout';

export const brssModule = defineModule({
  key: 'brss',
  name: 'Big Red Shipping & Storage',
  version: '2.0.0',
  status: 'in_development',
  description: 'Storage and shipping for Cornell students: orders, appointments, items in the warehouse, and the crew app.',
  plannedScope: [
    'Card payments with live money: built, off until the CTO switches them on (docs/brss/payments.md)',
    'Customer emails to customers themselves (now: sent to the test inbox until the CTO switches customers on), and texts (saved, not sent)',
    'The customer website on its own domain (now: a test address, on test data: docs/brss/customer-site.md)',
    'The customer booking website sending orders here (built and switched off: Website orders, until managers approve it)',
    'Google Maps and route planning',
  ],
  permissions,
  entities: ENTITIES,

  portals: {
    staff: {
      // The managers' app: every page needs a manager permission. Crew have their own app, the
      // field portal below (docs/brss/field-crew.md). Ordered by how often a manager opens them:
      // the day's work first, then lists, then the office pages.
      nav: [
        { label: 'Home', path: '' },
        { label: 'Calendar', path: 'calendar' },
        { label: 'Orders', path: 'orders' },
        { label: 'Website orders', path: 'website-orders' },
        { label: 'Appointments', path: 'appointments' },
        { label: 'Customers', path: 'customers' },
        { label: 'Items', path: 'items' },
        { label: 'Find item', path: 'find-item' },
        { label: 'Campus moves', path: 'moves' },
        { label: 'Messages', path: 'messages' },
        { label: 'Emails', path: 'outbox' },
        { label: 'Issues', path: 'issues' },
        { label: 'Reports', path: 'reports' },
        { label: 'Performance', path: 'performance' },
        { label: 'Price list', path: 'prices' },
        { label: 'Housing import', path: 'housing' },
        { label: 'Settings', path: 'settings' },
      ],
      // prettier-ignore
      routes: [
        { path: '', title: 'Home', permission: P.ordersRead, component: HomePage },
        { path: 'performance', title: 'Performance', permission: P.reportsRead, component: PerformancePage },
        { path: 'today', title: 'Today', permission: P.ordersRead, component: TodayVisits },
        { path: 'visits/:id', title: 'Visit', permission: P.ordersRead, component: VisitPage },
        // Back from Stripe's card page (managers; crew come back to their own app).
        { path: 'card-return/:id', title: 'Card payment', permission: P.ordersRead, component: CardReturnPage },
        { path: 'find-item', title: 'Find item', permission: P.ordersRead, component: FindItemPage },
        { path: 'calendar', title: 'Calendar', permission: P.ordersRead, component: CalendarPage },
        { path: 'orders', title: 'Orders', permission: P.ordersRead, component: OrdersPage },
        { path: 'orders/new', title: 'New order', permission: P.ordersWrite, component: NewOrderPage },
        { path: 'orders/:id', title: 'Order', permission: P.ordersRead, component: OrderPage },
        { path: 'appointments', title: 'Appointments', permission: P.ordersRead, component: AppointmentsPage },
        { path: 'appointments/:id', title: 'Appointment', permission: P.ordersRead, component: AppointmentPage },
        { path: 'customers', title: 'Customers', permission: P.ordersRead, component: CustomersPage },
        { path: 'customers/:id', title: 'Customer', permission: P.ordersRead, component: CustomerPage },
        { path: 'items', title: 'Items', permission: P.ordersRead, component: ItemsPage },
        { path: 'items/:id', title: 'Item', permission: P.ordersRead, component: ItemPage },
        { path: 'moves', title: 'Campus moves', permission: P.ordersRead, component: MovesPage },
        { path: 'moves/:id', title: 'Move request', permission: P.ordersRead, component: MovePage },
        { path: 'messages', title: 'Messages', permission: P.ordersRead, component: MessagesPage },
        { path: 'messages/:id', title: 'Message', permission: P.ordersRead, component: MessagePage },
        { path: 'reports', title: 'Reports', permission: P.reportsRead, component: ReportsPage },
        { path: 'website-orders', title: 'Website orders', permission: P.ordersRead, component: WebsiteOrdersPage },
        { path: 'website-orders/:id', title: 'Website order', permission: P.ordersRead, component: WebsiteOrderPage },
        { path: 'outbox', title: 'Emails', permission: P.ordersRead, component: OutboxPage },
        { path: 'outbox/new', title: 'Write an email', permission: P.ordersWrite, component: OutboxComposePage },
        { path: 'outbox/:id', title: 'Email', permission: P.ordersRead, component: OutboxMessagePage },
        { path: 'issues', title: 'Issues', permission: P.ordersRead, component: IssuesPage },
        { path: 'housing', title: 'Housing import', permission: P.ordersWrite, component: HousingPage },
        { path: 'prices', title: 'Price list', permission: P.catalogManage, component: PricesPage },
        { path: 'settings', title: 'Settings', permission: P.settingsManage, component: SettingsPage },
      ],
    },
    // The crew app: /field/brss (test mode: /field/brss/test), its own sign-in, phone first.
    // Crew see only the visits a manager put them on, on the day (services/crew.ts).
    field: {
      nav: [
        { label: 'My visits', path: '' },
        { label: 'Find item', path: 'find-item' },
      ],
      // prettier-ignore
      routes: [
        { path: '', title: 'My visits', permission: P.crewUse, component: CrewHome },
        // Managers: the app as one crew member sees it (read-only; services/crew.ts › crewPreview).
        { path: 'as/:userId', title: 'Crew member’s view', permission: P.appointmentsManage, component: CrewPreviewPage },
        { path: 'visits/:id', title: 'Visit', permission: P.crewUse, component: VisitPage },
        { path: 'card-return/:id', title: 'Card payment', permission: P.crewUse, component: CardReturnPage },
        { path: 'find-item', title: 'Find item', permission: P.itemsWrite, component: FindItemPage },
      ],
    },
  },

  widgets: [
    {
      key: 'visits-today',
      label: 'Visits today',
      permission: P.ordersRead,
      load: async (s) => {
        const day = today();
        const [row] = await s.db
          .select({ n: sql<number>`count(*)::int` })
          .from(brssAppointments)
          .where(and(s.where(brssAppointments), gte(brssAppointments.day, day), lte(brssAppointments.day, day), inArray(brssAppointments.status, ['unconfirmed', 'confirmed', 'truck_en_route', 'completed'])));
        return { value: formatNumber(row?.n ?? 0), hint: 'pickups, deliveries, supplies and packing' };
      },
    },
    {
      key: 'unpaid',
      label: 'Unpaid balances',
      permission: P.ordersRead,
      load: async (s) => {
        const [row] = await s.db
          .select({ n: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(greatest(${brssOrders.totalCents} - ${brssOrders.paidCents}, 0)), 0)::bigint` })
          .from(brssOrders)
          .where(and(s.where(brssOrders), sql`${brssOrders.unpaidItems} > 0`, sql`${brssOrders.status} <> 'cancelled'`, sql`${brssOrders.isTest} = false`));
        return { value: formatMoney(Number(row?.cents ?? 0)), hint: `${formatNumber(row?.n ?? 0)} orders` };
      },
    },
  ],

  upcoming: {
    label: 'Visits in the next 7 days',
    permission: P.ordersRead,
    load: async (s) => {
      const day = today();
      const [row] = await s.db
        .select({ n: sql<number>`count(*)::int` })
        .from(brssAppointments)
        .where(and(s.where(brssAppointments), gte(brssAppointments.day, day), lte(brssAppointments.day, addDays(day, 6)), inArray(brssAppointments.status, ['unconfirmed', 'confirmed', 'truck_en_route'])));
      return row?.n ?? 0;
    },
  },

  search: searchBrss,
  staffExports,
  workItem: { label: 'Orders', entityKey: orderEntity.key },
  // Payments are records in BRSS's own table (Salesforce's history, and what the office and crews
  // record): charges only, as on the Performance page. $1 card checks and $0 records are not money.
  revenue: [
    {
      table: brssPayments,
      amountCents: brssPayments.amountCents,
      refundedCents: brssPayments.refundedCents,
      paid: { at: brssPayments.paidAt },
      where: eq(brssPayments.kind, 'charge'),
      note: 'Payment records, Salesforce history included',
    },
  ],
  // Card payments (Stripe test mode): open attempts nobody heard back about are looked up at
  // Stripe; the monthly overdue storage charge runs only where its switch is on.
  scheduledTasks: [
    { key: 'brss.card-catch-up', run: (s, now) => catchUpCardAttempts(s.ctx, now) },
    // Website checkouts whose customer left before the card answered: finished or undone.
    { key: 'brss.site-checkouts', run: (s, now) => settleOpenCheckouts(s.ctx, now) },
    // Runs only where Settings → "Charge for overdue storage" is on (checked by the service).
    { key: 'brss.overdue-storage', run: (s, now) => chargeOverdueStorage(s.ctx, now) },
    // Emails (docs/brss/emails.md): reminders are queued, then what is due is sent. Where each
    // goes (the test inbox unless customers are switched on) is decided when it is sent.
    { key: 'brss.email-reminders', run: (s, now) => queueReminderEmails(s.ctx, now) },
    { key: 'brss.send-emails', run: (s, now) => sendDueEmails(s.ctx, now) },
  ],
  // Stripe's test-mode webhook, at /api/public/hooks/brss/card-events (docs/brss/payments.md).
  // Nothing runs until Stripe's signature is checked and the event is from test mode; test-mode
  // payments belong to the console's Test mode, so that is where they are recorded.
  publicIntakes: [
    // The website's order form, at /api/public/forms/brss/website-order (docs/brss/website-orders.md).
    // OFF until the managers approve it: BRSS_WEBSITE_ORDERS on the server and Settings › "Take
    // orders from the website". It only saves the order for a manager; nothing is booked or charged.
    {
      key: 'brss.website-order',
      permissions: [P.websiteOrdersSubmit],
      form: { environment: () => websiteOrdersEnvironment(), origins: () => websiteOrderOrigins() },
      run: (ctx, body) => submitWebsiteOrder(ctx, body),
    },
    {
      key: 'brss.card-events',
      permissions: [P.paymentsRead, P.paymentsWrite, P.crewUse, P.ordersRead, P.ordersWrite, P.appointmentsManage],
      webhook: { environment: 'sandbox', read: (payload, headers) => readCardEvent(payload, headers.get('stripe-signature')) },
      run: (ctx, body) => handleCardEvent(ctx, body as CardEvent).then(() => undefined),
    },
    {
      // The live Stripe account's webhook: refused until its own secret is set on the server.
      key: 'brss.card-events-live',
      permissions: [P.paymentsRead, P.paymentsWrite, P.crewUse, P.ordersRead, P.ordersWrite, P.appointmentsManage],
      webhook: { environment: 'live', read: (payload, headers) => readCardEvent(payload, headers.get('stripe-signature'), 'live') },
      run: (ctx, body) => handleCardEvent(ctx, body as CardEvent).then(() => undefined),
    },
  ],
  // bigredboxes.com, for customers (docs/brss/customer-site.md). At CUSTOMER_SITE_URL only.
  customerSite: {
    permissions: [P.ordersRead, P.ordersWrite, P.appointmentsManage, P.customersManage, P.paymentsRead, P.paymentsWrite, P.movesManage, P.crewUse, 'customers.read', 'customers.write'],
    load: async () => (await import('./site/handle')).brssSite,
  },
  seedDemoData,
  // Run from inside the app, as HHMC is: one row of sections for everyone (the CTO included),
  // with Data and Activity log next to Settings, and Business settings and People and access
  // as areas of Settings. Business admins may change the module settings (not the portals).
  adminInApp: true,
  settingsAreas: SETTINGS_AREAS.map((a) => ({ key: a.key, label: a.label })),
});
