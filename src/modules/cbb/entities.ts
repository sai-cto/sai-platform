/** One EntityDef per table, parents before children: the Data tab, test-mode resets, and the activity log. */
import type { EntityDef } from '@/core/modules/contract';
import { shopOrderEntity, shopSyncEntity } from '../_shared/shop/entities';
import { websiteMessageEntity } from '../_shared/storefront/messages';
import { P } from './permissions';
import { cbbCharges, cbbMessages, cbbNotes, cbbOrders, cbbRentals, cbbStock, cbbStockChanges, cbbSyncs, cbbTerms, cbbVisits } from './schema';

const text = (value: unknown, fallback: string) => (value == null || value === '' ? fallback : String(value));

export const orderEntity = shopOrderEntity('cbb', cbbOrders, { read: P.moneyRead, write: P.importsWrite });
export const syncEntity = shopSyncEntity('cbb', cbbSyncs, P.importsWrite);

export const messageEntity = websiteMessageEntity('cbb', cbbMessages);

export const termEntity: EntityDef<typeof cbbTerms> = {
  key: 'cbb.term',
  label: 'term',
  labelPlural: 'Terms',
  table: cbbTerms,
  readPermission: P.rentalsRead,
  // The sync adds a term the first time an order names it.
  writePermission: P.rentalsWrite,
  immutableFields: ['key'],
  titleOf: (row) => text(row.label, 'Term'),
  listColumns: [
    { key: 'label', label: 'Term' },
    { key: 'deliverFrom', label: 'Deliveries from', format: 'date' },
    { key: 'deliverBy', label: 'Deliveries until', format: 'date' },
    { key: 'pickupFrom', label: 'Pickups from', format: 'date' },
    { key: 'pickupBy', label: 'Pickups until', format: 'date' },
  ],
  searchColumns: ['label'],
};

export const rentalEntity: EntityDef<typeof cbbRentals> = {
  key: 'cbb.rental',
  label: 'rental',
  labelPlural: 'Rentals',
  table: cbbRentals,
  readPermission: P.rentalsRead,
  writePermission: P.visitsWrite,
  // Where students live and how to reach them stays on the record, not in the activity log.
  logHiddenFields: ['studentName', 'phone', 'email', 'building', 'room', 'placeNotes'],
  immutableFields: ['orderId', 'orderNumber', 'ordinal'],
  titleOf: (row) => `#${text(row.orderNumber, '?')} bed ${text(row.ordinal, '1')}`,
  listColumns: [
    { key: 'orderNumber', label: 'Order' },
    { key: 'studentName', label: 'Student' },
    { key: 'building', label: 'Building' },
    { key: 'room', label: 'Room' },
    { key: 'size', label: 'Size' },
    { key: 'stage', label: 'Status' },
    { key: 'deliveredOn', label: 'Delivered', format: 'date' },
    { key: 'returnedOn', label: 'Picked up', format: 'date' },
  ],
  searchColumns: ['orderNumber', 'studentName', 'email', 'building', 'room'],
};

export const visitEntity: EntityDef<typeof cbbVisits> = {
  key: 'cbb.visit',
  label: 'visit',
  labelPlural: 'Deliveries and pickups',
  table: cbbVisits,
  readPermission: P.rentalsRead,
  writePermission: P.visitsWrite,
  immutableFields: ['rentalId', 'kind'],
  titleOf: (row) => `${text(row.kind, 'visit')} on ${text(row.day, '?')}`,
  listColumns: [
    { key: 'day', label: 'Day', format: 'date' },
    { key: 'kind', label: 'Delivery or pickup' },
    { key: 'crew', label: 'Crew' },
    { key: 'status', label: 'Status' },
    { key: 'finishedAt', label: 'Finished', format: 'datetime' },
  ],
  searchColumns: ['crew', 'kind', 'status'],
};

export const stockEntity: EntityDef<typeof cbbStock> = {
  key: 'cbb.stock',
  label: 'stock item',
  labelPlural: 'Inventory',
  table: cbbStock,
  readPermission: P.stockRead,
  writePermission: P.stockWrite,
  titleOf: (row) => text(row.name, 'Item'),
  listColumns: [
    { key: 'name', label: 'Item' },
    { key: 'owned', label: 'Owned' },
    { key: 'countedOn', label: 'Counted', format: 'date' },
  ],
  searchColumns: ['name'],
};

export const stockChangeEntity: EntityDef<typeof cbbStockChanges> = {
  key: 'cbb.stock_change',
  label: 'inventory change',
  labelPlural: 'Inventory changes',
  table: cbbStockChanges,
  readPermission: P.stockRead,
  writePermission: P.stockWrite,
  titleOf: (row) => `${text(row.ownedBefore, '0')} to ${text(row.ownedAfter, '0')}`,
  listColumns: [
    { key: 'createdAt', label: 'When', format: 'datetime' },
    { key: 'ownedBefore', label: 'Before' },
    { key: 'ownedAfter', label: 'After' },
    { key: 'reason', label: 'Why' },
    { key: 'byName', label: 'By' },
  ],
  searchColumns: ['reason', 'byName'],
};

export const chargeEntity: EntityDef<typeof cbbCharges> = {
  key: 'cbb.charge',
  label: 'charge',
  labelPlural: 'Charges',
  table: cbbCharges,
  readPermission: P.moneyRead,
  writePermission: P.moneyWrite,
  immutableFields: ['rentalId'],
  titleOf: (row) => text(row.kind, 'charge').replace(/_/g, ' '),
  listColumns: [
    { key: 'addedOn', label: 'Added', format: 'date' },
    { key: 'kind', label: 'For' },
    { key: 'amountCents', label: 'Amount', format: 'money' },
    { key: 'status', label: 'Status' },
    { key: 'settledOn', label: 'Settled', format: 'date' },
  ],
  searchColumns: ['kind', 'note'],
};

export const noteEntity: EntityDef<typeof cbbNotes> = {
  key: 'cbb.note',
  label: 'note',
  labelPlural: 'Notes',
  table: cbbNotes,
  readPermission: P.rentalsRead,
  writePermission: P.visitsWrite,
  logHiddenFields: ['body'],
  titleOf: () => 'Note',
  listColumns: [
    { key: 'body', label: 'Note' },
    { key: 'authorName', label: 'By' },
    { key: 'createdAt', label: 'Written', format: 'datetime' },
  ],
  searchColumns: ['body', 'authorName'],
};

/** Every table, parents before children. */
export const ENTITIES = [orderEntity, termEntity, rentalEntity, visitEntity, stockEntity, stockChangeEntity, chargeEntity, noteEntity, messageEntity, syncEntity] as const;
