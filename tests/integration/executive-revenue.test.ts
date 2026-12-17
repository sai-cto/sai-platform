/**
 * The executive dashboard counts money a module records in a table of its own (BRSS's payment
 * records, Real Estate's ledger), next to the payments the console itself takes.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { lastDays, revenueByBusiness, revenueSeriesByBusiness } from '@/core/analytics/analytics';
import { executiveDashboard } from '@/core/analytics/executive';
import { withPlatformScope, withScope } from '@/core/db/scope';
import { getModule, validateRegistry } from '@/core/modules/registry';
import { takePayment } from '@/core/payments/payments';
import { createRecord } from '@/core/records/records';
import { paymentEntity } from '@/modules/brss/entities';
import { P as BRSS } from '@/modules/brss/permissions';
import { ledgerEntryEntity } from '@/modules/sare/entities';
import { P as SARE } from '@/modules/sare/permissions';
import { addDays } from '@/modules/sare/rules';
import { today } from '@/modules/sare/services/portfolio';
import { USERS, asOwner, ctxFor, platformCtxFor } from './helpers';

type Dashboard = Awaited<ReturnType<typeof executiveDashboard>>;
const rowOf = (d: Dashboard, slug: string) => d.rows.find((r) => r.slug === slug)!;
const dashboard = async (days = 30) => executiveDashboard(await platformCtxFor(USERS.executive), days);

const brssPayment = async (values: { amountCents: number; refundedCents?: number; kind?: 'charge' | 'authorize' }, mode: 'live' | 'sandbox' = 'live') =>
  withScope(await ctxFor(USERS.brssAdmin, 'brss', mode), BRSS.crewUse, (s) => createRecord(s, paymentEntity, { kind: 'charge', method: 'cash', ...values }));

const sareLine = async (values: { amountCents: number; day?: string; kind?: 'charge' | 'payment'; paidCents?: number; account?: string }, mode: 'live' | 'sandbox' = 'live') =>
  withScope(await ctxFor(USERS.sareAdmin, 'sare', mode), SARE.billingWrite, async (s) => {
    const line = await createRecord(s, ledgerEntryEntity, { day: today(), kind: 'payment', description: 'Online payment', ...values });
    sareLines.push(line.id);
    return line;
  });

// Takes them away again: the Real Estate tests count what is on the ledger, whichever file runs first.
const sareLines: string[] = [];
afterAll(() => asOwner((sql) => sql`update sare_ledger_entries set archived_at = now() where id = any(${sareLines})`));

describe('executive dashboard: money a module records itself', () => {
  it('counts a BRSS payment record: charges only, less what was refunded on it', async () => {
    const before = await dashboard();

    await brssPayment({ amountCents: 45_000 });
    await brssPayment({ amountCents: 20_000, refundedCents: 5_000 });
    await brssPayment({ amountCents: 100, kind: 'authorize' }); // a $1 card check is never money

    const after = await dashboard();
    expect(rowOf(after, 'brss').revenueCents - rowOf(before, 'brss').revenueCents).toBe(60_000);
    expect(rowOf(after, 'brss').refundedCents - rowOf(before, 'brss').refundedCents).toBe(5_000);
    expect(rowOf(after, 'brss').payments - rowOf(before, 'brss').payments).toBe(2);
    expect(after.totals.revenueCents - before.totals.revenueCents).toBe(60_000);
    expect(after.totals.payments - before.totals.payments).toBe(2);
  });

  it('leaves out test-mode and archived BRSS payments', async () => {
    const before = await dashboard();

    await brssPayment({ amountCents: 990_000 }, 'sandbox');
    const archived = await brssPayment({ amountCents: 770_000 });
    // BRSS never archives money received, but a row archived some other way must not count either.
    await asOwner((sql) => sql`update brss_payments set archived_at = now() where id = ${archived.id}`);

    const after = await dashboard();
    expect(rowOf(after, 'brss').revenueCents).toBe(rowOf(before, 'brss').revenueCents);
    expect(rowOf(after, 'brss').payments).toBe(rowOf(before, 'brss').payments);
  });

  it('counts a Real Estate ledger payment by its day, and never a charge', async () => {
    const before30 = await dashboard(30);
    const before90 = await dashboard(90);

    await sareLine({ amountCents: 120_000 });
    await sareLine({ amountCents: 80_000, day: addDays(today(), -40) });
    await sareLine({ amountCents: 300_000, kind: 'charge', paidCents: 0, account: 'Residential Rent Revenue' });
    await sareLine({ amountCents: 660_000 }, 'sandbox');

    const after30 = await dashboard(30);
    const after90 = await dashboard(90);
    expect(rowOf(after30, 'sare').revenueCents - rowOf(before30, 'sare').revenueCents).toBe(120_000);
    expect(rowOf(after30, 'sare').payments - rowOf(before30, 'sare').payments).toBe(1);
    expect(rowOf(after90, 'sare').revenueCents - rowOf(before90, 'sare').revenueCents).toBe(200_000);
    expect(after30.totals.revenueCents - before30.totals.revenueCents).toBe(120_000);
  });

  it('puts module money in the trend, on the day it was paid', async () => {
    const before = await dashboard();
    await brssPayment({ amountCents: 31_000 });
    await sareLine({ amountCents: 52_000 });
    const after = await dashboard();

    const lastPoint = (d: Dashboard, slug: string) => rowOf(d, slug).trend.at(-1) ?? 0;
    expect(lastPoint(after, 'brss') - lastPoint(before, 'brss')).toBe(31_000);
    expect(lastPoint(after, 'sare') - lastPoint(before, 'sare')).toBe(52_000);
    expect((after.totalTrend.at(-1)?.value ?? 0) - (before.totalTrend.at(-1)?.value ?? 0)).toBe(83_000);
    // Every row's trend is one point per bucket, the same buckets as the all-SAI chart.
    for (const row of after.rows) expect(row.trend).toHaveLength(after.totalTrend.length);
  });

  it('adds module money to the payments the console itself took for the same business', async () => {
    const brss = await ctxFor(USERS.superAdmin, 'brss');
    const read = async () => {
      const exec = await platformCtxFor(USERS.executive);
      const range = lastDays(1, new Date(Date.now() + 60_000));
      return withPlatformScope(exec, 'executive.dashboard.read', async (s) => ({
        revenue: (await revenueByBusiness(s, range)).get(brss.business.id),
        series: (await revenueSeriesByBusiness(s, range, 'day')).filter((p) => p.businessId === brss.business.id),
      }));
    };
    const before = await read();

    await withScope(brss, 'payments.write', (s) => takePayment(s, { amountCents: 7_000, description: 'Console payment', idempotencyKey: `exec-rev-${Date.now()}` }));
    await brssPayment({ amountCents: 9_000, refundedCents: 1_000 });

    const after = await read();
    expect((after.revenue?.grossCents ?? 0) - (before.revenue?.grossCents ?? 0)).toBe(16_000);
    expect((after.revenue?.netCents ?? 0) - (before.revenue?.netCents ?? 0)).toBe(15_000);
    expect((after.revenue?.paymentCount ?? 0) - (before.revenue?.paymentCount ?? 0)).toBe(2);
    const sum = (points: { value: number }[]) => points.reduce((total, p) => total + p.value, 0);
    expect(sum(after.series) - sum(before.series)).toBe(16_000);
    // One point per business and bucket, however many tables the money came from.
    expect(new Set(after.series.map((p) => p.bucket)).size).toBe(after.series.length);
  });

  it('is declared by the module, on a table of its own', () => {
    expect(getModule('brss')?.revenue?.length).toBe(1);
    expect(getModule('sare')?.revenue?.length).toBe(1);
    expect(getModule('hhmc')?.revenue ?? []).toEqual([]); // HHMC is paid through the console's own payments
    expect(validateRegistry()).toEqual([]);
  });

  it('says where a module\'s own revenue comes from', async () => {
    const d = await dashboard();
    expect(rowOf(d, 'sare').revenueNote).toMatch(/AppFolio/);
    expect(rowOf(d, 'brss').revenueNote).toMatch(/Salesforce/);
    expect(rowOf(d, 'hhmc').revenueNote).toBeNull();
  });
});
