/**
 * One EntityDef per Cornellian table, parents before children. Registering a table here puts it in
 * the Data tab, in test-mode resets and in the automatic isolation and audit tests, and gives
 * every change to it an entry in the activity log.
 */
import { and, eq } from 'drizzle-orm';
import type { EntityDef } from '@/core/modules/contract';
import { P } from './permissions';
import { cornAds, cornDeadlines, cornDedications, cornFormResponses, cornImports, cornNotes, cornOrders, cornPages, cornSections } from './schema';

const text = (value: unknown, fallback: string) => (value == null || value === '' ? fallback : String(value));
const orderTitle = (row: Record<string, unknown>, who: unknown) => `#${text(row.orderNumber, '?')} ${text(who, '')}`.trim();

export const orderEntity: EntityDef<typeof cornOrders> = {
  key: 'corn.order',
  label: 'Shopify order',
  labelPlural: 'Shopify orders',
  table: cornOrders,
  readPermission: P.salesRead,
  // Written only by the import and the Shopify sync. Nothing here is sent back to Shopify.
  writePermission: P.importsWrite,
  logHiddenFields: ['lines'],
  titleOf: (row) => orderTitle(row, ''),
  listColumns: [
    { key: 'orderNumber', label: 'Order' },
    { key: 'placedAt', label: 'Placed', format: 'datetime' },
    { key: 'financialStatus', label: 'Payment' },
    { key: 'totalCents', label: 'Total', format: 'money' },
    { key: 'refundedCents', label: 'Refunded', format: 'money' },
  ],
  searchColumns: ['orderNumber'],
};

export const dedicationEntity: EntityDef<typeof cornDedications> = {
  key: 'corn.dedication',
  label: 'dedication',
  labelPlural: 'Dedications',
  table: cornDedications,
  readPermission: P.dedicationsRead,
  writePermission: P.dedicationsWrite,
  // Families' addresses stay on the record, not in the activity log.
  logHiddenFields: ['buyerEmail'],
  immutableFields: ['orderNumber', 'ordinal'],
  titleOf: (row) => orderTitle(row, row.buyerName),
  listColumns: [
    { key: 'orderNumber', label: 'Order' },
    { key: 'buyerName', label: 'Buyer' },
    { key: 'size', label: 'Size' },
    { key: 'designHelp', label: 'Design help', format: 'boolean' },
    { key: 'formSubmitted', label: 'Form submitted', format: 'boolean' },
    { key: 'stage', label: 'Status' },
    { key: 'assignee', label: 'Assigned to' },
    { key: 'paidOn', label: 'Paid', format: 'date' },
  ],
  searchColumns: ['orderNumber', 'buyerName', 'buyerEmail', 'assignee'],
};

export const formResponseEntity: EntityDef<typeof cornFormResponses> = {
  key: 'corn.form_response',
  label: 'form answer',
  labelPlural: 'Dedication form answers',
  table: cornFormResponses,
  readPermission: P.dedicationsRead,
  writePermission: P.dedicationsWrite,
  // What families wrote about their children stays on the record, not in the activity log.
  logHiddenFields: ['answers', 'email', 'responseKey'],
  immutableFields: ['responseKey'],
  titleOf: (row) => `for order ${text(row.orderNumberTyped, 'not given')}`.slice(0, 80),
  listColumns: [
    { key: 'submittedAt', label: 'Submitted', format: 'datetime' },
    { key: 'orderNumberTyped', label: 'Order number typed' },
    { key: 'email', label: 'Email' },
    { key: 'matchedBy', label: 'Matched by' },
  ],
  searchColumns: ['orderNumberTyped', 'email'],
};

export const adEntity: EntityDef<typeof cornAds> = {
  key: 'corn.ad',
  label: 'ad',
  labelPlural: 'Register ads',
  table: cornAds,
  readPermission: P.adsRead,
  writePermission: P.adsWrite,
  logHiddenFields: ['buyerEmail'],
  immutableFields: ['orderNumber', 'ordinal'],
  titleOf: (row) => orderTitle(row, row.advertiser ?? row.buyerName),
  listColumns: [
    { key: 'orderNumber', label: 'Order' },
    { key: 'advertiser', label: 'Business' },
    { key: 'buyerName', label: 'Buyer' },
    { key: 'packageName', label: 'Package' },
    { key: 'stage', label: 'Status' },
    { key: 'assignee', label: 'Assigned to' },
    { key: 'paidOn', label: 'Paid', format: 'date' },
  ],
  searchColumns: ['orderNumber', 'advertiser', 'buyerName', 'buyerEmail'],
};

