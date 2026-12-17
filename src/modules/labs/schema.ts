/**
 * SAI Labs' tables. Every table is a tenantTable() (business + live/test columns and row-level
 * security); links between them use sameTenant().
 *
 * THE ONE HARD RULE: no table here holds a password, API key, token or any other secret. Logins
 * live in SAI's Dashlane; `labs_vault_refs` says WHERE (the Dashlane item and its collection),
 * never what. Every text a person types into this module also passes the secret blocker
 * (secrets.ts) before it is saved, because the activity log can never be edited afterwards.
 *
 * Money is integer cents. Days without a time are date columns ('YYYY-MM-DD').
 */
import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sameTenant, tenantTable } from '@/core/db/tenant-table';
import type {
  AccountOwner,
  AssetKind,
  ClientKind,
  ClientStatus,
  EngagementKind,
  EngagementStatus,
  HeldBy,
  Interval,
  InvoiceStatus,
  MonitorConfig,
  MonitorKind,
  MonitorState,
  NoteKind,
  SweepResult,
} from './types';

/** A client: an outside business, a student org, a startup, or one of SAI's own businesses. */
export const labsClients = tenantTable(
  'labs_clients',
  {
    name: text('name').notNull(),
    kind: text('kind').$type<ClientKind>().notNull().default('business'),
    status: text('status').$type<ClientStatus>().notNull().default('prospect'),
    /** The team member who answers for this client, and the one who covers for them. */
    owner: text('owner'),
    backup: text('backup'),
    website: text('website'),
    startedOn: date('started_on'),
    /** Last call, meeting or email with them (kept up to date by the timeline). */
    lastContactOn: date('last_contact_on'),
    /** The client's README: how their setup works, its quirks, what the next person must know. */
    readme: text('readme'),
  },
  (t) => [index('labs_clients_status_idx').on(t.businessId, t.environment, t.status)],
);

/** A person at a client. Student org officers change every year: `endsOn` is when their term ends. */
export const labsContacts = tenantTable(
  'labs_contacts',
  {
    clientId: uuid('client_id').notNull(),
    name: text('name').notNull(),
    role: text('role'),
    email: text('email'),
    phone: text('phone'),
    isPrimary: boolean('is_primary').notNull().default(false),
    isBilling: boolean('is_billing').notNull().default(false),
    endsOn: date('ends_on'),
  },
  (t) => [sameTenant('labs_contacts_client_fk', t, t.clientId, labsClients), index('labs_contacts_client_idx').on(t.businessId, t.environment, t.clientId)],
);

/** A note, call, meeting or email on a client's timeline. */
export const labsNotes = tenantTable(
  'labs_notes',
  {
    clientId: uuid('client_id').notNull(),
    kind: text('kind').$type<NoteKind>().notNull().default('note'),
    body: text('body').notNull(),
    authorName: text('author_name').notNull(),
  },
  (t) => [sameTenant('labs_notes_client_fk', t, t.clientId, labsClients), index('labs_notes_client_idx').on(t.businessId, t.environment, t.clientId)],
);

/**
 * What a client buys from us: a site build and its care plan, a consulting package, hourly work,
 * a retainer, or a software licence. One-time price and/or a recurring price.
 */
export const labsEngagements = tenantTable(
  'labs_engagements',
  {
    clientId: uuid('client_id').notNull(),
    kind: text('kind').$type<EngagementKind>().notNull(),
    name: text('name').notNull(),
    status: text('status').$type<EngagementStatus>().notNull().default('active'),
    startedOn: date('started_on'),
    endsOn: date('ends_on'),
    /** Yearly plans are invoiced in the month of this day. */
    renewsOn: date('renews_on'),
    oneTimeCents: integer('one_time_cents').notNull().default(0),
    recurringCents: integer('recurring_cents').notNull().default(0),
    interval: text('interval').$type<Interval>(),
    /** Care plans and retainers: hours of work included each month. */
    includedHours: integer('included_hours'),
    hourlyRateCents: integer('hourly_rate_cents'),
  },
  (t) => [sameTenant('labs_engagements_client_fk', t, t.clientId, labsClients), index('labs_engagements_client_idx').on(t.businessId, t.environment, t.clientId)],
);

/**
 * Where a login lives in Dashlane. NEVER the login itself: there is deliberately no column that
 * could hold a password or key.
 */
export const labsVaultRefs = tenantTable(
  'labs_vault_refs',
  {
    /** Null: one of SAI's own accounts (the registrar account we resell from, for example). */
    clientId: uuid('client_id'),
    /** What it opens, in words: "Vercel team (owner)". */
    label: text('label').notNull(),
    /** The item's title exactly as it appears in Dashlane. */
    dashlaneItem: text('dashlane_item').notNull(),
    /** The Dashlane collection or sharing group it is in. */
    dashlaneCollection: text('dashlane_collection'),
    heldBy: text('held_by').$type<HeldBy>().notNull().default('sai'),
    /** Who on the team it is shared with in Dashlane, as names (for offboarding). */
    sharedWith: text('shared_with'),
    owner: text('owner'),
    rotateEveryDays: integer('rotate_every_days'),
    lastRotatedOn: date('last_rotated_on'),
  },
  (t) => [sameTenant('labs_vault_refs_client_fk', t, t.clientId, labsClients), index('labs_vault_refs_client_idx').on(t.businessId, t.environment, t.clientId)],
);

/**
 * Something we built or manage: a site, domain, DNS zone, email tenant, hosting account, repo,
 * app or other account. Related assets are found by their domain (a site on www.example.com and
 * the domain example.com belong together), so no asset points at another.
 */
