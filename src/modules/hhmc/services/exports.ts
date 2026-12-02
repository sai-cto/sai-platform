/**
 * "Export CSV" (managers, Dec 2026): every list behind a dashboard number, and the Leads,
 * Estimates, Work Requests, Contacts and Invoices lists, as a spreadsheet.
 *
 * - The rows are the list's own: the same query function the page uses, with the page's query
 *   read by the same code (list-params.ts), only without the page limit.
 * - Managers only (P.exports), and only lists the person may open anyway (each list function
 *   checks its own permission). Every export is logged: who, which list, the filters, how many rows.
 * - Never card details (there are none in these lists). Money in dollars with two decimals;
 *   dates and times in the business's time zone. Cells cannot start a formula (core csvText).
 */
import { withScope } from '@/core/db/scope';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import type { StaffExport } from '@/core/modules/contract';
import { authorize, can } from '@/core/rbac/permissions';
import { customerEntity, customerName } from '@/core/records/core-entities';
import { csvText, logListExport } from '@/core/records/export';
import type { BusinessContext } from '@/core/tenancy/context';
import { estimateEntity, invoiceEntity, jobEntity, leadEntity } from '../entities';
import { P } from '../permissions';
import {
  ESTIMATE_STATUS_LABELS,
  INVOICE_STATUS_LABELS,
  LEAD_STATUS_LABELS,
  SERVICE_TYPE_LABELS,
  STAGE_LABELS,
  isPastDue,
} from '../rules';
import { dashboardList, type DashboardRow, type PaidState } from './dashboard';
import { listContacts, listEstimates } from './directory';
import { balanceOf, listInvoices } from './invoices';
import { listJobs } from './jobs';
import { listLeads } from './leads';
import {
  contactQuery,
  dashboardQuery,
  estimateQuery,
  invoiceQuery,
  jobQuery,
  leadQuery,
  type ListQuery,
} from './list-params';
import { baseTotalCents } from './pricing';

export const EXPORT_LISTS = ['dashboard', 'leads', 'estimates', 'jobs', 'contacts', 'invoices'] as const;
export type ExportList = (typeof EXPORT_LISTS)[number];

type Table = {
  /** What the log and the file name call it, e.g. "Leads" or "Dashboard · Leads created". */
  label: string;
  entityType: string;
  filters: Record<string, string | null>;
  header: string[];
  rows: unknown[][];
};

// ---------------------------------------------------------------- cells

/** Cents as dollars with two decimals ("1234.50"); empty when there is no amount. */
export function dollars(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  return (cents / 100).toFixed(2);
}

const stampFormats = new Map<string, Intl.DateTimeFormat>();

