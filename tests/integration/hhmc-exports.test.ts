/**
 * HHMC "Export CSV": managers only, the same rows as the list (filters, search, date range, every
 * page), every export logged, and no cell a spreadsheet would run as a formula.
 */
import Papa from 'papaparse';
import { and, desc, eq, gte } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/core/db/client';
import { activityLog } from '@/core/db/schema';
import { withScope } from '@/core/db/scope';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import { addMember, listMembers, setMemberPermissions } from '@/core/people/memberships';
import { csvText } from '@/core/records/export';
import { buildBusinessContext, type BusinessContext } from '@/core/tenancy/context';
import { CORE, P } from '@/modules/hhmc/permissions';
import { localDate } from '@/modules/hhmc/rules';
import { dashboardList } from '@/modules/hhmc/services/dashboard';
import { listContacts, listEstimates } from '@/modules/hhmc/services/directory';
import { dollars, exportList, localStamp } from '@/modules/hhmc/services/exports';
import { listInvoices } from '@/modules/hhmc/services/invoices';
import { listJobs } from '@/modules/hhmc/services/jobs';
import { createLead, LEADS_PAGE_SIZE, listLeads } from '@/modules/hhmc/services/leads';
import { USERS, ctxFor, userId } from './helpers';
import { bookedJob, dayFromNow, gm, newJob, tag } from './hhmc-helpers';

const BOM = '﻿';

/** The CSV as rows of cells (header first), after checking the byte order mark. */
function parse(csv: string): string[][] {
  expect(csv.startsWith(BOM)).toBe(true);
  return Papa.parse<string[]>(csv.slice(1), { skipEmptyLines: true }).data;
}

/** A staff member of HHMC with exactly these permissions switched on. */
async function staffWith(grants: string[]): Promise<BusinessContext> {
  const admin = await gm();
  const t = tag().toLowerCase();
  const membershipId = await addMember(admin, { name: `Staff ${t}`, email: `${t}@sai.example`, role: 'business_staff' });
  await setMemberPermissions(admin, membershipId, grants);
  const member = (await listMembers(admin)).find((m) => m.membershipId === membershipId)!;
  return buildBusinessContext(member.userId, 'hhmc', 'live');
}

/** Export entries this user wrote since `since`, newest first. */
async function exportsLoggedBy(email: string, since: Date) {
  const actor = await userId(email);
  return getDb().transaction(async (tx) => {
    await tx.execute(`select set_config('app.scope', 'platform', true)`);
    return tx
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.action, 'export'), eq(activityLog.actorUserId, actor), gte(activityLog.occurredAt, since)))
      .orderBy(desc(activityLog.occurredAt));
  });
}

async function newLead(ctx: BusinessContext, over: Record<string, unknown> = {}) {
  const t = tag();
  return createLead(ctx, { firstName: 'Export', lastName: `Tester${t}`, email: `export.${t}@example.com`, source: 'Website', ...over });
}

