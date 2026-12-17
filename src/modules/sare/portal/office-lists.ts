/** The choices in the office's portal forms. */
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { sareLeases, sareProperties, sareUnits } from '../schema';

export const propertyChoices = (s: Scope): Promise<{ id: string; name: string }[]> => s.db.select({ id: sareProperties.id, name: sareProperties.name }).from(sareProperties).where(s.where(sareProperties)).orderBy(asc(sareProperties.name));

export async function leaseChoices(s: Scope): Promise<{ id: string; label: string }[]> {
  const rows = await s.db
    .select({ id: sareLeases.id, unit: sareUnits.name, year: sareLeases.leaseYear })
    .from(sareLeases)
    .innerJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
    .where(and(s.where(sareLeases), inArray(sareLeases.status, ['current', 'notice', 'future'])))
    .orderBy(asc(sareUnits.name), asc(sareLeases.startDate));
  return rows.map((r) => ({ id: r.id, label: r.year ? `${r.unit}, ${r.year}` : r.unit }));
}
