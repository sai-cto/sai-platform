/**
 * Cornell Bigger Beds' tables. Shopify stays in charge of orders, products and money: cbb_orders is
 * a read-only copy of it, and nothing here is ever sent back.
 *
 * The unit of work is the RENTAL: one bed for one student. It has two kinds of columns:
 *   - SOURCE columns (term, size, sheets, refunded or not): written by the Shopify sync, which may
 *     run as often as anyone likes;
 *   - WORK columns (where it is, the address once somebody has fixed it, its condition): written
 *     only by people in the console. A sync never changes them.
 *
 * Money is integer cents. Dates without a time are date columns ('YYYY-MM-DD').
 */
import { boolean, date, index, integer, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { customers } from '@/core/db/schema/tenant';
import { sameTenant, tenantTable } from '@/core/db/tenant-table';
import { shopOrdersTable, shopSyncsTable } from '../_shared/shop/tables';
import { websiteMessagesTable } from '../_shared/storefront/tables';
import type { BedSize, ChargeKind, ChargeStatus, RentalStage, ReturnCondition, VisitKind, VisitStatus } from './rules';

export const cbbOrders = shopOrdersTable('cbb_orders');
export const cbbSyncs = shopSyncsTable('cbb_syncs');

/** A rental period as Shopify names it ("Full Year '26 - '27"), with the dates the manager sets for it. */
export const cbbTerms = tenantTable(
  'cbb_terms',
  {
    key: text('key').notNull(),
    label: text('label').notNull(),
    deliverFrom: date('deliver_from'),
    deliverBy: date('deliver_by'),
    pickupFrom: date('pickup_from'),
    pickupBy: date('pickup_by'),
  },
  (t) => [uniqueIndex('cbb_terms_key').on(t.businessId, t.environment, t.key)],
);

/** One bed for one student: one row per bed bought (an order can hold several). */
export const cbbRentals = tenantTable(
  'cbb_rentals',
  {
    // Source columns.
    orderId: uuid('order_id').notNull(),
    orderNumber: text('order_number').notNull(),
    /** 1 for the order's first bed, 2 for its second. Unique with the order. */
    ordinal: integer('ordinal').notNull().default(1),
    lineKey: text('line_key'),
    customerId: uuid('customer_id'),
    placedOn: date('placed_on').notNull(),
    termId: uuid('term_id'),
    size: text('size').$type<BedSize>(),
    /** Sheets in the order: yes, no, or not said. */
    sheets: boolean('sheets'),
    /** Refunded, removed or cancelled in Shopify: kept, but out of the work lists. */
    canceledInShopify: boolean('canceled_in_shopify').notNull().default(false),
    // Where it goes: read from the order until somebody edits it, then theirs.
    studentName: text('student_name'),
    phone: text('phone'),
    email: text('email'),
    building: text('building'),
    room: text('room'),
    placeNotes: text('place_notes'),
    placeEdited: boolean('place_edited').notNull().default(false),
    // Work columns.
    stage: text('stage').$type<RentalStage>().notNull().default('to_deliver'),
    deliveredOn: date('delivered_on'),
    returnedOn: date('returned_on'),
    /** Entered afterwards for something that happened before the console was in use. */
    recordedLater: boolean('recorded_later').notNull().default(false),
    condition: text('condition').$type<ReturnCondition>(),
    /** What became of a bed that did not come back in good shape: usable again, or written off. */
    conditionOutcome: text('condition_outcome').$type<'back_in_use' | 'written_off'>(),
    conditionSettledOn: date('condition_settled_on'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    uniqueIndex('cbb_rentals_source').on(t.businessId, t.environment, t.orderId, t.ordinal),
    sameTenant('cbb_rentals_order_fk', t, t.orderId, cbbOrders),
    sameTenant('cbb_rentals_customer_fk', t, t.customerId, customers),
    sameTenant('cbb_rentals_term_fk', t, t.termId, cbbTerms),
    index('cbb_rentals_stage_idx').on(t.businessId, t.environment, t.stage),
    index('cbb_rentals_customer_idx').on(t.businessId, t.environment, t.customerId),
  ],
);

/** One planned stop at a student's door: a delivery or a pickup. */
export const cbbVisits = tenantTable(
  'cbb_visits',
  {
    rentalId: uuid('rental_id').notNull(),
    kind: text('kind').$type<VisitKind>().notNull(),
    day: date('day').notNull(),
    /** "09:00", in Ithaca time. Both empty = any time that day. */
    windowStart: text('window_start'),
    windowEnd: text('window_end'),
    crew: text('crew'),
    status: text('status').$type<VisitStatus>().notNull().default('scheduled'),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    finishedBy: text('finished_by'),
    outcomeNote: text('outcome_note'),
  },
  (t) => [
    sameTenant('cbb_visits_rental_fk', t, t.rentalId, cbbRentals),
    index('cbb_visits_day_idx').on(t.businessId, t.environment, t.day),
    index('cbb_visits_rental_idx').on(t.businessId, t.environment, t.rentalId),
  ],
);

/** What the business owns: beds by size (the app works out where they are), and anything else worth counting. */
export const cbbStock = tenantTable('cbb_stock', {
  name: text('name').notNull(),
  /** Set for beds; null for things that are only counted (sheets, straps, tools). */
  size: text('size').$type<BedSize>(),
  owned: integer('owned').notNull().default(0),
  countedOn: date('counted_on'),
});

export const cbbStockChanges = tenantTable(
  'cbb_stock_changes',
  {
    stockId: uuid('stock_id').notNull(),
    ownedBefore: integer('owned_before').notNull(),
    ownedAfter: integer('owned_after').notNull(),
    reason: text('reason').notNull(),
    byName: text('by_name').notNull(),
  },
  (t) => [sameTenant('cbb_stock_changes_stock_fk', t, t.stockId, cbbStock), index('cbb_stock_changes_stock_idx').on(t.businessId, t.environment, t.stockId)],
);

/** Money a student owes outside the rental itself. Only written down here: it is collected in Shopify. */
export const cbbCharges = tenantTable(
  'cbb_charges',
  {
    rentalId: uuid('rental_id').notNull(),
    kind: text('kind').$type<ChargeKind>().notNull(),
    amountCents: integer('amount_cents').notNull(),
    status: text('status').$type<ChargeStatus>().notNull().default('owed'),
    addedOn: date('added_on').notNull(),
    settledOn: date('settled_on'),
    note: text('note'),
  },
  (t) => [sameTenant('cbb_charges_rental_fk', t, t.rentalId, cbbRentals), index('cbb_charges_rental_idx').on(t.businessId, t.environment, t.rentalId)],
);

/** A note on a rental or on a customer (exactly one of the two). */
export const cbbNotes = tenantTable(
  'cbb_notes',
  {
    rentalId: uuid('rental_id'),
    customerId: uuid('customer_id'),
    body: text('body').notNull(),
    authorName: text('author_name').notNull(),
  },
  (t) => [
    sameTenant('cbb_notes_rental_fk', t, t.rentalId, cbbRentals),
    sameTenant('cbb_notes_customer_fk', t, t.customerId, customers),
    index('cbb_notes_rental_idx').on(t.businessId, t.environment, t.rentalId),
    index('cbb_notes_customer_idx').on(t.businessId, t.environment, t.customerId),
  ],
);

/** Questions and email sign-ups from the website (site/). */
export const cbbMessages = websiteMessagesTable('cbb_messages');
