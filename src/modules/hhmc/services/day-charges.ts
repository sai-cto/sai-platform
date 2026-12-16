/**
 * Multi-day pricing (DECISIONS DAY-1): every move day after the first adds its own charges to the
 * quote, priced from the line items in Settings:
 *
 *   labor      "<crew> Men" × that day's hours (the Cornellian rate when the job has it)
 *   truck day  the quote's own truck-day item (local or long-distance) × that day's trucks,
 *              unless the first day's truck line already pays for that many days
 *
 * Each of these lines carries the day's id (hhmc_quote_lines.job_day_id): removing the day
 * removes its lines, changing the day re-prices them, and lines a person added by hand are never
 * touched. Only an editable quote changes (no signed estimate, not booked): a signed estimate is
 * the price, and a day added after it is billed from its actual time on the invoice.
 */
import { and, asc, eq } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import { jobDayEntity, quoteLineEntity } from '../entities';
import { quoteEditable } from '../rules';
import { hhmcCatalogItems, hhmcEstimates, hhmcJobDays, hhmcQuoteLines } from '../schema';
import { loadSettings } from '../settings';
import { formatDay } from '@/ui/format';
import { sectionOfItem } from '../charge-groups';
import { loadJob, loadQuoteFor } from './common';
import type { SectionKey } from './pricing';

type Day = Pick<typeof hhmcJobDays.$inferSelect, 'id' | 'dayDate' | 'durationMinutes' | 'crewSize' | 'trucks'>;
type Line = Pick<typeof hhmcQuoteLines.$inferSelect, 'name' | 'unit' | 'qtyHundredths' | 'catalogItemId' | 'description' | 'jobDayId'>;
type Item = { id: string; name: string; section: SectionKey; category?: string | null; unit: string; rateCents: number; isActive: boolean };

export type DayLine = {
  jobDayId: string;
  section: SectionKey;
  catalogItemId: string;
  name: string;
  unit: string;
  qtyHundredths: number;
  rateCents: number;
  description: string;
};

