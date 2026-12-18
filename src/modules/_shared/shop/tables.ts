/**
 * The two tables every Shopify-fed module keeps, under its own names: a read-only copy of the
 * store's orders, and one row per import or sync. Built by a function so that each module owns its
 * tables (its own prefix, its own rows) while the code that fills them is written once.
 *
 * Shopify stays in charge: nothing in these tables is ever sent back to it.
 */
import { index, integer, jsonb, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { customers } from '@/core/db/schema/tenant';
import { sameTenant, tenantTable } from '@/core/db/tenant-table';
import type { ReadFrom, RiskLevel, ShopAddress, ShopCheck, ShopLine, SyncKind, SyncProblem } from './types';

/** `name` is typed as plain text on purpose: every module's orders table then has one and the same type. */
export function shopOrdersTable(name: string) {
  return tenantTable(
    name,
    {
      /** "1042": the order name without the "#". */
      orderNumber: text('order_number').notNull(),
      /** The number in the order's Shopify admin address; null when it came from a CSV without it. */
      shopifyId: text('shopify_id'),
      /** A file never overwrites what the live connection read: the file may be older. */
      readFrom: text('read_from').$type<ReadFrom>().notNull().default('shopify'),
      placedAt: timestamp('placed_at', { withTimezone: true }).notNull(),
      financialStatus: text('financial_status').notNull().default('paid'),
      fulfillmentStatus: text('fulfillment_status').notNull().default('unfulfilled'),
      fulfilledAt: timestamp('fulfilled_at', { withTimezone: true }),
      canceledAt: timestamp('canceled_at', { withTimezone: true }),
      discountCents: integer('discount_cents').notNull().default(0),
      shippingCents: integer('shipping_cents').notNull().default(0),
      taxCents: integer('tax_cents').notNull().default(0),
      totalCents: integer('total_cents').notNull().default(0),
      refundedCents: integer('refunded_cents').notNull().default(0),
      customerId: uuid('customer_id'),
      buyerName: text('buyer_name'),
      buyerEmail: text('buyer_email'),
      buyerPhone: text('buyer_phone'),
      shipTo: jsonb('ship_to').$type<ShopAddress>(),
      shippingMethod: text('shipping_method'),
      /** The note on the order in Shopify. The console's own notes are kept apart. */
      note: text('note'),
      tags: jsonb('tags').$type<string[]>().notNull().default([]),
      /** Shopify's fraud check. */
      risk: text('risk').$type<RiskLevel>(),
      lines: jsonb('lines').$type<ShopLine[]>().notNull().default([]),
    },
    (t) => [
      uniqueIndex(`${name}_number`).on(t.businessId, t.environment, t.orderNumber),
      sameTenant(`${name}_customer_fk`, t, t.customerId, customers),
      index(`${name}_placed_idx`).on(t.businessId, t.environment, t.placedAt),
      index(`${name}_customer_idx`).on(t.businessId, t.environment, t.customerId),
    ],
  );
}

export function shopSyncsTable(name: string) {
  return tenantTable(
    name,
    {
      kind: text('kind').$type<SyncKind>().notNull(),
      byName: text('by_name').notNull(),
      rowsRead: integer('rows_read').notNull().default(0),
      created: integer('created').notNull().default(0),
      updated: integer('updated').notNull().default(0),
      unchanged: integer('unchanged').notNull().default(0),
      problems: jsonb('problems').$type<SyncProblem[]>().notNull().default([]),
      /** Live connection only: everything changed in Shopify up to these moments has been read. */
      ordersSyncedTo: timestamp('orders_synced_to', { withTimezone: true }),
      customersSyncedTo: timestamp('customers_synced_to', { withTimezone: true }),
      /** The last side-by-side count against Shopify. */
      lastCheck: jsonb('last_check').$type<ShopCheck>(),
    },
    (t) => [index(`${name}_kind_idx`).on(t.businessId, t.environment, t.kind, t.createdAt)],
  );
}

export type ShopOrdersTable = ReturnType<typeof shopOrdersTable>;
export type ShopSyncsTable = ReturnType<typeof shopSyncsTable>;
export type ShopOrder = ShopOrdersTable['$inferSelect'];
export type ShopSync = ShopSyncsTable['$inferSelect'];
