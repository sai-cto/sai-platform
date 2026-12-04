/**
 * Multi-day pricing (DECISIONS DAY-1): each move day after the first adds its own truck-day and
 * labor charges, priced from the line items; removing the day removes them.
 */
import { describe, expect, it } from 'vitest';
import { withScope } from '@/core/db/scope';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '@/modules/hhmc/permissions';
import { hhmcCatalogItems } from '@/modules/hhmc/schema';
import { addJobDay, jobDaysOf, removeJobDay, updateJobDay } from '@/modules/hhmc/services/booking';
import { dayChargeLines, truckDaysCovered } from '@/modules/hhmc/services/day-charges';
import { sendEstimate } from '@/modules/hhmc/services/estimates';
import { addedDayTrucks } from '@/modules/hhmc/services/invoices';
import { quoteSummary, updateQuoteLine } from '@/modules/hhmc/services/quote';
import { dayFromNow, gm, newJob } from './hhmc-helpers';

const catalog = [
  { id: 'men2', name: '2 Men', section: 'transportation_labor' as const, unit: 'hour', rateCents: 19500, isActive: true },
  { id: 'men3', name: '3 Men', section: 'transportation_labor' as const, unit: 'hour', rateCents: 26500, isActive: true },
  { id: 't16', name: "16' Truck Local", section: 'transportation_labor' as const, unit: 'day', rateCents: 19500, isActive: true },
];
const day = (id: string, dayDate: string, hours: number, crewSize: number, trucks: number) => ({ id, dayDate, durationMinutes: hours * 60, crewSize, trucks });
const truckLine = (qtyHundredths: number, description: string | null = null) => ({ name: "16' Truck Local", unit: 'day', qtyHundredths, catalogItemId: 't16', description, jobDayId: null });

describe('day charges (pure)', () => {
  it('a second and third day each add labor for their crew and hours, and a truck day per truck', () => {
    const lines = dayChargeLines(
      [day('a', '2027-06-01', 4, 2, 1), day('b', '2027-06-02', 5, 3, 2), day('c', '2027-06-03', 2, 2, 1)],
      [truckLine(100)],
      catalog,
      { cornellianCentsPerHour: 0, ownTruck: false },
    );
    expect(lines.map((l) => [l.jobDayId, l.name, l.qtyHundredths, l.rateCents])).toEqual([
      ['b', '3 Men – Day 2', 500, 26500],
      ['b', "16' Truck Local – Day 2", 200, 19500],
      ['c', '2 Men – Day 3', 200, 19500],
      ['c', "16' Truck Local – Day 3", 100, 19500],
    ]);
  });

  it('one day: nothing extra; truck days already on the quote are not charged twice; own truck: labor only', () => {
    expect(dayChargeLines([day('a', '2027-06-01', 4, 2, 1)], [truckLine(100)], catalog, { cornellianCentsPerHour: 0, ownTruck: false })).toEqual([]);
    const two = [day('a', '2027-06-01', 4, 2, 1), day('b', '2027-06-02', 4, 2, 1)];
    expect(truckDaysCovered([truckLine(200)])).toBe(2);
    expect(truckDaysCovered([truckLine(200, '2 trucks')])).toBe(1);
    expect(dayChargeLines(two, [truckLine(200)], catalog, { cornellianCentsPerHour: 0, ownTruck: false }).map((l) => l.name)).toEqual(['2 Men – Day 2']);
    expect(dayChargeLines(two, [truckLine(100)], catalog, { cornellianCentsPerHour: 0, ownTruck: true }).map((l) => l.name)).toEqual(['2 Men – Day 2']);
  });

  it('a Cornellian keeps the lower hourly rate on every day', () => {
    const [labor] = dayChargeLines([day('a', '2027-06-01', 4, 2, 0), day('b', '2027-06-02', 3, 2, 0)], [], catalog, { cornellianCentsPerHour: 2000, ownTruck: false });
    expect(labor.rateCents).toBe(17500);
  });

  it('a day added after the estimate was signed: its truck day is billed on the invoice', () => {
    const estimate = [{ section: 'transportation_labor' as const, name: "16' Truck Local", unit: 'day', qtyHundredths: 100, rateCents: 19500, discountType: null, discountValue: null, totalCents: 19500, description: null }];
    const days = [day('a', '2027-06-01', 4, 2, 1), day('b', '2027-06-02', 4, 2, 1)] as never[];
    const extra = addedDayTrucks(estimate, days);
    expect(extra.map((l) => [l.name, l.qtyHundredths, l.rateCents, l.serviceDate])).toEqual([["16' Truck Local – Day 2", 100, 19500, '2027-06-02']]);
    expect(addedDayTrucks([{ ...estimate[0], qtyHundredths: 200 }], days)).toEqual([]);
  });
});

