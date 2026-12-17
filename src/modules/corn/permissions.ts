/**
 * The Cornellian's permissions.
 *
 * Who uses the app:
 *  - Business Managers (the console role "business admin"): everything here.
 *  - Editors and designers (the console role "business staff"): by default they work dedications,
 *    ads and yearbook pages; they do not see sales and cannot import data. A manager can switch
 *    anything on or off for a person under Settings › People and access.
 *
 * Every page route and every service checks these on the server.
 */
import type { PermissionDef } from '@/core/modules/contract';

export const P = {
  /** Today, the calendar, deadlines and notes: what everybody in the app sees. */
  deskRead: 'corn.desk.read',
  deskWrite: 'corn.desk.write',
  dedicationsRead: 'corn.dedications.read',
  dedicationsWrite: 'corn.dedications.write',
  adsRead: 'corn.ads.read',
  adsWrite: 'corn.ads.write',
  productionRead: 'corn.production.read',
  productionWrite: 'corn.production.write',
  /** Shopify orders and the Sales page. */
  salesRead: 'corn.sales.read',
  /** Bring in the Dedication Orders sheet, the form answers and Shopify orders. */
  importsWrite: 'corn.imports.write',
} as const;

export const permissions: PermissionDef[] = [
  { key: P.deskRead, label: 'See Today, the calendar, deadlines and notes', kind: 'read', defaultForStaff: true },
  { key: P.deskWrite, label: 'Add and finish deadlines, and write notes', kind: 'write', defaultForStaff: true },
  { key: P.dedicationsRead, label: 'See dedications (buyers, their text and photo links)', kind: 'read', defaultForStaff: true },
  { key: P.dedicationsWrite, label: 'Move dedications along and assign them', kind: 'write', defaultForStaff: true },
  { key: P.adsRead, label: 'See Freshman Register ads', kind: 'read', defaultForStaff: true },
  { key: P.adsWrite, label: 'Add ads, move them along and assign them', kind: 'write', defaultForStaff: true },
  { key: P.productionRead, label: 'See yearbook sections and pages', kind: 'read', defaultForStaff: true },
  { key: P.productionWrite, label: 'Add and change yearbook sections and pages', kind: 'write', defaultForStaff: true },
  { key: P.salesRead, label: 'See sales from Shopify', kind: 'read', defaultForStaff: false },
  { key: P.importsWrite, label: 'Update data from the sheet, the form and Shopify', kind: 'write', defaultForStaff: false },
];
