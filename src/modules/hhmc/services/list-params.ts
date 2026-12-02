/**
 * What a list page's query means (?status=, ?q=, ?from=…). Read here once, by the list pages and
 * by their CSV exports, so an export always holds exactly the rows the page shows.
 */
import type { BusinessContext } from '@/core/tenancy/context';
import { LEAD_SOURCES, STAGES, type EstimateStatus, type InvoiceStatus, type LeadStatus, type Stage } from '../schema';
import type { EstimateFilter } from './directory';
import type { InvoiceFilters } from './invoices';
import type { JobFilters } from './jobs';
import type { LeadFilters } from './leads';
import {
  DASHBOARD_LISTS,
  mayOpenList,
  parseRange,
  type DashboardList,
  type DashboardRange,
  type ListFilters,
  type RangePreset,
} from './dashboard';

export type ListQuery = Record<string, string | undefined>;

export function pageFrom(query: ListQuery): number {
  return Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
}

/** The search box: trimmed, and long enough for any real search. */
function searchFrom(query: ListQuery): string | undefined {
  const q = query.q?.trim().slice(0, 200);
  return q ? q : undefined;
}

export const LEAD_STATUS_CHOICES = ['all', 'new', 'disqualified', 'converted'] as const;

export function leadQuery(query: ListQuery): LeadFilters & { status: LeadStatus | 'all'; page: number } {
  const status = LEAD_STATUS_CHOICES.find((s) => s === query.status) ?? 'all';
  const source = (LEAD_SOURCES as readonly string[]).includes(query.source ?? '') ? query.source : undefined;
  return { status: status as LeadStatus | 'all', source, q: searchFrom(query), page: pageFrom(query) };
}

export const ESTIMATE_FILTERS: { value: EstimateFilter; label: string }[] = [
  { value: 'open', label: 'In force (sent, viewed, signed)' },
  { value: 'sent', label: 'Sent' },
  { value: 'viewed', label: 'Viewed' },
  { value: 'signed', label: 'Signed' },
  { value: 'void', label: 'Void' },
  { value: 'all', label: 'All' },
];

export function estimateQuery(query: ListQuery): { status: EstimateFilter; q?: string; page: number } {
  const status = ESTIMATE_FILTERS.find((f) => f.value === query.status)?.value ?? 'open';
  return { status: status as EstimateStatus | 'open' | 'all', q: searchFrom(query), page: pageFrom(query) };
}

export const JOB_STAGE_CHOICES = ['open', 'all', ...STAGES] as const;

export function jobQuery(query: ListQuery): JobFilters & { stage: Stage | 'open' | 'all'; page: number } {
  const stage = JOB_STAGE_CHOICES.find((c) => c === query.stage) ?? 'open';
  return { stage: stage as Stage | 'open' | 'all', q: searchFrom(query), page: pageFrom(query) };
}

export function contactQuery(query: ListQuery): { q?: string; page: number } {
  return { q: searchFrom(query), page: pageFrom(query) };
}

export const INVOICE_STATUS_CHOICES = ['open', 'past_due', 'paid', 'all', 'draft', 'sent', 'partially_paid', 'void'] as const;

export function invoiceQuery(query: ListQuery): InvoiceFilters & { status: InvoiceStatus | 'open' | 'past_due' | 'all'; page: number } {
  const status = INVOICE_STATUS_CHOICES.find((c) => c === query.status) ?? 'open';
  return { status: status as InvoiceStatus | 'open' | 'past_due' | 'all', page: pageFrom(query) };
}

/** The dashboard: its date range, and the list open under the numbers (if the person may see it). */
export function dashboardQuery(
  ctx: BusinessContext,
  query: ListQuery,
  now: Date,
): { range: DashboardRange; preset: RangePreset | null; list: DashboardList | null; filters: ListFilters } {
  const { range, preset } = parseRange(query, now, ctx.business.timeZone);
  const requested = DASHBOARD_LISTS.find((l) => l === query.list);
  const list = requested && mayOpenList(ctx, requested) ? requested : null;
  const filters: ListFilters = {
    source: (LEAD_SOURCES as readonly string[]).includes(query.source ?? '') ? query.source : undefined,
    month: /^\d{4}-(0[1-9]|1[0-2])$/.test(query.month ?? '') ? query.month : undefined,
  };
  return { range, preset, list, filters };
}
