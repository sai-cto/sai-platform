/**
 * The Cornellian: dedications, Freshman Register ads and yearbook production. Everything is sold
 * in Shopify, which stays in charge of orders, products and money; this app reads it, and looks
 * after the work that starts once something is bought. See README.md in this folder.
 */
import { and, isNull, notInArray } from 'drizzle-orm';
import { defineModule } from '@/core/modules/contract';
import { formatMoney, formatNumber } from '@/ui/format';
import { ENTITIES, dedicationEntity } from './entities';
import { AdPage, AdsPage, NewAdPage } from './pages/ads';
import { CalendarPage } from './pages/calendar';
import { DedicationPage, DedicationsPage, UnmatchedPage } from './pages/dedications';
import { HowToTestPage } from './pages/how-to-test';
import { PagePage, ProductionPage } from './pages/production';
import { SalesPage } from './pages/sales';
import { SETTINGS_AREAS, SettingsPage } from './pages/settings-page';
import { TodayPage } from './pages/today-page';
import { UpdateDataPage } from './pages/update-data';
import { P, permissions } from './permissions';
import { cornOrders } from './schema';
import { seedDemoData } from './seed';
import { adCounts } from './services/ads';
import { dedicationCounts } from './services/dedications';
import { listPages } from './services/production';
import { salesLastDays } from './services/sales';
import { searchCorn } from './services/search';
import { syncShopifyInScope } from './services/shopify';
import { settingsDefaults, settingsFields, settingsSchema } from './settings';

export const cornModule = defineModule({
  key: 'corn',
  name: 'The Cornellian',
  version: '0.1.0',
  status: 'in_development',
  description: "Cornell University's official yearbook: dedications, Freshman Register ads and yearbook production.",
  plannedScope: [],
  permissions,
  entities: [...ENTITIES],

  portals: {
    staff: {
      nav: [
        { label: 'Today', path: '' },
        { label: 'Dedications', path: 'dedications' },
        { label: 'Ads', path: 'ads' },
        { label: 'Production', path: 'production' },
        { label: 'Calendar', path: 'calendar' },
        { label: 'Sales', path: 'sales' },
        { label: 'Settings', path: 'settings' },
        { label: 'How to test', path: 'how-to-test' },
      ],
      // prettier-ignore
      routes: [
        { path: '', title: 'Today', permission: P.deskRead, component: TodayPage },
        { path: 'dedications', title: 'Dedications', permission: P.dedicationsRead, component: DedicationsPage },
        { path: 'dedications/unmatched', title: 'Form answers without an order', permission: P.dedicationsRead, component: UnmatchedPage },
        { path: 'dedications/update-data', title: 'Update data', permission: P.importsWrite, component: UpdateDataPage },
        { path: 'dedications/:id', title: 'Dedication', permission: P.dedicationsRead, component: DedicationPage },
        { path: 'ads', title: 'Ads', permission: P.adsRead, component: AdsPage },
        { path: 'ads/new', title: 'Add an ad', permission: P.adsWrite, component: NewAdPage },
        { path: 'ads/:id', title: 'Ad', permission: P.adsRead, component: AdPage },
        { path: 'production', title: 'Production', permission: P.productionRead, component: ProductionPage },
        { path: 'production/pages/:id', title: 'Yearbook page', permission: P.productionRead, component: PagePage },
        { path: 'calendar', title: 'Calendar', permission: P.deskRead, component: CalendarPage },
        { path: 'sales', title: 'Sales', permission: P.salesRead, component: SalesPage },
        { path: 'settings', title: 'Settings', permission: 'business.settings.read', component: SettingsPage },
        { path: 'how-to-test', title: 'How to test', permission: P.deskRead, component: HowToTestPage },
      ],
    },
  },

  widgets: [
    {
      key: 'dedications-open',
      label: 'Dedications to finish',
      permission: P.dedicationsRead,
      load: async (s) => {
        const c = await dedicationCounts(s);
        return { value: formatNumber(c.open), hint: `${formatNumber(c.all)} sold, ${formatNumber(c.missing)} waiting for the buyer’s form` };
      },
    },
    {
      key: 'ads-open',
      label: 'Register ads to finish',
      permission: P.adsRead,
      load: async (s) => {
        const c = await adCounts(s);
        return { value: formatNumber(c.open), hint: `${formatNumber(c.byStage.paid ?? 0)} waiting for files` };
      },
    },
    {
      key: 'pages-done',
      label: 'Yearbook pages done',
      permission: P.productionRead,
      load: async (s) => {
        const pages = await listPages(s);
        return { value: `${formatNumber(pages.filter((p) => p.page.status === 'done').length)} of ${formatNumber(pages.length)}` };
      },
    },
    {
      // The Overview's own revenue card counts payments taken in the console; this business has none.
      key: 'shopify-sales',
      label: 'Shopify sales · last 30 days',
      permission: P.salesRead,
      load: async (s) => {
        const sold = await salesLastDays(s, 30);
        return { value: formatMoney(sold.total.cents), hint: `${formatNumber(sold.orders)} orders, before tax and shipping` };
      },
    },
  ],

  search: searchCorn,
  workItem: { label: 'Dedications', entityKey: dedicationEntity.key },
  // Money is taken by Shopify. These are its orders, as fresh as the last sync or import.
  revenue: [
    {
      table: cornOrders,
      amountCents: cornOrders.totalCents,
      refundedCents: cornOrders.refundedCents,
      paid: { at: cornOrders.placedAt },
      where: and(notInArray(cornOrders.financialStatus, ['pending', 'authorized', 'voided', 'expired']), isNull(cornOrders.canceledAt), isNull(cornOrders.archivedAt)),
      note: 'Shopify orders with tax and shipping, as of the last update',
    },
  ],
  // Reads new Shopify orders (live only, and only once its credentials are set). Never writes.
  scheduledTasks: [{ key: 'corn.shopify-orders', run: (s, now) => syncShopifyInScope(s, now) }],

  settings: { schema: settingsSchema, defaults: settingsDefaults, fields: settingsFields },
  settingsAreas: SETTINGS_AREAS,
  seedDemoData,
  // Run from inside the app, as HHMC, BRSS and Real Estate are: one row of sections for everyone,
  // with Data and Activity log, and Business settings and People and access under Settings.
  adminInApp: true,
});