async function quoteOf(ctx: BusinessContext, jobId: string) {
  return withScope(ctx, P.jobsRead, (s) => quoteSummary(s, jobId));
}

async function rate(ctx: BusinessContext, name: string) {
  const rows = await withScope(ctx, P.catalogRead, (s) => s.db.select().from(hhmcCatalogItems).where(s.where(hhmcCatalogItems)));
  return rows.find((r) => r.name === name)!.rateCents;
}

describe('multi-day pricing on a real work request', () => {
  it('adding a day adds its truck day and labor from the catalog; changing it re-prices; removing it takes them off', async () => {
    const ctx = await gm();
    const job = await newJob(ctx);
    const [first] = await withScope(ctx, P.jobsRead, (s) => jobDaysOf(s, job.id));
    expect(first).toBeTruthy();
    const before = await quoteOf(ctx, job.id);

    await addJobDay(ctx, job.id, { dayDate: dayFromNow(800), startTime: '08:00', hours: '3', crewSize: '3', trucks: '1' });
    const two = await quoteOf(ctx, job.id);
    const men3 = await rate(ctx, '3 Men');
    const truck = await rate(ctx, "16' Truck Local");
    const added = two.lines.filter((l) => l.jobDayId);
    expect(added.map((l) => [l.name, l.qtyHundredths, l.rateCents])).toEqual([
      ['3 Men – Day 2', 300, men3],
      ["16' Truck Local – Day 2", 100, truck],
    ]);
    expect(two.totals.subtotalCents - before.totals.subtotalCents).toBe(3 * men3 + truck);

    const dayTwo = (await withScope(ctx, P.jobsRead, (s) => jobDaysOf(s, job.id)))[1];
    await updateJobDay(ctx, job.id, dayTwo.id, { dayDate: dayTwo.dayDate, startTime: '08:00', hours: '5', crewSize: '3', trucks: '2' });
    const changed = (await quoteOf(ctx, job.id)).lines.filter((l) => l.jobDayId);
    expect(changed.map((l) => [l.name, l.qtyHundredths])).toEqual([
      ['3 Men – Day 2', 500],
      ["16' Truck Local – Day 2", 200],
    ]);

    // The estimate carries the day's charges.
    const estimate = await sendEstimate(ctx, job.id);
    expect(estimate.snapshot.lines.filter((l) => l.jobDayId === dayTwo.id)).toHaveLength(2);

    await removeJobDay(ctx, job.id, dayTwo.id);
    const after = await quoteOf(ctx, job.id);
    expect(after.lines.filter((l) => l.jobDayId)).toHaveLength(0);
    expect(after.totals.subtotalCents).toBe(before.totals.subtotalCents);
  });

  it("lines a person added by hand are never touched by a day's changes", async () => {
    const ctx = await gm();
    const job = await newJob(ctx);
    const before = await quoteOf(ctx, job.id);
    const [handLine] = before.lines;
    await addJobDay(ctx, job.id, { dayDate: dayFromNow(801), startTime: '08:00', hours: '2', crewSize: '2', trucks: '0' });
    await updateQuoteLine(ctx, job.id, handLine.id, { section: handLine.section, name: handLine.name, unit: handLine.unit, qty: '3', rate: (handLine.rateCents / 100).toFixed(2) });
    const dayTwo = (await withScope(ctx, P.jobsRead, (s) => jobDaysOf(s, job.id)))[1];
    await removeJobDay(ctx, job.id, dayTwo.id);
    const after = await quoteOf(ctx, job.id);
    expect(after.lines.find((l) => l.id === handLine.id)?.qtyHundredths).toBe(300);
  });
});
