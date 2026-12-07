/**
 * Student Agencies Real Estate: properties and units, residents and leases, the rent roll and
 * ledgers, maintenance, next year's leasing, and summer turnover. Replaces AppFolio.
 * docs/real-estate/ has the spec, the parity table and the decision log.
 */
import { eq } from 'drizzle-orm';
import { defineModule } from '@/core/modules/contract';
import { formatMoney, formatNumber } from '@/ui/format';
import { ENTITIES, leaseEntity } from './entities';
import { DashboardPage } from './pages/dashboard';
import { LeasePage, LeasesPage, PeoplePage, PersonPage } from './pages/leases';
import { ApplicationsPage, LeasingPage, ShowingsPage } from './pages/leasing';
import { NewWorkOrderPage, VendorsPage, WorkOrderPage, WorkOrdersPage } from './pages/maintenance';
import { BillingPage } from './pages/billing';
import { DelinquencyPage, RentRollPage } from './pages/money';
import { PropertiesPage, UnitPage } from './pages/properties';
import { SettingsPage } from './pages/settings';
import { TurnoverPage } from './pages/turnover';
import { P, permissions } from './permissions';
import { sareLedgerEntries } from './schema';
import { seedDemoData } from './seed';
import { runMonthlyBillingInScope } from './services/billing';
import { dashboardSummary } from './services/dashboard';
import { settingsDefaults, settingsFields, settingsSchema } from './settings';

export const sareModule = defineModule({
  key: 'sare',
  name: 'Student Agencies Real Estate',
  version: '0.1.0',
  status: 'in_development',
  description: "Leasing and management of SAI's owned and affiliated properties: apartments, commercial spaces, eHub. Replaces AppFolio.",
  plannedScope: [
    'Requirements to confirm with the Real Estate managers (docs/real-estate/QUESTIONS_FOR_MANAGERS.md)',
    'Rent payments through Authorize.net (now: ledgers are view-only, imported from AppFolio)',
    'Emails and texts to residents; a resident portal for maintenance requests',
    'Lease documents and e-signing',
  ],
  permissions,
  entities: [...ENTITIES],

  portals: {
    staff: {
      nav: [
        { label: 'Dashboard', path: '' },
        { label: 'Properties', path: 'properties' },
        { label: 'Residents', path: 'people' },
        { label: 'Leases', path: 'leases' },
        { label: 'Rent roll', path: 'rent-roll' },
        { label: 'Delinquency', path: 'delinquency' },
        { label: 'Billing', path: 'billing' },
        { label: 'Maintenance', path: 'maintenance' },
        { label: 'Leasing', path: 'leasing' },
        { label: 'Turnover', path: 'turnover' },
        { label: 'Settings', path: 'settings' },
      ],
      // prettier-ignore
      routes: [
        { path: '', title: 'Dashboard', permission: P.propertiesRead, component: DashboardPage },
        { path: 'properties', title: 'Properties', permission: P.propertiesRead, component: PropertiesPage },
        { path: 'units/:id', title: 'Unit', permission: P.propertiesRead, component: UnitPage },
        { path: 'people', title: 'Residents', permission: P.propertiesRead, component: PeoplePage },
        { path: 'people/:id', title: 'Resident', permission: P.propertiesRead, component: PersonPage },
        { path: 'leases', title: 'Leases', permission: P.propertiesRead, component: LeasesPage },
        { path: 'leases/:id', title: 'Lease', permission: P.propertiesRead, component: LeasePage },
        { path: 'rent-roll', title: 'Rent roll', permission: P.moneyRead, component: RentRollPage },
        { path: 'delinquency', title: 'Delinquency', permission: P.moneyRead, component: DelinquencyPage },
        { path: 'billing', title: 'Billing', permission: P.moneyRead, component: BillingPage },
        { path: 'maintenance', title: 'Maintenance', permission: P.maintenanceRead, component: WorkOrdersPage },
        { path: 'maintenance/new', title: 'New work order', permission: P.maintenanceWrite, component: NewWorkOrderPage },
        { path: 'maintenance/vendors', title: 'Vendors', permission: P.maintenanceRead, component: VendorsPage },
        { path: 'maintenance/:id', title: 'Work order', permission: P.maintenanceRead, component: WorkOrderPage },
        { path: 'leasing', title: 'Leasing', permission: P.leasingRead, component: LeasingPage },
        { path: 'leasing/applications', title: 'Applications', permission: P.leasingRead, component: ApplicationsPage },
        { path: 'leasing/showings', title: 'Showings', permission: P.leasingRead, component: ShowingsPage },
        { path: 'turnover', title: 'Turnover', permission: P.propertiesRead, component: TurnoverPage },
        { path: 'settings', title: 'Settings', permission: 'business.settings.read', component: SettingsPage },
      ],
    },
  },

  widgets: [
    {
      key: 'occupancy',
      label: 'Units occupied',
      permission: P.propertiesRead,
      load: async (s) => {
        const { all } = await dashboardSummary(s, { withMoney: false, withLeasing: false });
        return { value: `${formatNumber(all.occupied)} of ${formatNumber(all.units)}` };
      },
    },
    {
      key: 'rent-roll',
      label: 'Monthly rent roll',
      permission: P.moneyRead,
      load: async (s) => {
        const { all } = await dashboardSummary(s, { withMoney: false, withLeasing: false });
        return { value: formatMoney(all.rentCents) };
      },
    },
  ],

  workItem: { label: 'Leases', entityKey: leaseEntity.key },
  // Rent is still collected in AppFolio: the ledger's payment lines are AppFolio's receipts, so
  // these numbers are as fresh as the last import. A payment's amount is negative when reversed.
  revenue: [
    {
      table: sareLedgerEntries,
      amountCents: sareLedgerEntries.amountCents,
      paid: { day: sareLedgerEntries.day },
      where: eq(sareLedgerEntries.kind, 'payment'),
      note: 'Receipts from AppFolio, as of the last import',
    },
  ],
  settings: { schema: settingsSchema, defaults: settingsDefaults, fields: settingsFields },
  // Daily: this month's rent and recurring charges, and late fees, each only where a manager
  // switched it on in Business settings (both off by default: AppFolio still bills).
  scheduledTasks: [{ key: 'sare.monthly-billing', run: (s, now) => runMonthlyBillingInScope(s, now) }],
  seedDemoData,
  // Run from inside the app, as HHMC and BRSS are: one row of sections for everyone (the CTO
  // included), with Data and Activity log next to Settings, and Business settings and People and
  // access as areas of Settings.
  adminInApp: true,
});
