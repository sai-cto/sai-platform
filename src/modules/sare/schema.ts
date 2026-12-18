/**
 * SA Real Estate tables. Every table is a tenantTable() (business + live/test columns and row-level
 * security); links between them use sameTenant(). docs/real-estate/SPEC.md maps each column to the
 * AppFolio report it comes from.
 *
 * `afKey` is a stable key built from the AppFolio export row a record was imported from (null for
 * rows made here). It is unique per business and mode, which is what makes the importer safe to run
 * again. Money is integer cents. Dates without a time are date columns ('YYYY-MM-DD').
 */
import { boolean, date, index, integer, numeric, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sameTenant, tenantTable } from '@/core/db/tenant-table';

/** A unique AppFolio key per business and mode (nulls do not collide). */
const afUnique = (name: string, t: { businessId: never; environment: never; afKey: never }) =>
  uniqueIndex(`${name}_af_key`).on(t.businessId, t.environment, t.afKey);

export type PropertyKind = 'residential' | 'commercial';

export const sareProperties = tenantTable(
  'sare_properties',
  {
    afKey: text('af_key'),
    name: text('name').notNull(),
    kind: text('kind').$type<PropertyKind>().notNull().default('residential'),
    address: text('address'),
  },
  (t) => [afUnique('sare_properties', t)],
);

export const sareUnits = tenantTable(
  'sare_units',
  {
    afKey: text('af_key'),
    propertyId: uuid('property_id').notNull(),
    name: text('name').notNull(),
    unitType: text('unit_type'),
    bedrooms: integer('bedrooms'),
    bathrooms: numeric('bathrooms', { precision: 3, scale: 1 }),
    sqft: integer('sqft'),
    marketRentCents: integer('market_rent_cents'),
    defaultDepositCents: integer('default_deposit_cents'),
    isRevenue: boolean('is_revenue').notNull().default(true),
    rentReady: boolean('rent_ready'),
    notes: text('notes'),
  },
  (t) => [
    afUnique('sare_units', t),
    sameTenant('sare_units_property_fk', t, t.propertyId, sareProperties),
    index('sare_units_property_idx').on(t.businessId, t.environment, t.propertyId),
  ],
);

export const sarePeople = tenantTable(
  'sare_people',
  {
    afKey: text('af_key'),
    firstName: text('first_name').notNull().default(''),
    lastName: text('last_name').notNull().default(''),
    email: text('email'),
    phone: text('phone'),
  },
  (t) => [afUnique('sare_people', t), index('sare_people_name_idx').on(t.businessId, t.environment, t.lastName)],
);

export type LeaseStatus = 'future' | 'current' | 'notice' | 'past';
export type LeaseSigning = 'signed' | 'out_for_signing' | 'on_file';

/** AppFolio's "occupancy": one lease on one unit, with its residents and co-signers. */
export const sareLeases = tenantTable(
  'sare_leases',
  {
    afKey: text('af_key'),
    unitId: uuid('unit_id').notNull(),
    status: text('status').$type<LeaseStatus>().notNull(),
    /** "2026-27": the June-to-May year the lease starts in. */
    leaseYear: text('lease_year'),
    startDate: date('start_date'),
    endDate: date('end_date'),
    moveIn: date('move_in'),
    moveOut: date('move_out'),
    rentCents: integer('rent_cents').notNull().default(0),
    depositCents: integer('deposit_cents').notNull().default(0),
    /** The lease document: countersigned, out for signing, or on file with no signing dates. Null = no lease document yet. */
    signing: text('signing').$type<LeaseSigning>(),
    countersignedOn: date('countersigned_on'),
    /** AppFolio still lists people on this lease as current although it ended (never closed out there). */
    afStillCurrent: boolean('af_still_current').notNull().default(false),
    /** An AppFolio lease the console has taken over: the first month it bills ('YYYY-MM'). See switchover.ts. */
    billedHereFrom: text('billed_here_from'),
    /** While on notice: the last day it had before, 'none' without one, or null when not known. */
    endBeforeNotice: text('end_before_notice'),
    notes: text('notes'),
  },
  (t) => [
    afUnique('sare_leases', t),
    sameTenant('sare_leases_unit_fk', t, t.unitId, sareUnits),
    index('sare_leases_unit_idx').on(t.businessId, t.environment, t.unitId),
    index('sare_leases_status_idx').on(t.businessId, t.environment, t.status),
  ],
);

export type PartyRole = 'resident' | 'cosigner' | 'occupant';

