/**
 * Big Red Mailroom's tables. Shopify stays in charge of orders, products and money: brm_orders is a
 * read-only copy of it, and nothing here is ever sent back.
 *
 * The unit of work is the PACKAGE. Most come from an order (one row per package bought, waiting to
 * arrive). A package that arrives with no order is HELD: a row without an order, until its order
 * comes in or somebody finds out whose it is.
 *
 * Money is integer cents. Dates without a time are date columns ('YYYY-MM-DD').
 */
import { boolean, date, index, integer, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { customers } from '@/core/db/schema/tenant';
import { sameTenant, tenantTable } from '@/core/db/tenant-table';
import { shopOrdersTable, shopSyncsTable } from '../_shared/shop/tables';
import { websiteMessagesTable } from '../_shared/storefront/tables';
import type { ExtraStatus, Handover, PackageSize, PackageStatus, Service } from './rules';

export const brmOrders = shopOrdersTable('brm_orders');
export const brmSyncs = shopSyncsTable('brm_syncs');

/** One trip out the door with packages. */
export const brmRuns = tenantTable(
  'brm_runs',
  {
    day: date('day').notNull(),
    runner: text('runner').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('brm_runs_day_idx').on(t.businessId, t.environment, t.day)],
);

export const brmPackages = tenantTable(
  'brm_packages',
  {
    // From the order; empty on a held package.
    orderId: uuid('order_id'),
    orderNumber: text('order_number'),
    /** 1 for the order's first package, 2 for its second. Unique with the order. */
    ordinal: integer('ordinal').notNull().default(1),
    lineKey: text('line_key'),
    customerId: uuid('customer_id'),
    orderedAt: timestamp('ordered_at', { withTimezone: true }),
    service: text('service').$type<Service>().notNull().default('same_day'),
    paidSize: text('paid_size').$type<PackageSize>(),
    priceCents: integer('price_cents').notNull().default(0),
    /** Refunded, removed or cancelled in Shopify. */
    canceledInShopify: boolean('canceled_in_shopify').notNull().default(false),
    // Read from the order until somebody edits them, then theirs.
    recipient: text('recipient'),
    phone: text('phone'),
    email: text('email'),
    carrier: text('carrier'),
    tracking: text('tracking'),
    /** The tracking number as scanners read it: letters and digits only. */
    trackingKey: text('tracking_key'),
    building: text('building'),
    room: text('room'),
    detailsEdited: boolean('details_edited').notNull().default(false),
    // The work.
    status: text('status').$type<PackageStatus>().notNull().default('expected'),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    receivedBy: text('received_by'),
    shelf: text('shelf'),
    actualSize: text('actual_size').$type<PackageSize>(),
    /** The day it was promised for, worked out when it arrives. */
    dueOn: date('due_on'),
    runId: uuid('run_id'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    deliveredBy: text('delivered_by'),
    handover: text('handover').$type<Handover>(),
    /** Entered afterwards for something that happened before the app was in use. */
    recordedLater: boolean('recorded_later').notNull().default(false),
    closedReason: text('closed_reason'),
    // A package bigger than the size paid for.
    extraCents: integer('extra_cents').notNull().default(0),
    extraStatus: text('extra_status').$type<ExtraStatus>(),
  },
  (t) => [
    uniqueIndex('brm_packages_source').on(t.businessId, t.environment, t.orderId, t.ordinal),
    sameTenant('brm_packages_order_fk', t, t.orderId, brmOrders),
    sameTenant('brm_packages_customer_fk', t, t.customerId, customers),
    sameTenant('brm_packages_run_fk', t, t.runId, brmRuns),
    index('brm_packages_status_idx').on(t.businessId, t.environment, t.status),
    index('brm_packages_tracking_idx').on(t.businessId, t.environment, t.trackingKey),
    index('brm_packages_customer_idx').on(t.businessId, t.environment, t.customerId),
  ],
);

/** A knock on the door that did not end in a delivery. */
export const brmAttempts = tenantTable(
  'brm_attempts',
  {
    packageId: uuid('package_id').notNull(),
    runId: uuid('run_id'),
    at: timestamp('at', { withTimezone: true }).notNull(),
    byName: text('by_name').notNull(),
    reason: text('reason').notNull(),
  },
  (t) => [sameTenant('brm_attempts_package_fk', t, t.packageId, brmPackages), sameTenant('brm_attempts_run_fk', t, t.runId, brmRuns), index('brm_attempts_package_idx').on(t.businessId, t.environment, t.packageId)],
);

/** A note on a package or on a customer (exactly one of the two). */
export const brmNotes = tenantTable(
  'brm_notes',
  {
    packageId: uuid('package_id'),
    customerId: uuid('customer_id'),
    body: text('body').notNull(),
    authorName: text('author_name').notNull(),
  },
  (t) => [
    sameTenant('brm_notes_package_fk', t, t.packageId, brmPackages),
    sameTenant('brm_notes_customer_fk', t, t.customerId, customers),
    index('brm_notes_package_idx').on(t.businessId, t.environment, t.packageId),
    index('brm_notes_customer_idx').on(t.businessId, t.environment, t.customerId),
  ],
);

/** Questions and email sign-ups from the website (site/). */
export const brmMessages = websiteMessagesTable('brm_messages');
