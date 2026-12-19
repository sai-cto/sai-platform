/**
 * Cornell Bigger Beds: renting bed extensions to Cornell students by the term. Beds are sold in
 * Shopify, which stays in charge of orders and money; this app reads it, and looks after the work
 * that follows: find the dorm room, deliver and set up, pick up at the end of the term, and know
 * how many beds are left. See README.md in this folder.
 */
import { and, isNull, notInArray } from 'drizzle-orm';
import { defineModule } from '@/core/modules/contract';
import { formatMoney, formatNumber } from '@/ui/format';
import { openPhoto } from '../_shared/kit/photos';
import { withScope } from '@/core/db/scope';
import { addDays } from '../_shared/shop/days';
import { UNPAID_STATUSES, addUpMoney, inPeriod } from '../_shared/shop/money';
import { orderMoney } from '../_shared/shop/read';
import { syncInScope } from '../_shared/shop/sync';
import { countBeds } from './board';
import { ENTITIES, rentalEntity } from './entities';
import { CustomerPage, CustomersPage } from './pages/customers';
import { InventoryPage } from './pages/inventory';
import { MoneyPage, OrderPage } from './pages/money';
import { RentalPage } from './pages/rental';
import { RentalsPage } from './pages/rentals';
import { SchedulePage, StopPage } from './pages/schedule';
import { SETTINGS_AREAS, SettingsPage } from './pages/settings-page';
import { TodayPage } from './pages/today';
import { MessagesPage } from './pages/messages';
import { P, permissions } from './permissions';
import { cbbOrders } from './schema';
import { seedDemoData } from './seed';
import { loadBeds, todayIn } from './services/beds';
import { staffExports } from './services/exports';
import { searchCbb } from './services/search';
import { shop } from './services/shopify';
import { VISIT_PHOTO } from './services/visits';
import { settingsDefaults, settingsFields, settingsSchema } from './settings';

const PHOTO = 'visit-photo/';

export const cbbModule = defineModule({
  key: 'cbb',
  name: 'Cornell Bigger Beds',
  version: '0.1.0',
  status: 'in_development',
  description: 'Bed extensions rented to Cornell students by the term: deliveries, pickups and inventory.',
  plannedScope: [],
  permissions,
  entities: [...ENTITIES],

  // The business's website (site/), at its own address. What a visitor does becomes orders and messages, in test mode.
  shopSite: { permissions: [P.importsWrite, ...shop.writes, P.moneyRead], load: async () => (await import('./site')).app },

  portals: {
    staff: {
      nav: [
        { label: 'Today', path: '' },
        { label: 'Rentals', path: 'rentals' },
        { label: 'Schedule', path: 'schedule' },
        { label: 'Inventory', path: 'inventory' },
        { label: 'Customers', path: 'customers' },
        { label: 'Money', path: 'money' },
        { label: 'Settings', path: 'settings' },
      ],
      // prettier-ignore
      routes: [
        { path: '', title: 'Today', permission: P.rentalsRead, component: TodayPage },
        { path: 'rentals', title: 'Rentals', permission: P.rentalsRead, component: RentalsPage },
        { path: 'rentals/:id', title: 'Rental', permission: P.rentalsRead, component: RentalPage },
        { path: 'schedule', title: 'Schedule', permission: P.rentalsRead, component: SchedulePage },
        { path: 'schedule/:id', title: 'Stop', permission: P.rentalsRead, component: StopPage },
        { path: 'inventory', title: 'Inventory', permission: P.stockRead, component: InventoryPage },
        { path: 'customers', title: 'Customers', permission: 'customers.read', component: CustomersPage },
        { path: 'messages', title: 'Website messages', permission: 'customers.read', component: MessagesPage },
        { path: 'customers/:id', title: 'Customer', permission: 'customers.read', component: CustomerPage },
        { path: 'money', title: 'Money', permission: P.moneyRead, component: MoneyPage },
        { path: 'money/orders/:id', title: 'Order', permission: P.moneyRead, component: OrderPage },
        { path: 'settings', title: 'Settings', permission: 'business.settings.read', component: SettingsPage },
      ],
    },
  },

  widgets: [
    {
      key: 'beds-to-deliver',
      label: 'Beds to deliver',
      permission: P.rentalsRead,
      load: async (s) => {
        const c = countBeds(await loadBeds(s));
        return { value: formatNumber(c['to-deliver']), hint: `${formatNumber(c['to-schedule'])} without a day yet` };
      },
    },
    {
      key: 'beds-out',
      label: 'Beds with students',
      permission: P.rentalsRead,
      load: async (s) => {
        const c = countBeds(await loadBeds(s));
        return { value: formatNumber(c['with-student'] + c['no-record']), hint: c.overdue ? `${formatNumber(c.overdue)} overdue` : undefined };
      },
    },
    {
      // The Overview's own revenue card counts payments taken in the console; this business has none.
      key: 'shopify-sales',
      label: 'Shopify sales · last 30 days',
      permission: P.moneyRead,
      load: async (s) => {
        const today = todayIn(s);
        const zone = s.ctx.business.timeZone;
        const sold = addUpMoney(inPeriod(await orderMoney(s, cbbOrders), { from: addDays(today, -29), to: today }, zone), zone);
        return { value: formatMoney(sold.keptCents), hint: `${formatNumber(sold.orders)} orders, after refunds` };
      },
    },
  ],

  search: searchCbb,
  upcoming: { label: 'Deliveries and pickups', permission: P.rentalsRead, load: async (s) => (await loadBeds(s)).filter((b) => b.visit && b.visit.day >= todayIn(s)).length },
  workItem: { label: 'Rentals', entityKey: rentalEntity.key },
  // Money is taken by Shopify. These are its orders, as fresh as the last sync or import.
  revenue: [
    {
      table: cbbOrders,
      amountCents: cbbOrders.totalCents,
      refundedCents: cbbOrders.refundedCents,
      paid: { at: cbbOrders.placedAt },
      where: and(notInArray(cbbOrders.financialStatus, [...UNPAID_STATUSES]), isNull(cbbOrders.archivedAt)),
      note: 'Shopify orders, as of the last update',
    },
  ],
  // Reads new Shopify orders (live only, and only once its credentials are set). Never writes.
  scheduledTasks: [{ key: 'cbb.shopify-orders', run: (s) => syncInScope(s, shop) }],
  staffFiles: async (ctx, name) => (name.startsWith(PHOTO) ? withScope(ctx, P.rentalsRead, (s) => openPhoto(s, name.slice(PHOTO.length), VISIT_PHOTO)) : null),
  staffExports,

  settings: { schema: settingsSchema, defaults: settingsDefaults, fields: settingsFields },
  settingsAreas: SETTINGS_AREAS,
  seedDemoData,
  // Run from inside the app, as the other live businesses are: one row of sections for everyone,
  // with Data and Activity log, and Business settings and People and access under Settings.
  adminInApp: true,
});
