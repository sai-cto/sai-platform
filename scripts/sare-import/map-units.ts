/** Properties and units from the Unit Directory, and how free text in other reports names a unit. */
import { cents, int, propertyName, str, type Csv } from './lib';
import { withGroups, type MapContext, type Row } from './map-shared';

/** A unit's short name ("S401") must be at least this long to stand in for the full name. */
const MIN_ALIAS_LENGTH = 3;

export type UnitIndex = {
  properties: Map<string, Row>;
  units: Map<string, Row>;
  /** The property a report row or group header names (made on first sight). */
  propertyOf: (raw: string) => Row;
  /** The unit a free-text cell names: an exact name, or the longest unit name inside it. */
  findUnit: (text: string) => Row | null;
};

/** Older reports call "409 College Ave Residences - Existing-S401" just "S401": unambiguous short names also find the unit. */
function unitLookup(units: Map<string, Row>): Map<string, Row> {
  const lookup = new Map<string, Row>(units);
  const shortNames = new Map<string, Row[]>();
  for (const [name, unit] of units) {
    const short = name.slice(name.lastIndexOf('-') + 1).trim();
    if (short.length >= MIN_ALIAS_LENGTH && short !== name) shortNames.set(short, [...(shortNames.get(short) ?? []), unit]);
  }
  // Only an unambiguous short name is used: one unit, and not already a unit's full name.
  for (const [short, matches] of shortNames) if (matches.length === 1 && !lookup.has(short)) lookup.set(short, matches[0]);
  return lookup;
}

export function mapUnits(ctx: MapContext, unitDirectory: Csv[]): UnitIndex {
  const properties = new Map<string, Row>();
  const units = new Map<string, Row>();
  const propertyOf = (raw: string): Row => {
    const name = propertyName(raw);
    if (!properties.has(name)) properties.set(name, { ...ctx.base(`property:${name}`), name, kind: /Residences/i.test(name) ? 'residential' : 'commercial', address: '409 College Ave, Ithaca, NY 14850' });
    return properties.get(name)!;
  };
  for (const { row, group } of withGroups(unitDirectory, 'Unit Name')) {
    const name = row['Unit Name'].trim();
    if (units.has(name)) throw new Error(`Two units are both called "${name}": the import matches units by name.`);
    const property = propertyOf(row['Property Name'] || group);
    units.set(name, {
      ...ctx.base(`unit:${name}`), propertyId: property.id, name, unitType: str(row['Unit Type']), bedrooms: int(row['Bedrooms']), bathrooms: str(row['Bathrooms']),
      sqft: int(row['Sqft']), marketRentCents: cents(row['Market Rent']), defaultDepositCents: cents(row['Default Deposit']), isRevenue: row['Revenue'] !== 'No',
      rentReady: row['Rent Ready'] ? row['Rent Ready'] === 'Yes' : null,
    });
  }
  const lookup = unitLookup(units);
  const unitNames = [...lookup.keys()].sort((a, b) => b.length - a.length);
  const findUnit = (text: string): Row | null => {
    const t = (text ?? '').trim();
    if (!t) return null;
    if (lookup.has(t)) return lookup.get(t)!;
    const hit = unitNames.find((n) => new RegExp(`(^|[^A-Za-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9])`).test(t));
    return hit ? lookup.get(hit)! : null;
  };
  return { properties, units, propertyOf, findUnit };
}
