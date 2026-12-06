/**
 * Student Agencies Real Estate: properties and units, residents and leases, the rent roll and
 * ledgers, maintenance, next year's leasing, and summer turnover. Replaces AppFolio.
 * docs/real-estate/ has the spec, the parity table and the decision log.
 */
import { defineModule } from '@/core/modules/contract';
import { formatMoney, formatNumber } from '@/ui/format';
import { ENTITIES, leaseEntity } from './entities';
import { DashboardPage } from './pages/dashboard';
import { P, permissions } from './permissions';
import { seedDemoData } from './seed';
import { dashboardSummary } from './services/dashboard';

export const sareModule = defineModule({
  key: 'sare',
  name: 'Student Agencies Real Estate',
  version: '0.1.0',
  status: 'in_development',
  description: "Leasing and management of SAI's owned and affiliated properties: apartments, commercial spaces, eHub. Replaces AppFolio.",
  plannedScope: [
    'Requirements to confirm with the Real Estate managers (docs/real-estate/QUESTIONS_FOR_MANAGERS.md)',
    'Rent payments through Authorize.net (now: ledgers are view-only, imported from AppFolio)',
    'Monthly billing: recurring charges, utilities, late fees',
    'Emails and texts to residents; a resident portal for maintenance requests',
    'Lease documents and e-signing',
  ],
  permissions,
  entities: [...ENTITIES],

  portals: {
    staff: {
      nav: [{ label: 'Dashboard', path: '' }],
      routes: [{ path: '', title: 'Dashboard', permission: P.propertiesRead, component: DashboardPage }],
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
  seedDemoData,
});
