/** The Data tab entries for the tables in tables.ts. */
import type { EntityDef } from '@/core/modules/contract';
import type { ShopOrdersTable, ShopSyncsTable } from './tables';

const text = (value: unknown, fallback: string) => (value == null || value === '' ? fallback : String(value));

export function shopOrderEntity(moduleKey: string, table: ShopOrdersTable, permissions: { read: string; write: string }): EntityDef<ShopOrdersTable> {
  return {
    key: `${moduleKey}.order`,
    label: 'Shopify order',
    labelPlural: 'Shopify orders',
    table,
    readPermission: permissions.read,
    // Written only by the import and the Shopify sync. Nothing here is sent back to Shopify.
    writePermission: permissions.write,
    // People's details stay on the record, not in the activity log.
    logHiddenFields: ['lines', 'buyerName', 'buyerEmail', 'buyerPhone', 'shipTo', 'note'],
    titleOf: (row) => `#${text(row.orderNumber, '?')}`,
    listColumns: [
      { key: 'orderNumber', label: 'Order' },
      { key: 'placedAt', label: 'Placed', format: 'datetime' },
      { key: 'buyerName', label: 'Buyer' },
      { key: 'financialStatus', label: 'Payment' },
      { key: 'fulfillmentStatus', label: 'Fulfillment in Shopify' },
      { key: 'totalCents', label: 'Total', format: 'money' },
      { key: 'refundedCents', label: 'Refunded', format: 'money' },
    ],
    searchColumns: ['orderNumber', 'buyerName', 'buyerEmail'],
  };
}

export function shopSyncEntity(moduleKey: string, table: ShopSyncsTable, permission: string): EntityDef<ShopSyncsTable> {
  return {
    key: `${moduleKey}.sync`,
    label: 'data update',
    labelPlural: 'Data updates',
    table,
    readPermission: permission,
    writePermission: permission,
    titleOf: (row) => `${text(row.kind, 'data').replace(/_/g, ' ')} (${text(row.created, '0')} new, ${text(row.updated, '0')} changed)`,
    listColumns: [
      { key: 'kind', label: 'From' },
      { key: 'byName', label: 'By' },
      { key: 'rowsRead', label: 'Read' },
      { key: 'created', label: 'New' },
      { key: 'updated', label: 'Changed' },
      { key: 'createdAt', label: 'When', format: 'datetime' },
    ],
    searchColumns: ['kind', 'byName'],
  };
}
