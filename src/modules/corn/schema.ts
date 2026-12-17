/**
 * The Cornellian's tables. Every table is a tenantTable() (business + live/test columns and
 * row-level security); links between them use sameTenant().
 *
 * Shopify stays the system of record for orders, products and money: nothing here is ever sent
 * back to it. Each dedication and ad therefore has two kinds of columns:
 *   - SOURCE columns (buyer, size, dates of the automatic emails): written by the imports and the
 *     Shopify sync, which may run as often as anyone likes;
 *   - WORK columns (stage, assignee, due date, notes): written only by people in the console.
 *     An import never changes them, except that a form submission moves Paid to Form submitted.
 *
 * Money is integer cents. Dates without a time are date columns ('YYYY-MM-DD').
 */
import { boolean, date, index, integer, jsonb, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sameTenant, tenantTable } from '@/core/db/tenant-table';
import type { FormAnswer, ImportKind, ImportProblem, OrderLine } from './types';

export type DedicationStage = 'paid' | 'form_submitted' | 'in_design' | 'proof_sent' | 'approved' | 'placed';
export type AdStage = 'paid' | 'files_received' | 'in_design' | 'approved' | 'placed';
export type PageStatus = 'not_started' | 'collecting' | 'in_design' | 'proof' | 'done';
export type PageSize = 'quarter' | 'half' | 'full';
export type DeadlineArea = 'dedications' | 'ads' | 'production' | 'general';

/** A read-only copy of a Shopify order: what the Sales page adds up. No buyer details are kept. */
export const cornOrders = tenantTable(
  'corn_orders',
  {
    /** "1042": the order name without the "#". */
    orderNumber: text('order_number').notNull(),
    /** The number in the order's Shopify admin address; null when it came from a CSV without it. */
    shopifyId: text('shopify_id'),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull(),
    financialStatus: text('financial_status').notNull().default('paid'),
    canceledAt: timestamp('canceled_at', { withTimezone: true }),
    totalCents: integer('total_cents').notNull().default(0),
    refundedCents: integer('refunded_cents').notNull().default(0),
    lines: jsonb('lines').$type<OrderLine[]>().notNull().default([]),
  },
  (t) => [
    uniqueIndex('corn_orders_number').on(t.businessId, t.environment, t.orderNumber),
    index('corn_orders_placed_idx').on(t.businessId, t.environment, t.placedAt),
  ],
);

/** One dedication to design: one row per dedication bought (an order can hold several). */
export const cornDedications = tenantTable(
  'corn_dedications',
  {
    // Source columns.
    orderNumber: text('order_number').notNull(),
    /** 1 for the order's first dedication, 2 for its second. Unique with the order number. */
    ordinal: integer('ordinal').notNull().default(1),
    orderId: uuid('order_id'),
    paidOn: date('paid_on'),
    buyerName: text('buyer_name'),
    buyerEmail: text('buyer_email'),
    product: text('product'),
    size: text('size').$type<PageSize>(),
    designHelp: boolean('design_help'),
    /** The order also has a hoodie: how the "Dedication + Free Hoodie" bundle shows up on an order. */
    withHoodie: boolean('with_hoodie').notNull().default(false),
    /** The automatic buyer emails, as the Dedication Orders sheet records them. */
    emailSent: boolean('email_sent').notNull().default(false),
    emailSentOn: date('email_sent_on'),
    reminderSent: boolean('reminder_sent').notNull().default(false),
    reminderSentOn: date('reminder_sent_on'),
    /** The sheet says the form came in (its "Form submitted" column). */
    sheetSaysSubmitted: boolean('sheet_says_submitted').notNull().default(false),
    /** The form came in: the sheet says so, or a form answer is matched to this dedication. */
    formSubmitted: boolean('form_submitted').notNull().default(false),
    formSubmittedOn: date('form_submitted_on'),
    /** Refunded or cancelled in Shopify: kept, but out of every work list. */
    canceledInShopify: boolean('canceled_in_shopify').notNull().default(false),
    // Work columns.
    stage: text('stage').$type<DedicationStage>().notNull().default('paid'),
    assignee: text('assignee'),
    dueOn: date('due_on'),
    /** Where it ended up in the book ("214"). */
    placedPage: text('placed_page'),
    /** When somebody last wrote to or called the buyer themselves. */
    contactedOn: date('contacted_on'),
  },
  (t) => [
    uniqueIndex('corn_dedications_source').on(t.businessId, t.environment, t.orderNumber, t.ordinal),
    sameTenant('corn_dedications_order_fk', t, t.orderId, cornOrders),
    index('corn_dedications_stage_idx').on(t.businessId, t.environment, t.stage),
  ],
);

/** One submission of the dedication form. Photos stay in Google Drive: only their links are kept. */
export const cornFormResponses = tenantTable(
  'corn_form_responses',
  {
    /** Time + order number: the same answer imported twice is one row. */
    responseKey: text('response_key').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    /** As the buyer typed it, and cleaned up. */
    orderNumberTyped: text('order_number_typed'),
    orderNumber: text('order_number'),
    email: text('email'),
    answers: jsonb('answers').$type<FormAnswer[]>().notNull().default([]),
    /** The dedication it belongs to; null = nobody has matched it yet. */
    dedicationId: uuid('dedication_id'),
    matchedBy: text('matched_by').$type<'order' | 'email' | 'hand'>(),
  },
  (t) => [
    uniqueIndex('corn_form_responses_key').on(t.businessId, t.environment, t.responseKey),
    sameTenant('corn_form_responses_dedication_fk', t, t.dedicationId, cornDedications),
    index('corn_form_responses_dedication_idx').on(t.businessId, t.environment, t.dedicationId),
  ],
);

