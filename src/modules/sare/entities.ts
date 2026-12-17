/**
 * One EntityDef per SA Real Estate table, parents before children. Registering a table here puts it
 * in the Data tab, in test-mode resets and in the automatic isolation and audit tests, and gives
 * every change to it an entry in the activity log.
 */
import type { EntityDef } from '@/core/modules/contract';
import { P } from './permissions';
import { PORTAL_ENTITIES } from './portal/entities';
import {
  sareApplications,
  sareDepositDeductions,
  sareInspections,
  sareLeaseParties,
  sareLeases,
  sareLedgerEntries,
  sarePeople,
  sareProperties,
  sareRecurringCharges,
  sareShowings,
  sareUnits,
  sareUnitTurns,
  sareVendors,
  sareWorkOrders,
} from './schema';

const text = (value: unknown, fallback: string) => (value == null || value === '' ? fallback : String(value));

export const propertyEntity: EntityDef<typeof sareProperties> = {
  key: 'sare.property',
  label: 'property',
  labelPlural: 'Properties',
  table: sareProperties,
  readPermission: P.propertiesRead,
  writePermission: P.recordsWrite,
  titleOf: (row) => text(row.name, 'Property'),
  listColumns: [
    { key: 'name', label: 'Name' },
    { key: 'kind', label: 'Kind' },
    { key: 'address', label: 'Address' },
  ],
  searchColumns: ['name', 'address'],
};

export const unitEntity: EntityDef<typeof sareUnits> = {
  key: 'sare.unit',
  label: 'unit',
  labelPlural: 'Units',
  table: sareUnits,
  readPermission: P.propertiesRead,
  writePermission: P.recordsWrite,
  titleOf: (row) => text(row.name, 'Unit'),
  listColumns: [
    { key: 'name', label: 'Unit' },
    { key: 'unitType', label: 'Type' },
    { key: 'bedrooms', label: 'Bedrooms' },
    { key: 'marketRentCents', label: 'Market rent', format: 'money' },
  ],
  searchColumns: ['name', 'unitType'],
};

export const personEntity: EntityDef<typeof sarePeople> = {
  key: 'sare.person',
  label: 'person',
  labelPlural: 'Residents and co-signers',
  table: sarePeople,
  readPermission: P.propertiesRead,
  writePermission: P.recordsWrite,
  titleOf: (row) => text(`${row.firstName ?? ''} ${row.lastName ?? ''}`.trim(), 'Person'),
  listColumns: [
    { key: 'lastName', label: 'Last name' },
    { key: 'firstName', label: 'First name' },
    { key: 'email', label: 'Email' },
  ],
  searchColumns: ['firstName', 'lastName', 'email', 'phone'],
};

export const leaseEntity: EntityDef<typeof sareLeases> = {
  key: 'sare.lease',
  label: 'lease',
  labelPlural: 'Leases',
  table: sareLeases,
  readPermission: P.propertiesRead,
  writePermission: P.recordsWrite,
  titleOf: (row) => `Lease ${text(row.leaseYear, '')} ${text(row.startDate, '')}`.trim(),
  listColumns: [
    { key: 'status', label: 'Status' },
    { key: 'leaseYear', label: 'Lease year' },
    { key: 'startDate', label: 'Start', format: 'date' },
    { key: 'endDate', label: 'End', format: 'date' },
  ],
  searchColumns: ['leaseYear', 'status'],
};

export const leasePartyEntity: EntityDef<typeof sareLeaseParties> = {
  key: 'sare.lease_party',
  label: 'person on a lease',
  labelPlural: 'People on leases',
  table: sareLeaseParties,
  readPermission: P.propertiesRead,
  writePermission: P.recordsWrite,
  titleOf: (row) => text(row.role, 'Party'),
  listColumns: [
    { key: 'role', label: 'Role' },
    { key: 'isPrimary', label: 'Holds the rent', format: 'boolean' },
  ],
  searchColumns: ['role'],
};

/** Why a ledger line cannot be voided, or null when it can. */
export function ledgerLineLocked(row: Record<string, unknown>): string | null {
  if (!row.billingKey) return 'Only lines posted in the console can be voided; this one came from AppFolio.';
  if (row.kind !== 'charge') return 'Only charges can be voided. Refund or reverse a payment instead.';
  if (Number(row.paidCents ?? 0) !== 0) return 'Part of this charge has been paid, so it cannot be voided. Add a credit instead.';
  return null;
}

export const ledgerEntryEntity: EntityDef<typeof sareLedgerEntries> = {
  key: 'sare.ledger_entry',
  label: 'ledger entry',
  labelPlural: 'Ledger entries',
  table: sareLedgerEntries,
  readPermission: P.moneyRead,
  // Lines are imported from AppFolio or posted by the monthly billing (services/billing.ts).
  writePermission: P.billingWrite,
  // The void rules hold on every path, the Data tab included: only a charge posted in the console
  // with nothing paid against it can be voided, and AppFolio's lines are never archived or restored.
  archiveGuard: async (_s, row) => ledgerLineLocked(row),
  restoreGuard: async (_s, row) => (row.billingKey ? null : 'This line came from AppFolio; the import keeps it as AppFolio has it.'),
  immutableFields: ['billingKey', 'afKey'],
  titleOf: (row) => `${text(row.kind, 'Entry')} ${text(row.day, '')}`.trim(),
  listColumns: [
    { key: 'day', label: 'Date', format: 'date' },
    { key: 'kind', label: 'Kind' },
    { key: 'account', label: 'Account' },
    { key: 'amountCents', label: 'Amount', format: 'money' },
  ],
  searchColumns: ['account', 'description', 'reference'],
};

