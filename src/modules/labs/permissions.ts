/**
 * SAI Labs' permissions.
 *
 * Who uses the app: the CTO and the tech team, through their platform roles (super admin, tech),
 * which hold every permission below. A student who works on Labs only can instead be a Labs
 * "business staff" member: by default they work clients and the estate, and see no money (prices,
 * margins, invoices). Executives read Labs like every business: Overview, Data and Activity log,
 * never the app, never a change.
 *
 * Every page route and every service checks these on the server.
 */
import type { PermissionDef } from '@/core/modules/contract';

export const P = {
  /** Today: what needs someone. */
  deskRead: 'labs.desk.read',
  clientsRead: 'labs.clients.read',
  /** Clients, their contacts, timeline and README. */
  clientsWrite: 'labs.clients.write',
  estateRead: 'labs.estate.read',
  /** Assets, monitors and Dashlane references. */
  estateWrite: 'labs.estate.write',
  /** What clients pay: engagements, invoices, recurring revenue, costs and margins. */
  moneyRead: 'labs.money.read',
  moneyWrite: 'labs.money.write',
} as const;

export const permissions: PermissionDef[] = [
  { key: P.deskRead, label: 'See Today (what is broken, renewing or waiting)', kind: 'read', defaultForStaff: true },
  { key: P.clientsRead, label: 'See clients, their contacts, timeline and README', kind: 'read', defaultForStaff: true },
  { key: P.clientsWrite, label: 'Add and change clients, contacts and notes', kind: 'write', defaultForStaff: true },
  { key: P.estateRead, label: 'See sites, domains, accounts, monitors and where logins are in Dashlane', kind: 'read', defaultForStaff: true },
  { key: P.estateWrite, label: 'Add and change assets, monitors and Dashlane references', kind: 'write', defaultForStaff: true },
  { key: P.moneyRead, label: 'See prices, recurring revenue, costs, margins and invoices', kind: 'read', defaultForStaff: false },
  { key: P.moneyWrite, label: 'Add engagements and record invoices and payments', kind: 'write', defaultForStaff: false },
];