/** One Cornell Freshman Register ad. */
export const cornAds = tenantTable(
  'corn_ads',
  {
    // Source columns (or typed in by a manager, for an ad added by hand).
    orderNumber: text('order_number').notNull(),
    ordinal: integer('ordinal').notNull().default(1),
    orderId: uuid('order_id'),
    paidOn: date('paid_on'),
    buyerName: text('buyer_name'),
    buyerEmail: text('buyer_email'),
    /** What they bought: "Big Red Growth". */
    packageName: text('package_name'),
    canceledInShopify: boolean('canceled_in_shopify').notNull().default(false),
    // Work columns.
    /** The business being advertised, when it differs from the buyer. */
    advertiser: text('advertiser'),
    stage: text('stage').$type<AdStage>().notNull().default('paid'),
    assignee: text('assignee'),
    dueOn: date('due_on'),
    /** A link to the artwork (Drive, Dropbox). Files are never copied here. */
    fileLink: text('file_link'),
    placedPage: text('placed_page'),
    contactedOn: date('contacted_on'),
  },
  (t) => [
    uniqueIndex('corn_ads_source').on(t.businessId, t.environment, t.orderNumber, t.ordinal),
    sameTenant('corn_ads_order_fk', t, t.orderId, cornOrders),
    index('corn_ads_stage_idx').on(t.businessId, t.environment, t.stage),
  ],
);

/** A part of the yearbook: "Seniors", "Athletics". */
export const cornSections = tenantTable('corn_sections', {
  name: text('name').notNull(),
  position: integer('position').notNull().default(0),
  editor: text('editor'),
  dueOn: date('due_on'),
});

/** One page or spread of the yearbook. */
export const cornPages = tenantTable(
  'corn_pages',
  {
    sectionId: uuid('section_id').notNull(),
    title: text('title').notNull(),
    /** "12" or "12–13": text, because pages move around until the book is final. */
    pageNumber: text('page_number'),
    position: integer('position').notNull().default(0),
    status: text('status').$type<PageStatus>().notNull().default('not_started'),
    assignee: text('assignee'),
    dueOn: date('due_on'),
    photosNeeded: integer('photos_needed').notNull().default(0),
    photosReceived: integer('photos_received').notNull().default(0),
    /** What is still missing, in words. */
    contentNeeded: text('content_needed'),
  },
  (t) => [
    sameTenant('corn_pages_section_fk', t, t.sectionId, cornSections),
    index('corn_pages_section_idx').on(t.businessId, t.environment, t.sectionId),
  ],
);

/** A dated thing to remember that is not one dedication, ad or page ("Proofs back to the printer"). */
export const cornDeadlines = tenantTable(
  'corn_deadlines',
  {
    title: text('title').notNull(),
    dueOn: date('due_on').notNull(),
    area: text('area').$type<DeadlineArea>().notNull().default('general'),
    assignee: text('assignee'),
    doneOn: date('done_on'),
  },
  (t) => [index('corn_deadlines_due_idx').on(t.businessId, t.environment, t.dueOn)],
);

/** A note on a dedication, an ad or a page (exactly one of the three). */
export const cornNotes = tenantTable(
  'corn_notes',
  {
    dedicationId: uuid('dedication_id'),
    adId: uuid('ad_id'),
    pageId: uuid('page_id'),
    body: text('body').notNull(),
    authorName: text('author_name').notNull(),
  },
  (t) => [
    sameTenant('corn_notes_dedication_fk', t, t.dedicationId, cornDedications),
    sameTenant('corn_notes_ad_fk', t, t.adId, cornAds),
    sameTenant('corn_notes_page_fk', t, t.pageId, cornPages),
    index('corn_notes_dedication_idx').on(t.businessId, t.environment, t.dedicationId),
    index('corn_notes_ad_idx').on(t.businessId, t.environment, t.adId),
    index('corn_notes_page_idx').on(t.businessId, t.environment, t.pageId),
  ],
);

/** One import or Shopify sync: when the data was last brought up to date, and what it could not read. */
export const cornImports = tenantTable(
  'corn_imports',
  {
    kind: text('kind').$type<ImportKind>().notNull(),
    byName: text('by_name').notNull(),
    rowsRead: integer('rows_read').notNull().default(0),
    created: integer('created').notNull().default(0),
    updated: integer('updated').notNull().default(0),
    unchanged: integer('unchanged').notNull().default(0),
    problems: jsonb('problems').$type<ImportProblem[]>().notNull().default([]),
    /** Shopify sync only: everything changed up to this moment has been read. */
    syncedTo: timestamp('synced_to', { withTimezone: true }),
  },
  (t) => [index('corn_imports_kind_idx').on(t.businessId, t.environment, t.kind, t.createdAt)],
);