export const labsAssets = tenantTable(
  'labs_assets',
  {
    clientId: uuid('client_id').notNull(),
    kind: text('kind').$type<AssetKind>().notNull(),
    /** What people call it: the domain, the hostname, "Marketing site", "acme/website". */
    name: text('name').notNull(),
    /** The hostname or domain it answers on, when it has one ("www.example.com"). */
    hostname: text('hostname'),
    provider: text('provider'),
    /** Whose account it is in: theirs (we have access) or ours (we pay and they reimburse). */
    accountOwner: text('account_owner').$type<AccountOwner>().notNull().default('client'),
    /** The provider's dashboard or the repo: a plain link, never one with a token in it. */
    url: text('url'),
    vaultRefId: uuid('vault_ref_id'),
    renewsOn: date('renews_on'),
    /** What it costs SAI (only when the account is ours). */
    costCents: integer('cost_cents').notNull().default(0),
    costInterval: text('cost_interval').$type<Interval>(),
    owner: text('owner'),
    notes: text('notes'),
  },
  (t) => [
    sameTenant('labs_assets_client_fk', t, t.clientId, labsClients),
    sameTenant('labs_assets_vault_ref_fk', t, t.vaultRefId, labsVaultRefs),
    index('labs_assets_client_idx').on(t.businessId, t.environment, t.clientId),
    index('labs_assets_provider_idx').on(t.businessId, t.environment, t.provider),
  ],
);

/**
 * A live check on an asset, run every 15 minutes in Live: the site answers, its certificate,
 * DNS records, email security records, domain expiry. Only CHANGES are written (state, detail,
 * expiry), plus `checkedOn` once a day, so the activity log is not flooded.
 */
export const labsMonitors = tenantTable(
  'labs_monitors',
  {
    assetId: uuid('asset_id').notNull(),
    /** Copied from the asset, so Today and the board need no join to say whose it is. */
    clientId: uuid('client_id').notNull(),
    kind: text('kind').$type<MonitorKind>().notNull(),
    /** A hostname ("www.example.com") or, for the site check, an https address. */
    target: text('target').notNull(),
    config: jsonb('config').$type<MonitorConfig>().notNull().default({}),
    enabled: boolean('enabled').notNull().default(true),
    state: text('state').$type<MonitorState>().notNull().default('unknown'),
    detail: text('detail'),
    /** Failed checks in a row. Down only after a few, so one blip is not an incident. */
    failures: integer('failures').notNull().default(0),
    /** The certificate's or the domain's expiry, for those checks. */
    expiresOn: date('expires_on'),
    lastChangeAt: timestamp('last_change_at', { withTimezone: true }),
    checkedOn: date('checked_on'),
  },
  (t) => [
    sameTenant('labs_monitors_asset_fk', t, t.assetId, labsAssets),
    sameTenant('labs_monitors_client_fk', t, t.clientId, labsClients),
    index('labs_monitors_asset_idx').on(t.businessId, t.environment, t.assetId),
    index('labs_monitors_state_idx').on(t.businessId, t.environment, t.state),
  ],
);

/** A monitor was down from startedAt to endedAt (null while still down). */
export const labsIncidents = tenantTable(
  'labs_incidents',
  {
    monitorId: uuid('monitor_id').notNull(),
    clientId: uuid('client_id').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    detail: text('detail'),
  },
  (t) => [
    sameTenant('labs_incidents_monitor_fk', t, t.monitorId, labsMonitors),
    sameTenant('labs_incidents_client_fk', t, t.clientId, labsClients),
    index('labs_incidents_monitor_idx').on(t.businessId, t.environment, t.monitorId, t.startedAt),
  ],
);

/**
 * One run of the monitors, written when something changed or at least once an hour: shows the
 * scheduler is alive, and keeps response times for the board's sparklines.
 */
export const labsSweeps = tenantTable(
  'labs_sweeps',
  {
    ranAt: timestamp('ran_at', { withTimezone: true }).notNull(),
    checked: integer('checked').notNull().default(0),
    up: integer('up').notNull().default(0),
    warn: integer('warn').notNull().default(0),
    down: integer('down').notNull().default(0),
    changed: integer('changed').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    results: jsonb('results').$type<SweepResult[]>().notNull().default([]),
  },
  (t) => [index('labs_sweeps_ran_idx').on(t.businessId, t.environment, t.ranAt)],
);

/**
 * An invoice we sent (from wherever invoices are made; `externalRef` says where). The console
 * records them: it does not take card payments for Labs.
 */
export const labsInvoices = tenantTable(
  'labs_invoices',
  {
    number: text('number').notNull(),
    clientId: uuid('client_id').notNull(),
    /** The recurring plan it bills, with the month ('2026-12') it bills for. */
    engagementId: uuid('engagement_id'),
    period: text('period'),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    status: text('status').$type<InvoiceStatus>().notNull().default('draft'),
    issuedOn: date('issued_on'),
    dueOn: date('due_on'),
    paidOn: date('paid_on'),
    paidCents: integer('paid_cents').notNull().default(0),
    externalRef: text('external_ref'),
  },
  (t) => [
    uniqueIndex('labs_invoices_number').on(t.businessId, t.environment, t.number),
    // One invoice per plan per month; archive a voided one to draft that month again.
    uniqueIndex('labs_invoices_period').on(t.businessId, t.environment, t.engagementId, t.period).where(sql`archived_at is null`),
    sameTenant('labs_invoices_client_fk', t, t.clientId, labsClients),
    sameTenant('labs_invoices_engagement_fk', t, t.engagementId, labsEngagements),
    index('labs_invoices_client_idx').on(t.businessId, t.environment, t.clientId),
  ],
);