/** A moment as "yyyy-mm-dd hh:mm" (24-hour) in the business's time zone; empty when there is none. */
export function localStamp(at: Date | null | undefined, timeZone: string): string {
  if (!at) return '';
  let format = stampFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    stampFormats.set(timeZone, format);
  }
  const part = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`;
}

const yesNo = (value: boolean) => (value ? 'Yes' : 'No');

// ---------------------------------------------------------------- the lists

async function leadsTable(ctx: BusinessContext, query: ListQuery): Promise<Table> {
  const filters = leadQuery(query);
  const { rows } = await listLeads(ctx, { ...filters, all: true });
  const tz = ctx.business.timeZone;
  return {
    label: 'Leads',
    entityType: leadEntity.key,
    filters: { status: filters.status, source: filters.source ?? null, q: filters.q ?? null },
    header: ['Lead', 'First name', 'Last name', 'Email', 'Phone', 'Source', 'Source detail', 'Move date', 'Status', 'No contact', 'Created'],
    rows: rows.map((l) => [
      l.leadNumber,
      l.firstName,
      l.lastName,
      l.email,
      l.phone,
      l.source,
      l.sourceDetail,
      l.moveDate,
      LEAD_STATUS_LABELS[l.status],
      yesNo(l.status === 'new' && !!l.noContactStartedAt),
      localStamp(l.createdAt, tz),
    ]),
  };
}

async function estimatesTable(ctx: BusinessContext, query: ListQuery): Promise<Table> {
  const filters = estimateQuery(query);
  const { rows } = await listEstimates(ctx, { ...filters, all: true });
  const tz = ctx.business.timeZone;
  return {
    label: 'Estimates',
    entityType: estimateEntity.key,
    filters: { status: filters.status, q: filters.q ?? null },
    header: ['Estimate', 'Version', 'Work request', 'Customer', 'Move date', 'Total', 'Deposit', 'Deposit paid', 'Status', 'Made by', 'Sent'],
    rows: rows.map(({ estimate: e, job, customer }) => [
      e.estimateNumber,
      e.version,
      job.jobNumber,
      customerName(customer),
      job.moveDate,
      dollars(baseTotalCents(e)),
      dollars(e.depositCents),
      dollars(e.depositPaidCents),
      ESTIMATE_STATUS_LABELS[e.status],
      e.createdByName,
      localStamp(e.sentAt, tz),
    ]),
  };
}

async function jobsTable(ctx: BusinessContext, query: ListQuery): Promise<Table> {
  const filters = jobQuery(query);
  const { rows } = await listJobs(ctx, { ...filters, all: true });
  const tz = ctx.business.timeZone;
  return {
    label: 'Work requests',
    entityType: jobEntity.key,
    filters: { stage: filters.stage, q: filters.q ?? null },
    header: ['Work request', 'Customer', 'From', 'To', 'Move date', 'Tentative', 'Service', 'Job type', 'Crew', 'Trucks', 'Stage', 'Created'],
    rows: rows.map(({ job, customer }) => [
      job.jobNumber,
      customerName(customer),
      job.originAddress,
      job.destinationAddress,
      job.moveDate,
      yesNo(job.tentative),
      SERVICE_TYPE_LABELS[job.serviceType],
      job.jobType,
      job.crewSize,
      job.trucks,
      STAGE_LABELS[job.stage],
      localStamp(job.createdAt, tz),
    ]),
  };
}

async function contactsTable(ctx: BusinessContext, query: ListQuery): Promise<Table> {
  const filters = contactQuery(query);
  const { rows } = await listContacts(ctx, { ...filters, all: true });
  // Work-request numbers only for people who may see work requests (as on the page).
  const seesJobs = can(ctx, P.jobsRead);
  return {
    label: 'Contacts',
    entityType: customerEntity.key,
    filters: { q: filters.q ?? null },
    header: ['Name', 'Organization', 'Email', 'Phone', ...(seesJobs ? ['Work requests', 'Last move'] : [])],
    rows: rows.map(({ customer, jobs, lastMove }) => [
      customerName(customer),
      customer.organizationName,
      customer.email,
      customer.phone,
      ...(seesJobs ? [jobs, lastMove] : []),
    ]),
  };
}

async function invoicesTable(ctx: BusinessContext, query: ListQuery, now: Date): Promise<Table> {
  const filters = invoiceQuery(query);
  const { rows, today } = await listInvoices(ctx, { ...filters, all: true }, now);
  return {
    label: 'Invoices',
    entityType: invoiceEntity.key,
    filters: { status: filters.status },
    header: ['Invoice', 'Work request', 'Customer', 'Date', 'Due', 'Total', 'Balance', 'Status', 'Past due'],
    rows: rows.map(({ invoice, job, customer }) => [
      invoice.invoiceNumber,
      job.jobNumber,
      customerName(customer),
      invoice.invoiceDate,
      invoice.dueDate,
      dollars(baseTotalCents(invoice)),
      dollars(Math.max(balanceOf(invoice), 0)),
      INVOICE_STATUS_LABELS[invoice.status],
      yesNo(isPastDue(invoice.status, invoice.dueDate, today)),
    ]),
  };
}

const PAID_LABELS: Record<PaidState, string> = { paid: 'Paid', partly_paid: 'Partly paid', unpaid: 'Unpaid', none: 'No price agreed' };

function statusText(status: DashboardRow['status']): string {
  switch (status.kind) {
    case 'lead':
      return LEAD_STATUS_LABELS[status.value];
    case 'stage':
      return STAGE_LABELS[status.value];
    case 'estimate':
      return ESTIMATE_STATUS_LABELS[status.value];
    case 'invoice':
      return `${INVOICE_STATUS_LABELS[status.value]}${status.pastDue ? ' · past due' : ''}`;
    case 'payment':
      return status.label;
  }
}

async function dashboardTable(ctx: BusinessContext, query: ListQuery, now: Date): Promise<Table> {
  const { range, list, filters } = dashboardQuery(ctx, query, now);
  // No list named, or one this person may not open: there is nothing behind it to export.
  if (!list) throw new NotFoundError();
  const detail = await withScope(ctx, P.jobsRead, (s) => dashboardList(s, list, range, filters, now));
  const seesMoney = can(ctx, P.invoicesRead);
  const base = detail.def.base;
  const entityType =
    base === 'leads' || base === 'enquiries' ? leadEntity.key : base === 'estimates' ? estimateEntity.key : base === 'invoiced' || base === 'open' || base === 'collected' ? invoiceEntity.key : jobEntity.key;
  const span = detail.def.asOfToday ? `as of ${detail.today}` : range.from || range.to ? `${range.from ?? '…'} to ${range.to ?? '…'}` : 'all time';
  return {
    label: `Dashboard · ${detail.def.label}${filters.source ? ` · ${filters.source}` : ''}${filters.month ? ` · ${filters.month}` : ''} (${span})`,
    entityType,
    filters: { list, from: range.from, to: range.to, source: filters.source ?? null, month: filters.month ?? null },
    header: ['Customer', 'Record', 'Move date', detail.def.dateLabel, 'Source', ...(seesMoney ? ['Amount', 'Paid', 'Balance'] : []), 'Status'],
    rows: detail.rows.map((r) => [
      r.customerName,
      r.reference,
      r.moveDate,
      r.date,
      r.source,
      ...(seesMoney ? [dollars(r.amountCents), r.paid ? PAID_LABELS[r.paid.state] : '', dollars(r.paid?.balanceCents)] : []),
      statusText(r.status),
    ]),
  };
}

// ---------------------------------------------------------------- the export

const TABLES: Record<ExportList, (ctx: BusinessContext, query: ListQuery, now: Date) => Promise<Table>> = {
  dashboard: dashboardTable,
  leads: leadsTable,
  estimates: estimatesTable,
  jobs: jobsTable,
  contacts: contactsTable,
  invoices: invoicesTable,
};

export function isExportList(list: string): list is ExportList {
  return (EXPORT_LISTS as readonly string[]).includes(list);
}

function fileName(ctx: BusinessContext, list: ExportList, query: ListQuery, now: Date): string {
  const what = list === 'dashboard' ? `dashboard-${query.list ?? 'list'}` : list;
  const day = localStamp(now, ctx.business.timeZone).slice(0, 10);
  return `${ctx.business.slug}-${what}-${ctx.environment}-${day}.csv`.replace(/[^A-Za-z0-9._-]/g, '_');
}

/**
 * One list as CSV, with the page's query. Null for a list that has no export. Managers only:
 * refused (ForbiddenError) without P.exports, and for a customer link.
 */
export async function exportList(ctx: BusinessContext, list: string, query: ListQuery, now: Date = new Date()): Promise<StaffExport | null> {
  if (!isExportList(list)) return null;
  if (ctx.link) throw new ForbiddenError(P.exports);
  authorize(ctx, P.exports);
  // The staff app's lists, for people who use the staff app.
  authorize(ctx, 'business.app.use');
  const table = await TABLES[list](ctx, query, now);
  await withScope(ctx, P.exports, (s) =>
    logListExport(s, { entityType: table.entityType, list, label: table.label, filters: table.filters, rows: table.rows.length }),
  );
  return { filename: fileName(ctx, list, query, now), csv: csvText(table.header, table.rows), rows: table.rows.length };
}
