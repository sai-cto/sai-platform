/**
 * Big Red Mailroom: receives students' packages at 409 College Ave and takes them to their dorm
 * rooms the same day. Orders are sold in Shopify, which stays in charge of orders and money; this
 * app reads it, and looks after what follows: match each box to its order, meet the cutoff, walk
 * the route and prove every delivery. See README.md in this folder.
 */
import { and, isNull, notInArray } from 'drizzle-orm';
import { withScope } from '@/core/db/scope';
import { defineModule } from '@/core/modules/contract';
import { formatMoney, formatNumber } from '@/ui/format';
import { openPhoto } from '../_shared/kit/photos';
import { addDays } from '../_shared/shop/days';
import { UNPAID_STATUSES, addUpMoney, inPeriod } from '../_shared/shop/money';
import { orderMoney } from '../_shared/shop/read';
import { syncInScope } from '../_shared/shop/sync';
import { ENTITIES, packageEntity } from './entities';
import { CustomerPage, CustomersPage } from './pages/customers';
import { PackagePage, PackagesPage } from './pages/packages';
import { ReceivePage } from './pages/receive';
import { DoorPage, RoutePage, RunPage } from './pages/route';
import { OrderPage, SalesPage } from './pages/sales';
import { SETTINGS_AREAS, SettingsPage } from './pages/settings-page';
import { TodayPage } from './pages/today';
import { MessagesPage } from './pages/messages';
import { P, permissions } from './permissions';
import { brmOrders } from './schema';
import { seedDemoData } from './seed';
import { staffExports } from './services/exports';
import { activePackages, todayIn } from './services/packages';
import { PACKAGE_PHOTO } from './services/route';
import { searchBrm } from './services/search';
import { shop } from './services/shopify';
import { settingsDefaults, settingsFields, settingsSchema } from './settings';

const PHOTO = 'package-photo/';

export const brmModule = defineModule({
  key: 'brm',
  name: 'Big Red Mailroom',
  version: '0.1.0',
  status: 'in_development',
  description: 'Same-day package delivery to Cornell dorms: receiving, the route and proof of delivery.',
  plannedScope: [],
  permissions,
  entities: [...ENTITIES],

  // The business's website (site/), at its own address. What a visitor does becomes orders and messages, in test mode.
  shopSite: { permissions: [P.importsWrite, ...shop.writes, P.moneyRead], load: async () => (await import('./site')).app },

  portals: {
    staff: {
      nav: [
        { label: 'Today', path: '' },
        { label: 'Receive', path: 'receive' },
        { label: 'Route', path: 'route' },
        { label: 'Packages', path: 'packages' },
        { label: 'Customers', path: 'customers' },
        { label: 'Sales', path: 'sales' },
        { label: 'Settings', path: 'settings' },
      ],
      // prettier-ignore
      routes: [
        { path: '', title: 'Today', permission: P.packagesRead, component: TodayPage },
        { path: 'receive', title: 'Receive', permission: P.packagesRead, component: ReceivePage },
        { path: 'route', title: 'Route', permission: P.packagesRead, component: RoutePage },
        { path: 'route/:id', title: 'Route', permission: P.packagesRead, component: RunPage },
        { path: 'route/:id/:packageId', title: 'Door', permission: P.packagesRead, component: DoorPage },
        { path: 'packages', title: 'Packages', permission: P.packagesRead, component: PackagesPage },
        { path: 'packages/:id', title: 'Package', permission: P.packagesRead, component: PackagePage },
        { path: 'customers', title: 'Customers', permission: 'customers.read', component: CustomersPage },
        { path: 'messages', title: 'Website messages', permission: 'customers.read', component: MessagesPage },
        { path: 'customers/:id', title: 'Customer', permission: 'customers.read', component: CustomerPage },
        { path: 'sales', title: 'Sales', permission: P.moneyRead, component: SalesPage },
        { path: 'sales/orders/:id', title: 'Order', permission: P.moneyRead, component: OrderPage },
        { path: 'settings', title: 'Settings', permission: 'business.settings.read', component: SettingsPage },
      ],
    },
  },

  widgets: [
    {
      key: 'packages-to-deliver',
      label: 'Packages to deliver today',
      permission: P.packagesRead,
      load: async (s) => {
        const active = await activePackages(s);
        const late = active.filter((p) => p.late).length;
        return { value: formatNumber(active.filter((p) => p.deliverNow).length), hint: late ? `${formatNumber(late)} late` : undefined };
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
        const sold = addUpMoney(inPeriod(await orderMoney(s, brmOrders), { from: addDays(today, -29), to: today }, zone), zone);
        return { value: formatMoney(sold.keptCents), hint: `${formatNumber(sold.orders)} orders, after refunds` };
      },
    },
  ],

  search: searchBrm,
  workItem: { label: 'Packages', entityKey: packageEntity.key },
  // Money is taken by Shopify. These are its orders, as fresh as the last sync or import.
  revenue: [
    {
      table: brmOrders,
      amountCents: brmOrders.totalCents,
      refundedCents: brmOrders.refundedCents,
      paid: { at: brmOrders.placedAt },
      where: and(notInArray(brmOrders.financialStatus, [...UNPAID_STATUSES]), isNull(brmOrders.archivedAt)),
      note: 'Shopify orders, as of the last update',
    },
  ],
  // Reads new Shopify orders (live only, and only once its credentials are set). Never writes.
  scheduledTasks: [{ key: 'brm.shopify-orders', run: (s) => syncInScope(s, shop) }],
  staffFiles: async (ctx, name) => (name.startsWith(PHOTO) ? withScope(ctx, P.packagesRead, (s) => openPhoto(s, name.slice(PHOTO.length), PACKAGE_PHOTO)) : null),
  staffExports,

  settings: { schema: settingsSchema, defaults: settingsDefaults, fields: settingsFields },
  settingsAreas: SETTINGS_AREAS,
  seedDemoData,
  // Run from inside the app, as the other live businesses are: one row of sections for everyone,
  // with Data and Activity log, and Business settings and People and access under Settings.
  adminInApp: true,
});
