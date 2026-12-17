/**
 * SA Real Estate permissions.
 *
 * Two kinds of people use the app:
 *  - Real Estate Admin (the console role "business admin"): the managers. They hold every
 *    permission here.
 *  - Real Estate Staff (the console role "business staff"): desk and maintenance staff. By default
 *    they see properties, units, residents and leases (no money) and work the maintenance queue.
 *    A manager can switch on more for a person.
 *
 * Every page route and every service checks these on the server.
 */
import type { PermissionDef } from '@/core/modules/contract';

export const P = {
  /** Properties, units, residents, leases (no money). */
  propertiesRead: 'sare.properties.read',
  /** Rent roll, ledgers, delinquency, deposits. */
  moneyRead: 'sare.money.read',
  maintenanceRead: 'sare.maintenance.read',
  maintenanceWrite: 'sare.maintenance.write',
  leasingRead: 'sare.leasing.read',
  leasingWrite: 'sare.leasing.write',
  /** Move-in / move-out and deposit deductions. */
  turnoverWrite: 'sare.turnover.write',
  /** Edit properties, units, residents and leases. */
  recordsWrite: 'sare.records.write',
  /** Post rent, late fees, utility bills, charges and credits; void a posted line; recurring charges. */
  billingWrite: 'sare.billing.write',
  /** Residents' messages, announcements, shared documents and portal accounts. */
  portalRead: 'sare.portal.read',
  portalWrite: 'sare.portal.write',
} as const;

export const permissions: PermissionDef[] = [
  { key: P.propertiesRead, label: 'See properties, units, residents and leases (no money)', kind: 'read', defaultForStaff: true },
  { key: P.moneyRead, label: 'See rent, the rent roll, ledgers, balances, delinquency and deposits', kind: 'read', defaultForStaff: false },
  { key: P.maintenanceRead, label: 'See work orders and vendors', kind: 'read', defaultForStaff: true },
  { key: P.maintenanceWrite, label: 'Create work orders, assign them and change their status', kind: 'write', defaultForStaff: true },
  { key: P.leasingRead, label: 'See vacancies, applications and showings', kind: 'read', defaultForStaff: false },
  { key: P.leasingWrite, label: 'Change an application’s status', kind: 'write', defaultForStaff: false },
  { key: P.turnoverWrite, label: 'Record move-out deposit deductions', kind: 'write', defaultForStaff: false },
  { key: P.recordsWrite, label: 'Edit properties, units, residents and leases', kind: 'write', defaultForStaff: false },
  { key: P.billingWrite, label: 'Post rent, late fees, utility bills, charges and credits; record and refund payments', kind: 'write', defaultForStaff: false },
  { key: P.portalRead, label: 'See residents’ messages, announcements, shared documents and portal accounts', kind: 'read', defaultForStaff: false },
  { key: P.portalWrite, label: 'Message residents, publish announcements and documents, and manage portal access', kind: 'write', defaultForStaff: false },
];

/**
 * What the resident portal's own service code may use (manifest accountPortal). A resident never
 * holds these as a person: every portal service takes a Resident (portal/access.ts) and narrows its
 * queries to that resident's leases.
 */
export const RESIDENT_PORTAL_PERMISSIONS: string[] = [
  P.propertiesRead, P.moneyRead, P.maintenanceRead, P.maintenanceWrite, P.recordsWrite, P.billingWrite, P.portalRead, P.portalWrite, P.leasingWrite,
  'files.read', 'files.write', 'notifications.write',
];
