/**
 * One EntityDef per SAI Labs table, parents before children. Registering a table here puts it in
 * the Data tab, in test-mode resets and in the automatic isolation and audit tests, and gives
 * every change to it an entry in the activity log.
 */
import { and, eq, ne } from 'drizzle-orm';
import type { EntityDef } from '@/core/modules/contract';
import { P } from './permissions';
import { labsAssets, labsClients, labsContacts, labsEngagements, labsIncidents, labsInvoices, labsMonitors, labsNotes, labsSweeps, labsVaultRefs } from './schema';

const text = (value: unknown, fallback = '') => (value == null || value === '' ? fallback : String(value));

export const clientEntity: EntityDef<typeof labsClients> = {
  key: 'labs.client',
  label: 'client',
  labelPlural: 'Clients',
  table: labsClients,
  readPermission: P.clientsRead,
  writePermission: P.clientsWrite,
  archiveGuard: async (s, row) => {
    const id = String(row.id);
    const assets = await s.db.$count(labsAssets, and(s.where(labsAssets), eq(labsAssets.clientId, id)));
    if (assets) return `This client still has ${assets} asset${assets === 1 ? '' : 's'} in the estate. Hand them over or remove them first.`;
    const active = await s.db.$count(labsEngagements, and(s.where(labsEngagements), eq(labsEngagements.clientId, id), eq(labsEngagements.status, 'active')));
    return active ? 'This client still has an active engagement. End it first.' : null;
  },
  titleOf: (row) => text(row.name, 'Client'),
  listColumns: [
    { key: 'name', label: 'Client' },
    { key: 'kind', label: 'Kind' },
    { key: 'status', label: 'Status' },
    { key: 'owner', label: 'Owner' },
    { key: 'backup', label: 'Backup' },
    { key: 'lastContactOn', label: 'Last contact', format: 'date' },
  ],
  searchColumns: ['name', 'owner', 'backup', 'website'],
};

export const contactEntity: EntityDef<typeof labsContacts> = {
  key: 'labs.contact',
  label: 'contact',
  labelPlural: 'Client contacts',
  table: labsContacts,
  readPermission: P.clientsRead,
  writePermission: P.clientsWrite,
  logHiddenFields: ['email', 'phone'],
  immutableFields: ['clientId'],
  titleOf: (row) => text(row.name, 'Contact'),
  listColumns: [
    { key: 'name', label: 'Name' },
    { key: 'role', label: 'Role' },
    { key: 'email', label: 'Email' },
    { key: 'isPrimary', label: 'Primary', format: 'boolean' },
    { key: 'endsOn', label: 'Term ends', format: 'date' },
  ],
  searchColumns: ['name', 'role', 'email'],
};

export const noteEntity: EntityDef<typeof labsNotes> = {
  key: 'labs.note',
  label: 'timeline entry',
  labelPlural: 'Client timeline',
  table: labsNotes,
  readPermission: P.clientsRead,
  writePermission: P.clientsWrite,
  immutableFields: ['clientId'],
  titleOf: (row) => `${text(row.kind, 'note')}: ${text(row.body).slice(0, 60)}`,
  listColumns: [
    { key: 'kind', label: 'Kind' },
    { key: 'body', label: 'Text' },
    { key: 'authorName', label: 'By' },
    { key: 'createdAt', label: 'When', format: 'datetime' },
  ],
  searchColumns: ['body', 'authorName'],
};

export const engagementEntity: EntityDef<typeof labsEngagements> = {
  key: 'labs.engagement',
  label: 'engagement',
  labelPlural: 'Engagements',
  table: labsEngagements,
  readPermission: P.moneyRead,
  writePermission: P.moneyWrite,
  immutableFields: ['clientId'],
  archiveGuard: async (_s, row) => (row.status === 'active' ? 'This engagement is active. End it first.' : null),
  titleOf: (row) => text(row.name, 'Engagement'),
  listColumns: [
    { key: 'name', label: 'Engagement' },
    { key: 'kind', label: 'Kind' },
    { key: 'status', label: 'Status' },
    { key: 'oneTimeCents', label: 'One-time', format: 'money' },
    { key: 'recurringCents', label: 'Recurring', format: 'money' },
    { key: 'interval', label: 'Every' },
    { key: 'renewsOn', label: 'Renews', format: 'date' },
  ],
  searchColumns: ['name'],
};

export const vaultRefEntity: EntityDef<typeof labsVaultRefs> = {
  key: 'labs.vault_ref',
  label: 'Dashlane reference',
  labelPlural: 'Dashlane references',
  table: labsVaultRefs,
  readPermission: P.estateRead,
  writePermission: P.estateWrite,
  archiveGuard: async (s, row) => {
    const used = await s.db.$count(labsAssets, and(s.where(labsAssets), eq(labsAssets.vaultRefId, String(row.id))));
    return used ? `${used} asset${used === 1 ? '' : 's'} still point at this Dashlane item. Change ${used === 1 ? 'it' : 'them'} first.` : null;
  },
  titleOf: (row) => text(row.label, 'Dashlane reference'),
  listColumns: [
    { key: 'label', label: 'What it opens' },
    { key: 'dashlaneItem', label: 'Dashlane item' },
    { key: 'dashlaneCollection', label: 'Collection' },
    { key: 'heldBy', label: 'Held by' },
    { key: 'lastRotatedOn', label: 'Last rotated', format: 'date' },
  ],
  searchColumns: ['label', 'dashlaneItem', 'dashlaneCollection', 'sharedWith'],
};

