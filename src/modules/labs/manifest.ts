/**
 * SAI Labs: websites, tech consulting and subscription software for clients outside SAI. Mission
 * control for the CTO and the tech team: every client relationship, everything we built or manage
 * for them (with read-only monitors), where each login lives in Dashlane, and the money.
 * The one hard rule: no passwords, API keys or secrets are ever stored here. See README.md.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { defineModule } from '@/core/modules/contract';
import { formatMoney, formatNumber } from '@/ui/format';
import { ENTITIES, clientEntity } from './entities';
import { ClientPage, ClientsPage } from './pages/clients';
import { AssetPage, EstatePage } from './pages/estate';
import { InvoicePage, InvoicesPage, MoneyPage } from './pages/money';
import { MonitorPage, MonitorsPage } from './pages/monitors';
import { SETTINGS_AREAS, SettingsPage } from './pages/settings-page';
import { TodayPage } from './pages/today';
import { VaultPage, VaultRefPage } from './pages/vault';
import { P, permissions } from './permissions';
import { labsInvoices } from './schema';
import { seedDemoData } from './seed';
import { clientCounts } from './services/clients';
import { todayFor } from './services/common';
import { moneySummary, overdueInvoices } from './services/money';
import { monitorCounts, scheduledSweep } from './services/monitors';
import { searchLabs } from './services/search';
import { settingsDefaults, settingsFields, settingsSchema } from './settings';

export const labsModule = defineModule({
  key: 'labs',
  name: 'SAI Labs',
  version: '0.1.0',
  status: 'in_development',
  description: 'Websites, tech consulting and subscription software: clients, the estate we run for them, monitors, Dashlane references and money.',
  plannedScope: [],
  permissions,
  entities: [...ENTITIES],

  portals: {
    staff: {
      nav: [
        { label: 'Today', path: '' },
        { label: 'Clients', path: 'clients' },
        { label: 'Estate', path: 'estate' },
        { label: 'Monitors', path: 'monitors' },
        { label: 'Money', path: 'money' },
        { label: 'Vault', path: 'vault' },
        { label: 'Settings', path: 'settings' },
      ],
      // prettier-ignore
      routes: [
        { path: '', title: 'Today', permission: P.deskRead, component: TodayPage },
        { path: 'clients', title: 'Clients', permission: P.clientsRead, component: ClientsPage },
        { path: 'clients/:id', title: 'Client', permission: P.clientsRead, component: ClientPage },
        { path: 'estate', title: 'Estate', permission: P.estateRead, component: EstatePage },
        { path: 'estate/:id', title: 'Asset', permission: P.estateRead, component: AssetPage },
        { path: 'monitors', title: 'Monitors', permission: P.estateRead, component: MonitorsPage },
        { path: 'monitors/:id', title: 'Monitor', permission: P.estateRead, component: MonitorPage },
        { path: 'money', title: 'Money', permission: P.moneyRead, component: MoneyPage },
        { path: 'money/invoices', title: 'Invoices', permission: P.moneyRead, component: InvoicesPage },
        { path: 'money/invoices/:id', title: 'Invoice', permission: P.moneyRead, component: InvoicePage },
        { path: 'vault', title: 'Vault', permission: P.estateRead, component: VaultPage },
        { path: 'vault/:id', title: 'Dashlane reference', permission: P.estateRead, component: VaultRefPage },
        { path: 'settings', title: 'Settings', permission: 'business.settings.read', component: SettingsPage },
      ],
    },
  },

  widgets: [
    {
      key: 'mrr',
      label: 'Recurring revenue',
      permission: P.moneyRead,
      load: async (s) => {
        const m = await moneySummary(s, todayFor(s.ctx));
        return { value: `${formatMoney(m.mrrCents)}/mo`, hint: `${formatMoney(m.marginCents)}/mo after the accounts we pay for` };
      },
    },
    {
      key: 'clients',
      label: 'Active clients',
      permission: P.clientsRead,
      load: async (s) => {
        const c = await clientCounts(s);
        return { value: formatNumber(c.active ?? 0), hint: c.unowned ? `${formatNumber(c.unowned)} without an owner or backup` : `${formatNumber(c.prospect ?? 0)} prospects` };
      },
    },
    {
      key: 'monitors',
      label: 'Monitors down',
      permission: P.estateRead,
      load: async (s) => {
        const c = await monitorCounts(s);
        return { value: formatNumber(c.down), hint: `${formatNumber(c.warn)} warnings, ${formatNumber(c.up)} up` };
      },
    },
    {
      key: 'overdue',
      label: 'Overdue invoices',
      permission: P.moneyRead,
      load: async (s) => {
        const rows = await overdueInvoices(s, todayFor(s.ctx));
        return { value: formatNumber(rows.length), hint: formatMoney(rows.reduce((n, r) => n + r.invoice.amountCents - r.invoice.paidCents, 0)) };
      },
    },
  ],

  search: searchLabs,
  workItem: { label: 'Clients', entityKey: clientEntity.key },
  // Invoices are recorded in the console (nothing is charged here); counted when paid in full.
  revenue: [
    {
      table: labsInvoices,
      amountCents: labsInvoices.paidCents,
      paid: { day: labsInvoices.paidOn },
      where: and(eq(labsInvoices.status, 'paid'), isNull(labsInvoices.archivedAt)),
      note: 'Invoices recorded in the console, on the day they were paid in full',
    },
  ],
  // Read-only checks of sites, certificates, DNS and domains (live only). Never writes outside.
  scheduledTasks: [{ key: 'labs.monitors', settingKey: 'monitorsOn', run: scheduledSweep }],

  settings: { schema: settingsSchema, defaults: settingsDefaults, fields: settingsFields },
  settingsAreas: SETTINGS_AREAS,
  seedDemoData,
  // Run from inside the app, like the other businesses: one row of sections for everyone.
  adminInApp: true,
});
