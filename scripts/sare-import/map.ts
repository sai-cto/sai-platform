/**
 * Turns the AppFolio report exports into rows for the sare_* tables. Pure: reads files, returns
 * rows, writes nothing. docs/real-estate/SPEC.md has the column-by-column mapping; the judgment
 * calls (what a "lease" is, who holds the rent) are in docs/real-estate/DECISIONS.md.
 *
 * One step per file: map-units (properties, units), map-leases (people, leases, who is on them),
 * map-ledger (charges, receipts), map-operations (maintenance and leasing).
 */
import { readExport } from './lib';
import { mapLeases } from './map-leases';
import { mapLedger } from './map-ledger';
import { mapApplications, mapInspections, mapShowings, mapUnitTurns, mapVendors, mapWorkOrders } from './map-operations';
import { EXPORT_FILES, mapContext, type Mapped, type Source } from './map-shared';
import { mapUnits } from './map-units';

export type { Mapped, Row, TableKey } from './map-shared';

export function mapExports(dir: string, businessId: string, environment: string, today: string = new Date().toISOString().slice(0, 10)): Mapped {
  const ctx = mapContext(businessId, environment, today);
  const src = Object.fromEntries(EXPORT_FILES.map((f) => [f, readExport(dir, f)])) as Source;

  const unitIndex = mapUnits(ctx, src.unit_directory);
  const leaseIndex = mapLeases(ctx, src, unitIndex);
  const ledger = mapLedger(ctx, src, unitIndex, leaseIndex);
  const vendors = mapVendors(ctx, src);
  const workOrders = mapWorkOrders(ctx, src, unitIndex, vendors);
  const inspections = mapInspections(ctx, src, unitIndex);
  const unitTurns = mapUnitTurns(ctx, src, unitIndex);
  const applications = mapApplications(ctx, src, unitIndex);
  const showings = mapShowings(ctx, src, unitIndex);

  return {
    rows: {
      // Work orders can name a property the unit directory does not list, so properties are read last.
      properties: [...unitIndex.properties.values()], units: [...unitIndex.units.values()], people: leaseIndex.people, leases: leaseIndex.leases, parties: leaseIndex.parties,
      ledger, vendors: [...vendors.values()], workOrders, applications, showings, inspections, unitTurns,
    },
    sourceCounts: Object.fromEntries(EXPORT_FILES.map((f) => [f, src[f].length])),
    skipped: ctx.skipped,
  };
}