export const sareLeaseParties = tenantTable(
  'sare_lease_parties',
  {
    afKey: text('af_key'),
    leaseId: uuid('lease_id').notNull(),
    personId: uuid('person_id').notNull(),
    role: text('role').$type<PartyRole>().notNull(),
    /** Holds the rent in AppFolio (the "financially responsible" tenant with the rent on it). */
    isPrimary: boolean('is_primary').notNull().default(false),
    /** A roommate's share of the rent, when roommates split it (empty after import). */
    rentShareCents: integer('rent_share_cents'),
    /** The resident this co-signer guarantees, when known. */
    cosignsForId: uuid('cosigns_for_id'),
    /** This person's own status in AppFolio (a roommate can leave early; some were never closed out). */
    afStatus: text('af_status').$type<LeaseStatus>(),
  },
  (t) => [
    afUnique('sare_lease_parties', t),
    sameTenant('sare_lease_parties_lease_fk', t, t.leaseId, sareLeases),
    sameTenant('sare_lease_parties_person_fk', t, t.personId, sarePeople),
    sameTenant('sare_lease_parties_cosigns_fk', t, t.cosignsForId, sarePeople),
    index('sare_lease_parties_lease_idx').on(t.businessId, t.environment, t.leaseId),
    index('sare_lease_parties_person_idx').on(t.businessId, t.environment, t.personId),
  ],
);

export type LedgerKind = 'charge' | 'payment';

export const sareLedgerEntries = tenantTable(
  'sare_ledger_entries',
  {
    afKey: text('af_key'),
    leaseId: uuid('lease_id'),
    unitId: uuid('unit_id'),
    /** The person charged, or who paid, when the name matches someone on the lease. */
    personId: uuid('person_id'),
    day: date('day').notNull(),
    kind: text('kind').$type<LedgerKind>().notNull(),
    account: text('account'),
    description: text('description'),
    /** Charges: the amount charged. Payments: the amount received. */
    amountCents: integer('amount_cents').notNull(),
    /** Charges only: how much of it has been paid. */
    paidCents: integer('paid_cents'),
    paymentType: text('payment_type'),
    reference: text('reference'),
    /** Who the charge was to / who paid, as AppFolio shows it. */
    party: text('party'),
    /**
     * Lines the monthly billing posted: what was billed, e.g. "rent:<lease>:2027-01:<person>". Unique,
     * archived lines included, so a run never posts the same charge twice, nor one a manager voided.
     */
    billingKey: text('billing_key'),
    /**
     * A payment AppFolio took after the console started billing the lease: true = it pays what was
     * charged here, false = it paid an older AppFolio charge, null = nobody has said yet.
     */
    countsHere: boolean('counts_here'),
  },
  (t) => [
    afUnique('sare_ledger_entries', t),
    uniqueIndex('sare_ledger_entries_billing_key').on(t.businessId, t.environment, t.billingKey),
    sameTenant('sare_ledger_entries_lease_fk', t, t.leaseId, sareLeases),
    sameTenant('sare_ledger_entries_unit_fk', t, t.unitId, sareUnits),
    sameTenant('sare_ledger_entries_person_fk', t, t.personId, sarePeople),
    index('sare_ledger_entries_lease_idx').on(t.businessId, t.environment, t.leaseId, t.day),
    index('sare_ledger_entries_unit_idx').on(t.businessId, t.environment, t.unitId, t.day),
  ],
);

/**
 * A charge (or, negative, a credit) a lease pays every month on top of the rent, posted by the
 * monthly billing on the 1st: a commercial tenant's CAM charge, the eHub's rent credit, parking.
 */
export const sareRecurringCharges = tenantTable(
  'sare_recurring_charges',
  {
    leaseId: uuid('lease_id').notNull(),
    account: text('account').notNull(),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    /** First and last month it is charged ('YYYY-MM'); no last month = while the lease lasts. */
    fromMonth: text('from_month').notNull(),
    toMonth: text('to_month'),
  },
  (t) => [
    sameTenant('sare_recurring_charges_lease_fk', t, t.leaseId, sareLeases),
    index('sare_recurring_charges_lease_idx').on(t.businessId, t.environment, t.leaseId),
  ],
);

export const sareVendors = tenantTable(
  'sare_vendors',
  {
    afKey: text('af_key'),
    company: text('company').notNull(),
    contactName: text('contact_name'),
    trade: text('trade'),
    phone: text('phone'),
    email: text('email'),
    insuranceExpires: date('insurance_expires'),
    doNotUse: boolean('do_not_use').notNull().default(false),
  },
  (t) => [afUnique('sare_vendors', t)],
);

export type WorkOrderStatus = 'new' | 'assigned' | 'scheduled' | 'waiting' | 'work_done' | 'completed' | 'canceled';
export type WorkOrderType = 'resident' | 'internal' | 'unit_turn';
export type WorkOrderPriority = 'urgent' | 'normal' | 'low';
export type EntryPermission = 'anytime' | 'call_first';

