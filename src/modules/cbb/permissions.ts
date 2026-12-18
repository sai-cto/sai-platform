/**
 * Who may do what in Cornell Bigger Beds.
 *  - The manager (console role "business admin"): everything here.
 *  - Crew (console role "business staff"): by default they see rentals and the schedule and record
 *    deliveries and pickups. Money, stock counts and data updates are switched on per person under
 *    Settings › People and access.
 * Every page route and every service checks these on the server.
 */
import type { PermissionDef } from '@/core/modules/contract';

export const P = {
  rentalsRead: 'cbb.rentals.read',
  /** Plan visits, fix addresses, correct a rental. */
  rentalsWrite: 'cbb.rentals.write',
  /** Record a delivery or a pickup at the door, with its photo. */
  visitsWrite: 'cbb.visits.write',
  stockRead: 'cbb.stock.read',
  stockWrite: 'cbb.stock.write',
  moneyRead: 'cbb.money.read',
  moneyWrite: 'cbb.money.write',
  importsWrite: 'cbb.imports.write',
} as const;

export const permissions: PermissionDef[] = [
  { key: P.rentalsRead, label: 'See rentals, students, addresses and the schedule', kind: 'read', defaultForStaff: true },
  { key: P.rentalsWrite, label: 'Schedule visits, fix addresses and correct rentals', kind: 'write', defaultForStaff: false },
  { key: P.visitsWrite, label: 'Record deliveries and pickups, and write notes', kind: 'write', defaultForStaff: true },
  { key: P.stockRead, label: 'See the bed inventory', kind: 'read', defaultForStaff: true },
  { key: P.stockWrite, label: 'Change inventory counts', kind: 'write', defaultForStaff: false },
  { key: P.moneyRead, label: 'See orders, sales and charges', kind: 'read', defaultForStaff: false },
  { key: P.moneyWrite, label: 'Add charges and mark them paid', kind: 'write', defaultForStaff: false },
  { key: P.importsWrite, label: 'Update orders and customers from Shopify', kind: 'write', defaultForStaff: false },
];