export const recurringChargeEntity: EntityDef<typeof sareRecurringCharges> = {
  key: 'sare.recurring_charge',
  label: 'recurring charge',
  labelPlural: 'Recurring charges',
  table: sareRecurringCharges,
  readPermission: P.moneyRead,
  writePermission: P.billingWrite,
  titleOf: (row) => text(row.description, 'Recurring charge'),
  listColumns: [
    { key: 'description', label: 'What for' },
    { key: 'account', label: 'Account' },
    { key: 'amountCents', label: 'Each month', format: 'money' },
    { key: 'fromMonth', label: 'From' },
    { key: 'toMonth', label: 'Until' },
  ],
  searchColumns: ['description', 'account'],
};

export const vendorEntity: EntityDef<typeof sareVendors> = {
  key: 'sare.vendor',
  label: 'vendor',
  labelPlural: 'Vendors',
  table: sareVendors,
  readPermission: P.maintenanceRead,
  writePermission: P.maintenanceWrite,
  titleOf: (row) => text(row.company, 'Vendor'),
  listColumns: [
    { key: 'company', label: 'Company' },
    { key: 'trade', label: 'Trade' },
    { key: 'insuranceExpires', label: 'Insurance expires', format: 'date' },
  ],
  searchColumns: ['company', 'contactName', 'trade', 'email'],
};

export const workOrderEntity: EntityDef<typeof sareWorkOrders> = {
  key: 'sare.work_order',
  label: 'work order',
  labelPlural: 'Work orders',
  table: sareWorkOrders,
  readPermission: P.maintenanceRead,
  writePermission: P.maintenanceWrite,
  titleOf: (row) => `Work order ${text(row.number, '')}`.trim(),
  listColumns: [
    { key: 'number', label: 'Number' },
    { key: 'status', label: 'Status' },
    { key: 'priority', label: 'Priority' },
    { key: 'description', label: 'Description' },
  ],
  searchColumns: ['number', 'description', 'assignee'],
};

export const applicationEntity: EntityDef<typeof sareApplications> = {
  key: 'sare.application',
  label: 'application',
  labelPlural: 'Rental applications',
  table: sareApplications,
  readPermission: P.leasingRead,
  writePermission: P.leasingWrite,
  titleOf: (row) => text(row.applicant, 'Application'),
  listColumns: [
    { key: 'applicant', label: 'Applicant' },
    { key: 'status', label: 'Status' },
    { key: 'desiredMoveIn', label: 'Move-in', format: 'date' },
  ],
  searchColumns: ['applicant', 'cosignerFor', 'unitWanted'],
};

export const showingEntity: EntityDef<typeof sareShowings> = {
  key: 'sare.showing',
  label: 'showing',
  labelPlural: 'Showings',
  table: sareShowings,
  readPermission: P.leasingRead,
  writePermission: P.leasingWrite,
  titleOf: (row) => text(row.prospect, 'Showing'),
  listColumns: [
    { key: 'prospect', label: 'Prospect' },
    { key: 'at', label: 'When', format: 'datetime' },
    { key: 'status', label: 'Status' },
  ],
  searchColumns: ['prospect', 'unitText'],
};

export const inspectionEntity: EntityDef<typeof sareInspections> = {
  key: 'sare.inspection',
  label: 'inspection',
  labelPlural: 'Inspections',
  table: sareInspections,
  readPermission: P.maintenanceRead,
  writePermission: P.maintenanceWrite,
  titleOf: (row) => text(row.name, 'Inspection'),
  listColumns: [
    { key: 'name', label: 'Name' },
    { key: 'status', label: 'Status' },
    { key: 'day', label: 'Date', format: 'date' },
  ],
  searchColumns: ['name'],
};

export const unitTurnEntity: EntityDef<typeof sareUnitTurns> = {
  key: 'sare.unit_turn',
  label: 'unit turn',
  labelPlural: 'Unit turns',
  table: sareUnitTurns,
  readPermission: P.maintenanceRead,
  writePermission: P.maintenanceWrite,
  titleOf: (row) => `Turn ${text(row.moveOutDate, '')}`.trim(),
  listColumns: [
    { key: 'moveOutDate', label: 'Move-out', format: 'date' },
    { key: 'turnEndDate', label: 'Turn end', format: 'date' },
    { key: 'billedCents', label: 'Billed', format: 'money' },
  ],
  searchColumns: [],
};

export const depositDeductionEntity: EntityDef<typeof sareDepositDeductions> = {
  key: 'sare.deposit_deduction',
  label: 'deposit deduction',
  labelPlural: 'Deposit deductions',
  table: sareDepositDeductions,
  readPermission: P.moneyRead,
  writePermission: P.turnoverWrite,
  titleOf: (row) => text(row.description, 'Deduction'),
  listColumns: [
    { key: 'description', label: 'What for' },
    { key: 'amountCents', label: 'Amount', format: 'money' },
  ],
  searchColumns: ['description'],
};

/** Every table, parents before children. */
export const ENTITIES = [
  propertyEntity,
  unitEntity,
  personEntity,
  leaseEntity,
  leasePartyEntity,
  ledgerEntryEntity,
  recurringChargeEntity,
  vendorEntity,
  workOrderEntity,
  applicationEntity,
  showingEntity,
  inspectionEntity,
  unitTurnEntity,
  depositDeductionEntity,
  ...PORTAL_ENTITIES,
] as const;
