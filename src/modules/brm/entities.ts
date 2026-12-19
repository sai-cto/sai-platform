/** One EntityDef per table, parents before children: the Data tab, test-mode resets, and the activity log. */
import type { EntityDef } from '@/core/modules/contract';
import { shopOrderEntity, shopSyncEntity } from '../_shared/shop/entities';
import { websiteMessageEntity } from '../_shared/storefront/messages';
import { P } from './permissions';
import { brmAttempts, brmMessages, brmNotes, brmOrders, brmPackages, brmRuns, brmSyncs } from './schema';

const text = (value: unknown, fallback: string) => (value == null || value === '' ? fallback : String(value));

export const orderEntity = shopOrderEntity('brm', brmOrders, { read: P.moneyRead, write: P.importsWrite });
export const syncEntity = shopSyncEntity('brm', brmSyncs, P.importsWrite);

export const messageEntity = websiteMessageEntity('brm', brmMessages);

export const runEntity: EntityDef<typeof brmRuns> = {
  key: 'brm.run',
  label: 'route',
  labelPlural: 'Routes',
  table: brmRuns,
  readPermission: P.packagesRead,
  writePermission: P.packagesWrite,
  titleOf: (row) => `${text(row.runner, 'Route')}, ${text(row.day, '?')}`,
  listColumns: [
    { key: 'day', label: 'Day', format: 'date' },
    { key: 'runner', label: 'Runner' },
    { key: 'startedAt', label: 'Started', format: 'datetime' },
    { key: 'finishedAt', label: 'Finished', format: 'datetime' },
  ],
  searchColumns: ['runner'],
};

export const packageEntity: EntityDef<typeof brmPackages> = {
  key: 'brm.package',
  label: 'package',
  labelPlural: 'Packages',
  table: brmPackages,
  readPermission: P.packagesRead,
  writePermission: P.packagesWrite,
  // Where students live and how to reach them stays on the record, not in the activity log.
  logHiddenFields: ['recipient', 'phone', 'email', 'building', 'room', 'tracking', 'trackingKey'],
  titleOf: (row) => (row.orderNumber ? `#${text(row.orderNumber, '?')} package ${text(row.ordinal, '1')}` : 'Package without an order'),
  listColumns: [
    { key: 'orderNumber', label: 'Order' },
    { key: 'recipient', label: 'For' },
    { key: 'building', label: 'Building' },
    { key: 'room', label: 'Room' },
    { key: 'carrier', label: 'Carrier' },
    { key: 'tracking', label: 'Tracking number' },
    { key: 'status', label: 'Status' },
    { key: 'receivedAt', label: 'Arrived', format: 'datetime' },
    { key: 'deliveredAt', label: 'Delivered', format: 'datetime' },
  ],
  searchColumns: ['orderNumber', 'recipient', 'tracking', 'trackingKey', 'building', 'room'],
};

export const attemptEntity: EntityDef<typeof brmAttempts> = {
  key: 'brm.attempt',
  label: 'missed delivery',
  labelPlural: 'Missed deliveries',
  table: brmAttempts,
  readPermission: P.packagesRead,
  writePermission: P.packagesWrite,
  immutableFields: ['packageId', 'at'],
  titleOf: (row) => text(row.reason, 'Missed delivery'),
  listColumns: [
    { key: 'at', label: 'When', format: 'datetime' },
    { key: 'reason', label: 'What happened' },
    { key: 'byName', label: 'By' },
  ],
  searchColumns: ['reason', 'byName'],
};

export const noteEntity: EntityDef<typeof brmNotes> = {
  key: 'brm.note',
  label: 'note',
  labelPlural: 'Notes',
  table: brmNotes,
  readPermission: P.packagesRead,
  writePermission: P.packagesWrite,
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
export const ENTITIES = [orderEntity, runEntity, packageEntity, attemptEntity, noteEntity, messageEntity, syncEntity] as const;