describe('HHMC CSV exports: who may export', () => {
  it('business admins (managers) hold hhmc.exports; new staff do not get it by default', async () => {
    expect((await gm()).permissions.has(P.exports)).toBe(true);
    expect((await ctxFor(USERS.hhmcStaff, 'hhmc')).permissions.has(P.exports)).toBe(false);
  });

  it('refuses staff without the export permission, for every list', async () => {
    const staff = await ctxFor(USERS.hhmcStaff, 'hhmc');
    for (const list of ['leads', 'estimates', 'jobs', 'contacts', 'invoices', 'dashboard'])
      await expect(exportList(staff, list, { list: 'requests' })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses executives (they do not use the staff app)', async () => {
    const exec = await ctxFor(USERS.executive, 'hhmc');
    await expect(exportList(exec, 'leads', {})).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a manager granted exports still exports only lists they may read', async () => {
    const leadsOnly = await staffWith([P.exports, P.leadsRead]);
    const csv = await exportList(leadsOnly, 'leads', {});
    expect(csv?.rows).toBeGreaterThan(0);
    await expect(exportList(leadsOnly, 'invoices', {})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(exportList(leadsOnly, 'jobs', {})).rejects.toBeInstanceOf(ForbiddenError);
    // A dashboard list they may not open is not there to export.
    const withJobs = await staffWith([P.exports, P.jobsRead]);
    await expect(exportList(withJobs, 'dashboard', { list: 'invoiced', range: 'all' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('an unknown list has no export', async () => {
    expect(await exportList(await gm(), 'payment-methods', {})).toBeNull();
  });
});

describe('HHMC CSV exports: the rows are the list’s rows', () => {
  it('Leads: same filters and search as the page, every page (no 25-row limit)', async () => {
    const ctx = await gm();
    const t = tag();
    for (let i = 0; i < LEADS_PAGE_SIZE + 2; i++) await newLead(ctx, { lastName: `Bulk${t}`, source: 'Cornellian' });
    await newLead(ctx, { lastName: `Bulk${t}`, source: 'Website' });
    const query = { status: 'new', source: 'Cornellian', q: `Bulk${t}`, page: '2' };
    const file = await exportList(ctx, 'leads', query);
    const [header, ...rows] = parse(file!.csv);
    expect(header).toEqual(['Lead', 'First name', 'Last name', 'Email', 'Phone', 'Source', 'Source detail', 'Move date', 'Status', 'No contact', 'Created']);
    const all = await listLeads(ctx, { status: 'new', source: 'Cornellian', q: `Bulk${t}`, all: true });
    expect(all.rows).toHaveLength(LEADS_PAGE_SIZE + 2);
    expect(rows.map((r) => r[0])).toEqual(all.rows.map((l) => l.leadNumber));
    expect(file!.rows).toBe(LEADS_PAGE_SIZE + 2);
    expect(rows.every((r) => r[5] === 'Cornellian' && r[8] === 'New')).toBe(true);
    // Times are in the business's time zone.
    expect(rows[0][10]).toBe(localStamp(all.rows[0].createdAt, ctx.business.timeZone));
    expect(file!.filename).toMatch(/^hhmc-leads-live-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it('Work requests, Estimates and Invoices: the same rows as the list functions, money in dollars', async () => {
    const ctx = await gm();
    const { job } = await bookedJob(ctx);
    const jobs = parse((await exportList(ctx, 'jobs', { stage: 'booked', q: job.jobNumber }))!.csv);
    expect(jobs.slice(1).map((r) => r[0])).toEqual((await listJobs(ctx, { stage: 'booked', q: job.jobNumber, all: true })).rows.map((r) => r.job.jobNumber));
    expect(jobs[1][10]).toBe('Confirmed');

    const estimates = parse((await exportList(ctx, 'estimates', { status: 'signed', q: job.jobNumber }))!.csv);
    const listed = (await listEstimates(ctx, { status: 'signed', q: job.jobNumber, all: true })).rows;
    expect(estimates.slice(1).map((r) => `${r[0]} v${r[1]}`)).toEqual(listed.map((r) => `${r.estimate.estimateNumber} v${r.estimate.version}`));
    expect(estimates[1][5]).toMatch(/^\d+\.\d{2}$/);
    expect(estimates[1][7]).toBe(dollars(listed[0].estimate.depositPaidCents));

    const invoices = parse((await exportList(ctx, 'invoices', { status: 'all' }))!.csv);
    const all = (await listInvoices(ctx, { status: 'all', all: true })).rows;
    expect(invoices.slice(1).map((r) => r[0])).toEqual(all.map((r) => r.invoice.invoiceNumber));
    expect(invoices[0]).toEqual(['Invoice', 'Work request', 'Customer', 'Date', 'Due', 'Total', 'Balance', 'Status', 'Past due']);
  });

  it('Contacts: the search narrows the export like the page', async () => {
    const ctx = await gm();
    await newJob(ctx);
    const [header, ...rows] = parse((await exportList(ctx, 'contacts', { q: 'Parity' }))!.csv);
    expect(header).toEqual(['Name', 'Organization', 'Email', 'Phone', 'Work requests', 'Last move']);
    const listed = (await listContacts(ctx, { q: 'Parity', all: true })).rows;
    expect(listed.length).toBeGreaterThan(0);
    expect(rows.map((r) => r[2])).toEqual(listed.map((r) => r.customer.email ?? ''));
    const none = await exportList(ctx, 'contacts', { q: `zz-no-such-contact-${tag()}` });
    expect(parse(none!.csv)).toHaveLength(1); // the header only
    expect(none!.rows).toBe(0);
  });

  it('Dashboard: the list behind a number, for exactly that date range', async () => {
    const ctx = await gm();
    // Two booked moves on days far ahead, one inside the range and one the day after it.
    const inside = dayFromNow(900 + (Date.now() % 50));
    const after = dayFromNow(901 + (Date.now() % 50));
    const a = await bookedJob(ctx, inside);
    const b = await bookedJob(ctx, after);
    const range = { from: inside, to: inside };
    const file = await exportList(ctx, 'dashboard', { list: 'moves', ...range });
    const [header, ...rows] = parse(file!.csv);
    expect(header).toEqual(['Customer', 'Record', 'Move date', 'Move date', 'Source', 'Amount', 'Paid', 'Balance', 'Status']);
    const detail = await withScope(ctx, P.jobsRead, (s) => dashboardList(s, 'moves', range));
    expect(rows.map((r) => r[1])).toEqual(detail.rows.map((r) => r.reference));
    expect(rows.map((r) => r[1])).toContain(a.job.jobNumber);
    expect(rows.map((r) => r[1])).not.toContain(b.job.jobNumber);
    expect(rows.every((r) => r[2] === inside)).toBe(true);
    expect(rows.map((r) => r[5])).toEqual(detail.rows.map((r) => dollars(r.amountCents)));
    expect(file!.filename).toMatch(/^hhmc-dashboard-moves-live-/);

    // The same list without the range has both.
    const wide = parse((await exportList(ctx, 'dashboard', { list: 'moves', from: inside, to: after }))!.csv);
    expect(wide.map((r) => r[1])).toEqual(expect.arrayContaining([a.job.jobNumber, b.job.jobNumber]));
  });

  it('Dashboard: the source filter under a number, and the leads created today', async () => {
    const ctx = await gm();
    const t = tag();
    const lead = await newLead(ctx, { lastName: `Dash${t}`, source: 'Cornellian' });
    const today = localDate(new Date(), ctx.business.timeZone);
    const query = { list: 'leads', from: today, to: today, source: 'Cornellian' };
    const rows = parse((await exportList(ctx, 'dashboard', query))!.csv).slice(1);
    const detail = await withScope(ctx, P.jobsRead, (s) => dashboardList(s, 'leads', { from: today, to: today }, { source: 'Cornellian' }));
    expect(rows.map((r) => r[1])).toEqual(detail.rows.map((r) => r.reference));
    expect(rows.map((r) => r[1])).toContain(lead.leadNumber);
    expect(rows.every((r) => r[4] === 'Cornellian')).toBe(true);
    // Without a list there is nothing to export.
    await expect(exportList(ctx, 'dashboard', { from: today, to: today })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('leaves money out for a manager who may not see invoices', async () => {
    const noMoney = await staffWith([P.exports, P.jobsRead, P.leadsRead, CORE.customersRead]);
    const [header] = parse((await exportList(noMoney, 'dashboard', { list: 'requests', range: 'all' }))!.csv);
    expect(header).not.toContain('Amount');
    expect(header).not.toContain('Balance');
  });
});

describe('HHMC CSV exports: logged and safe', () => {
  it('logs who exported which list, with the filters and the row count', async () => {
    const ctx = await gm();
    const since = new Date(Date.now() - 60_000);
    const t = tag();
    await newLead(ctx, { lastName: `Logged${t}` });
    const file = await exportList(ctx, 'leads', { status: 'new', q: `Logged${t}` });
    const today = localDate(new Date(), ctx.business.timeZone);
    await exportList(ctx, 'dashboard', { list: 'leads', from: today, to: today });
    const logged = await exportsLoggedBy(USERS.hhmcAdmin, since);
    const leads = logged.find((l) => JSON.stringify(l.after).includes(`Logged${t}`))!;
    const dash = logged.find((l) => (l.after as { list?: string } | null)?.list === 'dashboard')!;
    expect(leads.entityType).toBe('hhmc.lead');
    expect(leads.businessId).toBe(ctx.business.id);
    expect(leads.environment).toBe('live');
    expect(leads.summary).toBe('Exported 1 row of Leads to CSV');
    expect(leads.after).toEqual({ list: 'leads', rows: file!.rows, filters: { status: 'new', source: null, q: `Logged${t}` } });
    expect(dash.summary).toMatch(/^Exported \d+ rows? of Dashboard · Leads created \(.+\) to CSV$/);
    expect(dash.after).toMatchObject({ list: 'dashboard', filters: { list: 'leads', from: today, to: today, source: null, month: null } });
  });

  it('a refused export is not logged', async () => {
    const since = new Date(Date.now() - 60_000);
    await expect(exportList(await ctxFor(USERS.hhmcStaff, 'hhmc'), 'leads', {})).rejects.toBeInstanceOf(ForbiddenError);
    expect(await exportsLoggedBy(USERS.hhmcStaff, since)).toHaveLength(0);
  });

  it('neutralises formulas in what people typed, and escapes quotes', async () => {
    const ctx = await gm();
    const t = tag();
    await newLead(ctx, { firstName: '=HYPERLINK("http://evil.example","x")', lastName: `+Inject${t}`, sourceDetail: '@SUM(A1:A9)' });
    const file = await exportList(ctx, 'leads', { q: `Inject${t}` });
    const [, row] = parse(file!.csv);
    expect(row[1]).toBe(`'=HYPERLINK("http://evil.example","x")`);
    expect(row[2]).toBe(`'+Inject${t}`);
    expect(row[6]).toBe(`'@SUM(A1:A9)`);
    // In the file itself the quotes are doubled inside a quoted cell.
    expect(file!.csv).toContain(`"'=HYPERLINK(""http://evil.example"",""x"")"`);
  });

  it('csvText: tab and carriage return starts are neutralised, plain numbers (negative too) are kept', () => {
    const csv = csvText(['A', 'B', 'C', 'D', 'E'], [['\tcmd', '\r=1', '-12.50', '12.00', 'a, "b"\nc']]);
    const [, row] = parse(csv);
    expect(row).toEqual(["'\tcmd", "'\r=1", '-12.50', '12.00', 'a, "b"\nc']);
    expect(dollars(123456)).toBe('1234.56');
    expect(dollars(-5)).toBe('-0.05');
    expect(dollars(null)).toBe('');
  });
});
