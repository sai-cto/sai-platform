/**
 * BRSS permissions.
 *
 * Two kinds of people use the app:
 *  - BRSS Admin (the console role "business admin"): managers. They hold every permission here.
 *  - BRSS Staff (the console role "business staff"): crew. They hold only the three marked
 *    defaultForStaff: today's visits, processing a pickup or delivery, and item locations.
 *    Nothing financial beyond what is due on the visit in front of them, no settings, no exports.
 *
 * Every page route and every service checks these on the server.
 */
import type { PermissionDef } from '@/core/modules/contract';

export const P = {
  /** Crew: today's visits and processing a pickup or delivery. */
  crewUse: 'brss.crew.use',
  itemsRead: 'brss.items.read',
  itemsWrite: 'brss.items.write',
  /** Managers. */
  ordersRead: 'brss.orders.read',
  ordersWrite: 'brss.orders.write',
  appointmentsManage: 'brss.appointments.manage',
  customersManage: 'brss.customers.manage',
  paymentsRead: 'brss.payments.read',
  paymentsWrite: 'brss.payments.write',
  movesManage: 'brss.moves.manage',
  reportsRead: 'brss.reports.read',
  exports: 'brss.exports',
  catalogManage: 'brss.catalog.manage',
  settingsManage: 'brss.settings.manage',
  /** The website's order form (a public intake), and managers. Never needed by crew. */
  websiteOrdersSubmit: 'brss.website_orders.submit',
} as const;

export const permissions: PermissionDef[] = [
  { key: P.crewUse, label: "Crew: see the day's visits and process pickups and deliveries", kind: 'write', defaultForStaff: true },
  { key: P.itemsRead, label: 'See items and where they are stored', kind: 'read', defaultForStaff: true },
  { key: P.itemsWrite, label: 'Add items and set their warehouse location', kind: 'write', defaultForStaff: true },
  { key: P.ordersRead, label: 'See every order, appointment and customer (manager pages)', kind: 'read', defaultForStaff: false },
  { key: P.ordersWrite, label: 'Create and edit orders and their charges', kind: 'write', defaultForStaff: false },
  { key: P.appointmentsManage, label: 'Book, move, cancel and confirm appointments; blocked dates', kind: 'write', defaultForStaff: false },
  { key: P.customersManage, label: 'Add and edit customers', kind: 'write', defaultForStaff: false },
  { key: P.paymentsRead, label: 'See payments and balances on every order', kind: 'read', defaultForStaff: false },
  { key: P.paymentsWrite, label: 'Record payments and refunds from the office', kind: 'write', defaultForStaff: false },
  { key: P.movesManage, label: 'Campus move requests and the issue log', kind: 'write', defaultForStaff: false },
  { key: P.reportsRead, label: 'See reports', kind: 'read', defaultForStaff: false },
  { key: P.exports, label: 'Download lists and reports as spreadsheets', kind: 'write', defaultForStaff: false },
  { key: P.catalogManage, label: 'Change the price list, shipping zones and rates', kind: 'write', defaultForStaff: false },
  { key: P.settingsManage, label: 'Change BRSS settings: tax, fees, peak dates, switches', kind: 'write', defaultForStaff: false },
  { key: P.websiteOrdersSubmit, label: 'Send in orders from the website (the website form; managers review them)', kind: 'write', defaultForStaff: false },
];
