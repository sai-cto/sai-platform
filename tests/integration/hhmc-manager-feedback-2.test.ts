/**
 * HHMC managers' feedback, round 2 (Dec 2026):
 *   #9  every line totals under its own group (Equipment is no longer inside Transportation Labor)
 *   #11 a draft invoice's line is edited in place
 *   #1  "New work requests": one per move, however many estimate versions it has
 *   #14 the route's miles fill the per-mile lines; a manager's override is kept and logged
 *
 * Google is never called: fetch is replaced by a fake. Fake data only (example.com, 555 numbers).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import type { BusinessContext } from '@/core/tenancy/context';
import { NotFoundError, ValidationError } from '@/core/errors';
import { P } from '@/modules/hhmc/permissions';
import { localDate } from '@/modules/hhmc/rules';
import { hhmcCatalogItems, hhmcNotes } from '@/modules/hhmc/schema';
import { jobDaysOf, setActualTime } from '@/modules/hhmc/services/booking';
import { buildLines, refreshMileage, setMileageByHand, type CatalogRow } from '@/modules/hhmc/services/builder';
import { dashboardSummary, presetRange } from '@/modules/hhmc/services/dashboard';
import { sendEstimate } from '@/modules/hhmc/services/estimates';
import { addInvoiceLine, createInvoice, invoiceLines, sendInvoice, updateInvoiceLine } from '@/modules/hhmc/services/invoices';
import { loadInvoice } from '@/modules/hhmc/services/common';
import { addQuoteLine, quoteSummary, routeMultiple, updateQuoteLine } from '@/modules/hhmc/services/quote';
import { lineTotalCents, SECTION_KEYS } from '@/modules/hhmc/services/pricing';
import { sectionOfItem } from '@/modules/hhmc/charge-groups';
import { CATALOG } from '@/modules/hhmc/seed-data';
import { bookedJob, gm, newJob } from './hhmc-helpers';

const TZ = 'America/New_York';
let ctx: BusinessContext;
beforeAll(async () => {
  ctx = await gm();
});

async function catalogItem(s: Scope, name: string) {
  const [item] = await s.db.select().from(hhmcCatalogItems).where(and(s.where(hhmcCatalogItems), eq(hhmcCatalogItems.name, name))).limit(1);
  if (!item) throw new Error(`No catalog item ${name}`);
  return item;
}
const itemId = (name: string) => withScope(ctx, P.jobsRead, async (s) => (await catalogItem(s, name)).id);
const summaryOf = (jobId: string) => withScope(ctx, P.jobsRead, (s) => quoteSummary(s, jobId));
const notesOf = (jobId: string) => withScope(ctx, P.jobsRead, (s) => s.db.select().from(hhmcNotes).where(and(s.where(hhmcNotes), eq(hhmcNotes.jobId, jobId))));

describe('#9 line items total under their own group', () => {
  it('an Equipment item, a packing material and a typed storage line each total in their own section', async () => {
    const job = await newJob(ctx);
    const before = await summaryOf(job.id);
    const laborBefore = before.totals.sections.transportation_labor;

    await addQuoteLine(ctx, job.id, { section: 'transportation_labor', catalogItemId: await itemId("22' Truck Local"), qty: '1' });
    await addQuoteLine(ctx, job.id, { section: 'transportation_labor', catalogItemId: await itemId('Medium Moving Box'), qty: '10' });
    await addQuoteLine(ctx, job.id, { section: 'storage', name: 'Storage vault', unit: 'month', qty: '2', rate: '150' });

    const { lines, totals } = await summaryOf(job.id);
    // The form said Transportation Labor; the item's own category decides.
    expect(lines.find((l) => l.name === "22' Truck Local")?.section).toBe('equipment');
    expect(lines.find((l) => l.name === 'Medium Moving Box')?.section).toBe('packing_materials');
    expect(totals.sections.packing_materials).toBe(2040);
    expect(totals.sections.storage).toBe(30000);
    // Transportation Labor is unchanged by any of them.
    expect(totals.sections.transportation_labor).toBe(laborBefore);
    // Every section's total is exactly the sum of its own lines, and the subtotal of the sections.
    for (const key of SECTION_KEYS) {
      expect(totals.sections[key]).toBe(lines.filter((l) => l.section === key).reduce((t, l) => t + lineTotalCents(l), 0));
    }
    expect(totals.subtotalCents).toBe(SECTION_KEYS.reduce((t, k) => t + totals.sections[k], 0));
  });

  it('the estimate builder puts trucks under Equipment and labor under Transportation Labor', () => {
    const catalog: CatalogRow[] = CATALOG.map((c, i) => ({ id: `id-${i}`, name: c.name, section: c.section, category: c.category, unit: c.unit, rateCents: c.rateCents, isActive: true }));
    const { lines } = buildLines(
      { crewSize: 2, hoursMode: 'total', totalHundredths: 300, loadHundredths: 0, driveHundredths: 0, unloadHundredths: 0, cornellian: false, ownTruck: false, truckSize: '16', truckCount: 1, truckDaysHundredths: 100, distanceTenths: 2000, materials: [], packingHundredths: 0, valuation: true },
      catalog,
      { longDistanceMiles: 150, cornellianDiscountPerHour: 20 },
    );
    expect(lines.filter((l) => /Truck/.test(l.name)).map((l) => l.section)).toEqual(['equipment', 'equipment']);
    expect(lines.find((l) => l.name === '2 Men')?.section).toBe('transportation_labor');
  });

  it('an item saved before the Equipment section existed still lands under Equipment (its category wins)', () => {
    expect(sectionOfItem({ category: 'Equipment', section: 'transportation_labor' })).toBe('equipment');
    expect(sectionOfItem({ category: 'Move Charges', section: 'transportation_labor' })).toBe('transportation_labor');
    expect(sectionOfItem({ category: null, section: 'storage' })).toBe('storage');
  });
});

describe('#11 editing an invoice line in place', () => {
  it('changes the quantity and rate of a draft invoice line, keeps its place, and reprices the invoice', async () => {
    const { job } = await bookedJob(ctx);
    const [day] = await withScope(ctx, P.jobsRead, (s) => jobDaysOf(s, job.id));
    await setActualTime(ctx, job.id, day.id, '3');
    const invoice = await createInvoice(ctx, job.id);
    await addInvoiceLine(ctx, invoice.id, { section: 'additional_services', name: 'Piano stairs', unit: 'each', qty: '1', rate: '100' });
    const lines = await withScope(ctx, P.invoicesRead, (s) => invoiceLines(s, invoice.id));
    const piano = lines.find((l) => l.name === 'Piano stairs')!;

    const priced = await updateInvoiceLine(ctx, invoice.id, piano.id, { section: 'additional_services', name: 'Piano, two flights', unit: 'each', qty: '2', rate: '125' });

    const after = await withScope(ctx, P.invoicesRead, (s) => invoiceLines(s, invoice.id));
    expect(after).toHaveLength(lines.length);
    const edited = after.find((l) => l.id === piano.id)!;
    expect(edited).toMatchObject({ name: 'Piano, two flights', qtyHundredths: 200, rateCents: 12500, sortOrder: piano.sortOrder });
    expect(priced.subtotalCents).toBe(after.reduce((t, l) => t + lineTotalCents(l), 0));
    expect(priced.subtotalCents - invoice.subtotalCents).toBe(25000);
  });

  it('refuses a sent invoice, another invoice’s line and a bad quantity', async () => {
    const { job } = await bookedJob(ctx);
    const invoice = await createInvoice(ctx, job.id);
    const [line] = await withScope(ctx, P.invoicesRead, (s) => invoiceLines(s, invoice.id));
    const edit = { section: line.section, name: line.name, unit: line.unit, qty: 'lots', rate: '10' };
    await expect(updateInvoiceLine(ctx, invoice.id, line.id, edit)).rejects.toBeInstanceOf(ValidationError);
    await expect(updateInvoiceLine(ctx, invoice.id, '00000000-0000-4000-8000-000000000000', { ...edit, qty: '1' })).rejects.toBeInstanceOf(NotFoundError);
    await sendInvoice(ctx, invoice.id);
    await expect(updateInvoiceLine(ctx, invoice.id, line.id, { ...edit, qty: '1' })).rejects.toThrow(/Only a draft invoice/);
    const still = await withScope(ctx, P.invoicesRead, (s) => loadInvoice(s, invoice.id));
    expect(still.subtotalCents).toBe(invoice.subtotalCents);
  });
});

describe('#1 New work requests: one per move, not per estimate version', () => {
  it('a move sent twice (v1 and v2) counts once as a work request and once in "sent for N work requests"', async () => {
    const now = new Date();
    const range = { from: localDate(now, TZ), to: localDate(now, TZ) };
    const before = await withScope(ctx, P.jobsRead, (s) => dashboardSummary(s, range, now));
    const job = await newJob(ctx);
    await sendEstimate(ctx, job.id);
    await sendEstimate(ctx, job.id);
    const after = await withScope(ctx, P.jobsRead, (s) => dashboardSummary(s, range, now));
    expect(after.requests.count - before.requests.count).toBe(1);
    expect(after.estimates.sent - before.estimates.sent).toBe(2);
    expect(after.estimates.sentJobs - before.estimates.sentJobs).toBe(1);
    // This one came from a lead, so the "opened without a lead" count is unchanged.
    expect(after.requests.withoutLead).toBe(before.requests.withoutLead);
  });

  it('"This week" runs Monday to Sunday in the business’s time zone', () => {
    // Wednesday 2 Dec 2026, 10:00 in Ithaca.
    expect(presetRange('this_week', new Date('2026-12-02T15:00:00Z'), TZ)).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    // Sunday 6 Dec 2026 late evening in Ithaca (already Monday in UTC): still that week.
    expect(presetRange('this_week', new Date('2026-12-07T03:00:00Z'), TZ)).toEqual({ from: '2026-11-30', to: '2026-12-06' });
  });
});

describe('#14 the route miles fill the mileage line', () => {
  beforeEach(() => vi.stubEnv('GOOGLE_MAPS_API_KEY', 'fake-test-key'));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /** A fake Routes API answering `miles` for any route. */
  const route = (miles: number) =>
    vi.stubGlobal('fetch', vi.fn(async (input: URL | string) => {
      if (String(input).includes('routes.googleapis.com')) return new Response(JSON.stringify({ routes: [{ distanceMeters: Math.round(miles * 1609.344), duration: '14400s' }] }), { status: 200 });
      return new Response(JSON.stringify({ status: 'ZERO_RESULTS', results: [] }), { status: 200 });
    }));

  it('fills, follows a new route, keeps and logs a manager’s override', async () => {
    const job = await newJob(ctx);
    const mileage = await itemId("16' Truck Long Distance - Mileage");
    // Added before there was a route: any quantity.
    await addQuoteLine(ctx, job.id, { section: 'equipment', catalogItemId: mileage, qty: '1' });
    const lineOf = async () => (await summaryOf(job.id)).lines.find((l) => l.unit === 'mile')!;

    route(212.4);
    await refreshMileage(ctx, job.id, { force: true });
    expect((await lineOf()).qtyHundredths).toBe(21240);

    // A manager types other miles for the move: the line follows.
    await setMileageByHand(ctx, job.id, { miles: '230', driveMinutes: '' });
    expect((await lineOf()).qtyHundredths).toBe(23000);

    // A manager overrides the line itself: logged on the work request.
    const line = await lineOf();
    await updateQuoteLine(ctx, job.id, line.id, { section: line.section, catalogItemId: mileage, name: line.name, unit: 'mile', qty: '240', rate: '1.09' });
    expect((await notesOf(job.id)).some((n) => /overridden: 230 → 240 mi/.test(n.body ?? ''))).toBe(true);

    // Looking the route up again keeps the override, and says so.
    route(250);
    await refreshMileage(ctx, job.id, { force: true });
    expect((await lineOf()).qtyHundredths).toBe(24000);
    expect((await notesOf(job.id)).some((n) => /kept at 240 mi \(set by hand\); the route is now 250\.0 mi/.test(n.body ?? ''))).toBe(true);
  });

  it('counts route lengths per truck', () => {
    expect(routeMultiple(42480, 2124)).toBe(2);
    expect(routeMultiple(21240, 2124)).toBe(1);
    expect(routeMultiple(24000, 2124)).toBeNull();
  });
});