export const assetEntity: EntityDef<typeof labsAssets> = {
  key: 'labs.asset',
  label: 'asset',
  labelPlural: 'Estate (sites, domains, accounts)',
  table: labsAssets,
  readPermission: P.estateRead,
  writePermission: P.estateWrite,
  archiveGuard: async (s, row) => {
    const monitors = await s.db.$count(labsMonitors, and(s.where(labsMonitors), eq(labsMonitors.assetId, String(row.id))));
    return monitors ? `This asset still has ${monitors} monitor${monitors === 1 ? '' : 's'}. Remove ${monitors === 1 ? 'it' : 'them'} first.` : null;
  },
  titleOf: (row) => text(row.name, 'Asset'),
  listColumns: [
    { key: 'name', label: 'Asset' },
    { key: 'kind', label: 'Kind' },
    { key: 'provider', label: 'Provider' },
    { key: 'accountOwner', label: 'Account' },
    { key: 'renewsOn', label: 'Renews', format: 'date' },
    { key: 'costCents', label: 'Cost', format: 'money' },
  ],
  searchColumns: ['name', 'hostname', 'provider'],
};

export const monitorEntity: EntityDef<typeof labsMonitors> = {
  key: 'labs.monitor',
  label: 'monitor',
  labelPlural: 'Monitors',
  table: labsMonitors,
  readPermission: P.estateRead,
  writePermission: P.estateWrite,
  immutableFields: ['assetId', 'clientId', 'kind'],
  titleOf: (row) => `${text(row.kind)} ${text(row.target)}`,
  listColumns: [
    { key: 'kind', label: 'Check' },
    { key: 'target', label: 'Target' },
    { key: 'state', label: 'State' },
    { key: 'detail', label: 'Detail' },
    { key: 'expiresOn', label: 'Expires', format: 'date' },
    { key: 'enabled', label: 'On', format: 'boolean' },
  ],
  searchColumns: ['target', 'detail'],
};

export const incidentEntity: EntityDef<typeof labsIncidents> = {
  key: 'labs.incident',
  label: 'incident',
  labelPlural: 'Monitor incidents',
  table: labsIncidents,
  readPermission: P.estateRead,
  writePermission: P.estateWrite,
  immutableFields: ['monitorId', 'clientId', 'startedAt'],
  titleOf: (row) => `down ${row.startedAt instanceof Date ? row.startedAt.toISOString().slice(0, 16).replace('T', ' ') : text(row.startedAt)}`,
  listColumns: [
    { key: 'startedAt', label: 'Down from', format: 'datetime' },
    { key: 'endedAt', label: 'Back up', format: 'datetime' },
    { key: 'detail', label: 'Detail' },
  ],
  searchColumns: ['detail'],
};

export const sweepEntity: EntityDef<typeof labsSweeps> = {
  key: 'labs.sweep',
  label: 'monitor run',
  labelPlural: 'Monitor runs',
  table: labsSweeps,
  readPermission: P.estateRead,
  writePermission: P.estateWrite,
  logHiddenFields: ['results'],
  titleOf: (row) => `${text(row.checked, '0')} checked, ${text(row.changed, '0')} changed`,
  listColumns: [
    { key: 'ranAt', label: 'Ran', format: 'datetime' },
    { key: 'checked', label: 'Checked' },
    { key: 'down', label: 'Down' },
    { key: 'warn', label: 'Warnings' },
    { key: 'changed', label: 'Changed' },
    { key: 'durationMs', label: 'Took (ms)' },
  ],
  searchColumns: [],
};

export const invoiceEntity: EntityDef<typeof labsInvoices> = {
  key: 'labs.invoice',
  label: 'invoice',
  labelPlural: 'Invoices',
  table: labsInvoices,
  readPermission: P.moneyRead,
  writePermission: P.moneyWrite,
  immutableFields: ['number', 'clientId', 'engagementId', 'period'],
  archiveGuard: async (s, row) => {
    if (row.status === 'paid') return 'A paid invoice is a money record and stays.';
    return null;
  },
  restoreGuard: async (s, row) => {
    if (!row.engagementId || !row.period) return null;
    const taken = await s.db.$count(labsInvoices, and(s.where(labsInvoices), eq(labsInvoices.engagementId, String(row.engagementId)), eq(labsInvoices.period, String(row.period)), ne(labsInvoices.id, String(row.id))));
    return taken ? 'Another invoice already bills this plan for that month.' : null;
  },
  titleOf: (row) => text(row.number, 'Invoice'),
  listColumns: [
    { key: 'number', label: 'Invoice' },
    { key: 'description', label: 'For' },
    { key: 'amountCents', label: 'Amount', format: 'money' },
    { key: 'status', label: 'Status' },
    { key: 'dueOn', label: 'Due', format: 'date' },
    { key: 'paidOn', label: 'Paid', format: 'date' },
  ],
  searchColumns: ['number', 'description', 'externalRef'],
};

/** Parents before children: the sandbox reset deletes in reverse and seeds in this order. */
export const ENTITIES = [clientEntity, contactEntity, noteEntity, engagementEntity, vaultRefEntity, assetEntity, monitorEntity, incidentEntity, sweepEntity, invoiceEntity] as const;