export const sareWorkOrders = tenantTable(
  'sare_work_orders',
  {
    afKey: text('af_key'),
    number: text('number'),
    propertyId: uuid('property_id'),
    unitId: uuid('unit_id'),
    type: text('type').$type<WorkOrderType>().notNull().default('resident'),
    priority: text('priority').$type<WorkOrderPriority>().notNull().default('normal'),
    status: text('status').$type<WorkOrderStatus>().notNull().default('new'),
    description: text('description').notNull(),
    vendorId: uuid('vendor_id'),
    assignee: text('assignee'),
    requestedBy: text('requested_by'),
    requestedAt: timestamp('requested_at', { withTimezone: true }),
    scheduledOn: date('scheduled_on'),
    completedOn: date('completed_on'),
    amountCents: integer('amount_cents'),
    statusNotes: text('status_notes'),
    // Set when a resident sent it from the portal (portal/maintenance.ts).
    /** The resident who sent it: the only one who sees it there, unless they share it. */
    residentId: uuid('resident_id'),
    leaseId: uuid('lease_id'),
    category: text('category'),
    entryPermission: text('entry_permission').$type<EntryPermission>(),
    entryNotes: text('entry_notes'),
    /** The resident chose to let the others on the lease follow it. */
    sharedWithLease: boolean('shared_with_lease').notNull().default(false),
  },
  (t) => [
    afUnique('sare_work_orders', t),
    sameTenant('sare_work_orders_resident_fk', t, t.residentId, sarePeople),
    sameTenant('sare_work_orders_lease_fk', t, t.leaseId, sareLeases),
    sameTenant('sare_work_orders_property_fk', t, t.propertyId, sareProperties),
    sameTenant('sare_work_orders_unit_fk', t, t.unitId, sareUnits),
    sameTenant('sare_work_orders_vendor_fk', t, t.vendorId, sareVendors),
    // One work order per number (two people creating at once cannot both take the next number).
    uniqueIndex('sare_work_orders_number').on(t.businessId, t.environment, t.number),
    index('sare_work_orders_status_idx').on(t.businessId, t.environment, t.status),
    index('sare_work_orders_unit_idx').on(t.businessId, t.environment, t.unitId),
    index('sare_work_orders_resident_idx').on(t.businessId, t.environment, t.residentId),
  ],
);

export type ApplicationStatus = 'new' | 'in_review' | 'decision_pending' | 'approved' | 'denied' | 'canceled' | 'converting' | 'converted';

export const sareApplications = tenantTable(
  'sare_applications',
  {
    afKey: text('af_key'),
    applicant: text('applicant').notNull(),
    /** Set when this application is a co-signer's ("Co-signer for …"). */
    cosignerFor: text('cosigner_for'),
    unitId: uuid('unit_id'),
    unitWanted: text('unit_wanted'),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    desiredMoveIn: date('desired_move_in'),
    leaseStart: date('lease_start'),
    status: text('status').$type<ApplicationStatus>().notNull().default('new'),
    source: text('source'),
    /** Roommates applying together share AppFolio's Rental Application Group ID. */
    groupRef: text('group_ref'),
  },
  (t) => [
    afUnique('sare_applications', t),
    sameTenant('sare_applications_unit_fk', t, t.unitId, sareUnits),
    index('sare_applications_status_idx').on(t.businessId, t.environment, t.status),
  ],
);

export const sareShowings = tenantTable(
  'sare_showings',
  {
    afKey: text('af_key'),
    prospect: text('prospect').notNull(),
    unitId: uuid('unit_id'),
    unitText: text('unit_text'),
    at: timestamp('at', { withTimezone: true }),
    status: text('status').notNull(),
    source: text('source'),
    assignee: text('assignee'),
  },
  (t) => [afUnique('sare_showings', t), sameTenant('sare_showings_unit_fk', t, t.unitId, sareUnits)],
);

export const sareInspections = tenantTable(
  'sare_inspections',
  {
    afKey: text('af_key'),
    unitId: uuid('unit_id'),
    name: text('name').notNull(),
    status: text('status').notNull(),
    day: date('day'),
    doneOn: date('done_on'),
  },
  (t) => [afUnique('sare_inspections', t), sameTenant('sare_inspections_unit_fk', t, t.unitId, sareUnits)],
);

export const sareUnitTurns = tenantTable(
  'sare_unit_turns',
  {
    afKey: text('af_key'),
    unitId: uuid('unit_id').notNull(),
    moveOutDate: date('move_out_date'),
    turnEndDate: date('turn_end_date'),
    moveInDate: date('move_in_date'),
    targetDays: integer('target_days'),
    totalDays: integer('total_days'),
    billedCents: integer('billed_cents'),
  },
  (t) => [afUnique('sare_unit_turns', t), sameTenant('sare_unit_turns_unit_fk', t, t.unitId, sareUnits)],
);

/** A deduction from a lease's deposit, recorded at move-out. Nothing is charged or refunded. */
export const sareDepositDeductions = tenantTable(
  'sare_deposit_deductions',
  {
    leaseId: uuid('lease_id').notNull(),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
  },
  (t) => [sameTenant('sare_deposit_deductions_lease_fk', t, t.leaseId, sareLeases)],
);