export const sectionEntity: EntityDef<typeof cornSections> = {
  key: 'corn.section',
  label: 'yearbook section',
  labelPlural: 'Yearbook sections',
  table: cornSections,
  readPermission: P.productionRead,
  writePermission: P.productionWrite,
  archiveGuard: async (s, row) => {
    const pages = await s.db.$count(cornPages, and(s.where(cornPages), eq(cornPages.sectionId, String(row.id))));
    return pages > 0 ? 'This section still has pages. Move or remove its pages first.' : null;
  },
  titleOf: (row) => text(row.name, 'Section'),
  listColumns: [
    { key: 'name', label: 'Section' },
    { key: 'editor', label: 'Editor' },
    { key: 'dueOn', label: 'Due', format: 'date' },
  ],
  searchColumns: ['name', 'editor'],
};

export const pageEntity: EntityDef<typeof cornPages> = {
  key: 'corn.page',
  label: 'yearbook page',
  labelPlural: 'Yearbook pages',
  table: cornPages,
  readPermission: P.productionRead,
  writePermission: P.productionWrite,
  titleOf: (row) => text(row.title, 'Page'),
  listColumns: [
    { key: 'title', label: 'Page' },
    { key: 'pageNumber', label: 'Page number' },
    { key: 'status', label: 'Status' },
    { key: 'assignee', label: 'Assigned to' },
    { key: 'dueOn', label: 'Due', format: 'date' },
  ],
  searchColumns: ['title', 'pageNumber', 'assignee', 'contentNeeded'],
};

export const deadlineEntity: EntityDef<typeof cornDeadlines> = {
  key: 'corn.deadline',
  label: 'deadline',
  labelPlural: 'Deadlines',
  table: cornDeadlines,
  readPermission: P.deskRead,
  writePermission: P.deskWrite,
  titleOf: (row) => text(row.title, 'Deadline'),
  listColumns: [
    { key: 'title', label: 'Deadline' },
    { key: 'dueOn', label: 'Due', format: 'date' },
    { key: 'area', label: 'For' },
    { key: 'doneOn', label: 'Done', format: 'date' },
  ],
  searchColumns: ['title', 'assignee'],
};

export const noteEntity: EntityDef<typeof cornNotes> = {
  key: 'corn.note',
  label: 'note',
  labelPlural: 'Notes',
  table: cornNotes,
  readPermission: P.deskRead,
  writePermission: P.deskWrite,
  titleOf: (row) => text(row.body, 'Note').slice(0, 60),
  listColumns: [
    { key: 'body', label: 'Note' },
    { key: 'authorName', label: 'By' },
    { key: 'createdAt', label: 'Written', format: 'datetime' },
  ],
  searchColumns: ['body', 'authorName'],
};

export const importEntity: EntityDef<typeof cornImports> = {
  key: 'corn.import',
  label: 'data update',
  labelPlural: 'Data updates',
  table: cornImports,
  readPermission: P.importsWrite,
  writePermission: P.importsWrite,
  titleOf: (row) => `${text(row.kind, 'data')} (${text(row.created, '0')} new, ${text(row.updated, '0')} changed)`,
  listColumns: [
    { key: 'kind', label: 'From' },
    { key: 'byName', label: 'By' },
    { key: 'rowsRead', label: 'Rows read' },
    { key: 'created', label: 'New' },
    { key: 'updated', label: 'Changed' },
    { key: 'createdAt', label: 'When', format: 'datetime' },
  ],
  searchColumns: ['kind', 'byName'],
};

/** Every table, parents before children. */
export const ENTITIES = [orderEntity, dedicationEntity, formResponseEntity, adEntity, sectionEntity, pageEntity, deadlineEntity, noteEntity, importEntity] as const;
