/**
 * Student Agencies Real Estate: properties and units, residents and leases, the rent roll and
 * ledgers, maintenance, next year's leasing, and summer turnover. Replaces AppFolio.
 * docs/real-estate/ has the spec, the parity table and the decision log.
 */
import { eq } from 'drizzle-orm';
import { afterCommit } from '@/core/db/scope';
import { defineModule } from '@/core/modules/contract';
import { formatMoney, formatNumber } from '@/ui/format';
import { ENTITIES, leaseEntity } from './entities';
import { DashboardPage } from './pages/dashboard';
import { LeasePage, LeasesPage, PeoplePage, PersonPage } from './pages/leases';
import { NewLeasePage, RenewLeasePage } from './pages/lease-tools';
import { ApplicationsPage, LeasingPage, ShowingsPage } from './pages/leasing';
import { NewWorkOrderPage, VendorsPage, WorkOrderPage, WorkOrdersPage } from './pages/maintenance';
import { BillingPage } from './pages/billing';
import { DelinquencyPage, RentRollPage } from './pages/money';
import { PortalConversationPage, PortalMessagesPage } from './pages/portal-messages';
import { PortalPaymentPage, PortalPaymentsPage } from './pages/portal-payments';
import { PayoutPage, PayoutsPage } from './pages/portal-payouts';
import { PortalAccessPage, PortalAnnouncementsPage, PortalDocumentsPage } from './pages/portal-publishing';
import { PropertiesPage, UnitPage } from './pages/properties';
import { SettingsPage } from './pages/settings';
import { TurnoverPage } from './pages/turnover';
import { P, permissions, RESIDENT_PORTAL_PERMISSIONS } from './permissions';
import { runAutopays } from './portal/autopay';
import { orderPhoto, REPAIR_PHOTO } from './portal/maintenance';
import { sendRentRemindersInScope } from './portal/reminders';
import { catchUpPayments } from './portal/payments';
import { payoutsConnected, syncPayouts } from './portal/payouts';
import { sareLedgerEntries } from './schema';
import { seedDemoData } from './seed';
import { runMonthlyBillingInScope } from './services/billing';
import { rollLeasesInScope } from './services/lease-rollover';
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
    'Switching on live rent payments and email to residents (built, waiting for the accounts and approval)',
    'Texts to residents; e-signing leases',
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
        { label: 'Resident portal', path: 'portal' },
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
        { path: 'leases/new', title: 'New lease', permission: P.recordsWrite, component: NewLeasePage },
        { path: 'leases/:id/renew', title: 'Renew a lease', permission: P.recordsWrite, component: RenewLeasePage },
        { path: 'leases/:id', title: 'Lease', permission: P.propertiesRead, component: LeasePage },
        { path: 'rent-roll', title: 'Rent roll', permission: P.moneyRead, component: RentRollPage },
        { path: 'delinquency', title: 'Delinquency', permission: P.moneyRead, component: DelinquencyPage },
        { path: 'billing', title: 'Billing', permission: P.moneyRead, component: BillingPage },
        { path: 'maintenance', title: 'Maintenance', permission: P.maintenanceRead, component: WorkOrdersPage },
        { path: 'maintenance/new', title: 'New work order', permission: P.maintenanceWrite, component: NewWorkOrderPage },
        { path: 'maintenance/vendors', title: 'Vendors', permission: P.maintenanceRead, component: VendorsPage },
        { path: 'maintenance/:id', title: 'Work order', permission: P.maintenanceRead, component: WorkOrderPage },
        { path: 'portal', title: 'Resident portal', permission: P.portalRead, component: PortalMessagesPage },
        { path: 'portal/messages/:id', title: 'Conversation', permission: P.portalRead, component: PortalConversationPage },
        { path: 'portal/payments', title: 'Online payments', permission: P.moneyRead, component: PortalPaymentsPage },
        { path: 'portal/payments/:id', title: 'Online payment', permission: P.moneyRead, component: PortalPaymentPage },
        { path: 'portal/payouts', title: 'Payouts', permission: P.moneyRead, component: PayoutsPage },
        { path: 'portal/payouts/:id', title: 'Payout', permission: P.moneyRead, component: PayoutPage },
        { path: 'portal/announcements', title: 'Announcements', permission: P.portalRead, component: PortalAnnouncementsPage },
        { path: 'portal/documents', title: 'Shared documents', permission: P.portalRead, component: PortalDocumentsPage },
        { path: 'portal/access', title: 'Who can sign in', permission: P.portalRead, component: PortalAccessPage },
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
  // The ledger's payment lines: AppFolio's receipts (as fresh as the last import), and payments made
  // in the resident portal or recorded by the office. A refund or a reversal is a negative line.
  // They are never also written to the platform's payments table, which would count them twice.
  revenue: [
    {
      table: sareLedgerEntries,
      amountCents: sareLedgerEntries.amountCents,
      paid: { day: sareLedgerEntries.day },
      where: eq(sareLedgerEntries.kind, 'payment'),
      note: 'Payments on the resident ledgers; AppFolio receipts as of the last import',
    },
  ],
  settings: { schema: settingsSchema, defaults: settingsDefaults, fields: settingsFields },
  // Daily: this month's rent and recurring charges, and late fees, each only where a manager
  // switched it on in Business settings (both off by default: AppFolio still bills).
  // After it: autopay (which pays what was just billed), payments that lost their answer, and rent
  // reminders. All three do nothing while the resident portal is switched off.
  // First of all, leases that start or end today, so the billing sees them as they are.
  scheduledTasks: [
    { key: 'sare.leases', run: (s, now) => rollLeasesInScope(s, now) },
    { key: 'sare.monthly-billing', run: (s, now) => runMonthlyBillingInScope(s, now) },
    { key: 'sare.autopay', run: async (s, now) => { afterCommit(s, async () => void (await runAutopays(s.ctx, now))); return 'starting autopay'; } },
    { key: 'sare.payments-catch-up', run: async (s, now) => { afterCommit(s, async () => void (await catchUpPayments(s.ctx, now))); return 'checking open payments'; } },
    {
      key: 'sare.payouts',
      run: async (s, now) => {
        if (!payoutsConnected(s.ctx.environment)) return 'Stripe is not connected';
        afterCommit(s, async () => void (await syncPayouts(s.ctx, now)));
        return 'reading payouts';
      },
    },
    { key: 'sare.rent-reminders', run: (s, now) => sendRentRemindersInScope(s, now) },
  ],
  accountPortal: { permissions: RESIDENT_PORTAL_PERMISSIONS, load: async () => (await import('./portal/app')).residentPortal },
  staffFiles: async (ctx, name) => (name.startsWith(REPAIR_PHOTO) ? orderPhoto(ctx, name.slice(REPAIR_PHOTO.length)) : null),
  seedDemoData,
  // Run from inside the app, as HHMC and BRSS are: one row of sections for everyone (the CTO
  // included), with Data and Activity log next to Settings, and Business settings and People and
  // access as areas of Settings.
  adminInApp: true,
});
