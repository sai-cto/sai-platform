/** Shared by the mapping steps: row and context types, and reading AppFolio's grouped report layout. */
import { stableId, type Csv } from './lib';

export type Row = Record<string, unknown> & { id: string; afKey: string };
export type TableKey = 'properties' | 'units' | 'people' | 'leases' | 'parties' | 'ledger' | 'vendors' | 'workOrders' | 'applications' | 'showings' | 'inspections' | 'unitTurns';
export type Mapped = { rows: Record<TableKey, Row[]>; sourceCounts: Record<string, number>; skipped: Record<string, number> };

export const EXPORT_FILES = ['unit_directory', 'tenant_directory_all', 'rent_roll', 'lease_history', 'charges', 'receipts', 'vendors', 'work_orders', 'rental_applications', 'showings', 'inspections', 'unit_turns'] as const;
export type Source = Record<(typeof EXPORT_FILES)[number], Csv[]>;

/** What every mapping step needs: how to make a row's id and key, and where to note what was left out. */
export type MapContext = {
  /** The standard start of an imported row: its stable id, business, mode and af_key. */
  base: (key: string) => Row & { businessId: string; environment: string };
  idOf: (key: string) => string;
  /** Counts one record that was skipped or adjusted, by reason. */
  skip: (why: string) => void;
  skipped: Record<string, number>;
  /** The day the import runs, 'YYYY-MM-DD'. */
  today: string;
};

export function mapContext(businessId: string, environment: string, today: string): MapContext {
  const skipped: Record<string, number> = {};
  return {
    base: (key) => ({ id: stableId(businessId, environment, key), businessId, environment, afKey: key }),
    idOf: (key) => stableId(businessId, environment, key),
    skip: (why) => { skipped[why] = (skipped[why] ?? 0) + 1; },
    skipped,
    today,
  };
}

/** A group header ("-> Property …") or a totals row, not a record. */
export const isGroup = (first: string) => first.startsWith('->');
export const isTotal = (first: string) => /^Total\b|^\d+ Units?$/.test(first);

/** Report rows with the group header each one sits under. */
export function withGroups(rows: Csv[], firstColumn: string): { row: Csv; group: string }[] {
  const out: { row: Csv; group: string }[] = [];
  let group = '';
  for (const row of rows) {
    const first = (row[firstColumn] ?? '').trim();
    if (isGroup(first)) group = first.replace(/^->\s*/, '');
    else if (first && !isTotal(first)) out.push({ row, group });
  }
  return out;
}

/** Gives repeated keys a counter so two identical export rows stay two records. */
export function uniqueKeys() {
  const seen = new Map<string, number>();
  return (key: string) => {
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n === 1 ? key : `${key}#${n}`;
  };
}