const HOUR_MINUTES = 60;
/** A truck-day line priced by the builder: "16' Truck Local" or "… Long Distance - Day" (not mileage). */
export const isTruckDayLine = (name: string) => /\btruck\b.*\b(local|long distance - day)\b/i.test(name);
const trucksOn = (description: string | null) => {
  const n = Number(/^(\d+) trucks$/.exec(description ?? '')?.[1] ?? 1);
  return n >= 1 && n <= 10 ? n : 1;
};
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * How many move days the ordinary truck-day lines already pay for: "16' Truck Local" × 2 days (the
 * builder's "truck days"), or the same line twice, pays for the second day's truck. At least 1.
 */
export function truckDaysCovered(lines: Pick<Line, 'name' | 'qtyHundredths' | 'description'>[]): number {
  const days = lines.filter((l) => isTruckDayLine(l.name)).reduce((t, l) => t + l.qtyHundredths / (100 * trucksOn(l.description)), 0);
  return Math.max(1, Math.floor(days + 1e-9));
}

/**
 * Pure: the charges of every day after the first. `baseLines` are the quote's ordinary lines (no
 * day id); the first day's truck line says which truck-day item to use and how many days it covers.
 */
export function dayChargeLines(
  days: Day[],
  baseLines: Line[],
  catalog: Item[],
  options: { cornellianCentsPerHour: number; ownTruck: boolean },
): DayLine[] {
  const ordinary = baseLines.filter((l) => !l.jobDayId);
  const truckLine = options.ownTruck ? undefined : ordinary.find((l) => isTruckDayLine(l.name));
  const truckItem = truckLine ? catalog.find((c) => c.isActive && (c.id === truckLine.catalogItemId || sameName(c.name, truckLine.name))) : undefined;
  const coveredDays = truckDaysCovered(ordinary);
  const out: DayLine[] = [];
  days.slice(1).forEach((day, i) => {
    const n = i + 2;
    const label = `day ${n}, ${formatDay(day.dayDate)}`;
    const labor = catalog.find((c) => c.isActive && sameName(c.name, `${day.crewSize} Men`));
    if (labor && day.durationMinutes > 0) {
      const rate = options.cornellianCentsPerHour > 0 ? Math.max(labor.rateCents - options.cornellianCentsPerHour, 0) : labor.rateCents;
      out.push({
        jobDayId: day.id,
        section: sectionOfItem(labor),
        catalogItemId: labor.id,
        name: `${labor.name} – Day ${n}`,
        unit: labor.unit,
        qtyHundredths: Math.round((day.durationMinutes * 100) / HOUR_MINUTES),
        rateCents: rate,
        description: `Move ${label}${rate !== labor.rateCents ? ' (Cornellian rate)' : ''}`,
      });
    }
    if (truckItem && day.trucks > 0 && n > coveredDays) {
      out.push({
        jobDayId: day.id,
        section: sectionOfItem(truckItem),
        catalogItemId: truckItem.id,
        name: `${truckItem.name} – Day ${n}`,
        unit: truckItem.unit,
        qtyHundredths: 100 * day.trucks,
        rateCents: truckItem.rateCents,
        description: `Truck${day.trucks > 1 ? `s (${day.trucks})` : ''} for move ${label}`,
      });
    }
  });
  return out;
}

/**
 * A new crew size on the work request (or from the estimate builder) reaches the move days, so the
 * calendar shows the crew that was quoted. A day somebody gave its own crew keeps it.
 */
export async function followCrew(s: Scope, job: { id: string; crewSize: number }, crewSize: number): Promise<void> {
  const days = await s.db
    .select()
    .from(hhmcJobDays)
    .where(and(s.where(hhmcJobDays), eq(hhmcJobDays.jobId, job.id)))
    .orderBy(asc(hhmcJobDays.dayDate), asc(hhmcJobDays.startTime));
  if (days.length === 0) return;
  const ordinary = new Set([job.crewSize, days[0].crewSize]);
  for (const d of days) if (d.crewSize !== crewSize && ordinary.has(d.crewSize)) await updateRecord(s, jobDayEntity, d.id, { crewSize });
}

/** The lines of a day are told apart by what they charge for: labor or truck. */
const kindOf = (l: { name: string }) => (isTruckDayLine(l.name) ? 'truck' : 'labor');

/**
 * Brings the quote's per-day lines in line with the job days (called after a day is added,
 * changed or removed, and after the estimate builder). Does nothing once the price is settled.
 */
export async function syncDayLines(s: Scope, jobId: string): Promise<void> {
  const job = await loadJob(s, jobId);
  if (!quoteEditable(job.stage)) return;
  const quote = await loadQuoteFor(s, jobId);
  if (!quote) return;
  const [signed] = await s.db
    .select({ id: hhmcEstimates.id })
    .from(hhmcEstimates)
    .where(and(s.where(hhmcEstimates), eq(hhmcEstimates.jobId, jobId), eq(hhmcEstimates.status, 'signed')))
    .limit(1);
  if (signed) return;
  const days = await s.db
    .select()
    .from(hhmcJobDays)
    .where(and(s.where(hhmcJobDays), eq(hhmcJobDays.jobId, jobId)))
    .orderBy(asc(hhmcJobDays.dayDate), asc(hhmcJobDays.startTime));
  const lines = await s.db
    .select()
    .from(hhmcQuoteLines)
    .where(and(s.where(hhmcQuoteLines), eq(hhmcQuoteLines.quoteId, quote.id)))
    .orderBy(asc(hhmcQuoteLines.sortOrder));
  const catalog = await s.db.select().from(hhmcCatalogItems).where(and(s.where(hhmcCatalogItems), eq(hhmcCatalogItems.isActive, true)));
  const settings = await loadSettings(s.ctx);
  const wanted = dayChargeLines(days, lines, catalog, {
    cornellianCentsPerHour: job.cornellian ? Math.round(settings.cornellianDiscountPerHour * 100) : 0,
    ownTruck: job.ownTruck,
  });
  const tagged = lines.filter((l) => l.jobDayId);
  let order = lines.length;
  for (const want of wanted) {
    const have = tagged.find((l) => l.jobDayId === want.jobDayId && kindOf(l) === kindOf(want));
    if (!have) {
      await createRecord(s, quoteLineEntity, { ...want, quoteId: quote.id, sortOrder: order++ });
      continue;
    }
    tagged.splice(tagged.indexOf(have), 1);
    const changed = have.qtyHundredths !== want.qtyHundredths || have.rateCents !== want.rateCents || have.name !== want.name || have.description !== want.description;
    if (changed) await updateRecord(s, quoteLineEntity, have.id, { name: want.name, qtyHundredths: want.qtyHundredths, rateCents: want.rateCents, description: want.description, catalogItemId: want.catalogItemId });
  }
  // What is left belongs to a removed day (or one that no longer needs it).
  for (const stale of tagged) await archiveRecord(s, quoteLineEntity, stale.id);
}
