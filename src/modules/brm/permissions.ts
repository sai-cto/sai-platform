/**
 * Who may do what in Big Red Mailroom.
 *  - The manager (console role "business admin"): everything here.
 *  - Runners and desk staff (console role "business staff"): by default they see packages, check
 *    them in and deliver them. Money, corrections and data updates are switched on per person
 *    under Settings › People and access.
 * Every page route and every service checks these on the server.
 */
import type { PermissionDef } from '@/core/modules/contract';

export const P = {
  packagesRead: 'brm.packages.read',
  /** Check packages in, run the route, deliver, write notes. */
  packagesWrite: 'brm.packages.write',
  /** Change what was recorded: fix a package, catch up on old ones, send one back. */
  packagesCorrect: 'brm.packages.correct',
  moneyRead: 'brm.money.read',
  moneyWrite: 'brm.money.write',
  importsWrite: 'brm.imports.write',
} as const;

export const permissions: PermissionDef[] = [
  { key: P.packagesRead, label: 'See packages, customers’ rooms and the route', kind: 'read', defaultForStaff: true },
  { key: P.packagesWrite, label: 'Check packages in, deliver them and write notes', kind: 'write', defaultForStaff: true },
  { key: P.packagesCorrect, label: 'Correct packages and catch up on old ones', kind: 'write', defaultForStaff: false },
  { key: P.moneyRead, label: 'See orders and sales', kind: 'read', defaultForStaff: false },
  { key: P.moneyWrite, label: 'Mark extra size charges paid or waived', kind: 'write', defaultForStaff: false },
  { key: P.importsWrite, label: 'Update orders and customers from Shopify', kind: 'write', defaultForStaff: false },
];
