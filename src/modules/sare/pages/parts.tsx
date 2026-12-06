/**
 * Small pieces every Real Estate screen uses: linked number cards and sections (the HHMC dashboard
 * pattern), status badges, facts, and list helpers.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { inputClass } from '@/ui/layout';
import type { ApplicationStatus, LeaseStatus, PartyRole, WorkOrderPriority, WorkOrderStatus, WorkOrderType } from '../schema';

export { formatDay } from '@/ui/format';

/** One headline number; the whole card links to the list behind it. */
export function NumberCard({ label, value, hint, href, tone, testId }: { label: string; value: string; hint?: ReactNode; href?: string; tone?: 'red' | 'amber' | 'green'; testId?: string }) {
  const body = (
    <>
      <div className="text-xs text-zinc-500">{label}</div>
      <div
        data-testid={testId}
        className={cn(
          'mt-1 truncate text-xl font-semibold tracking-tight tabular-nums underline-offset-4',
          href && 'group-hover:underline',
          tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : tone === 'green' ? 'text-emerald-700' : 'text-zinc-900',
        )}
      >
        {value}
      </div>
      {hint ? <div className="mt-0.5 text-xs text-zinc-500">{hint}</div> : null}
    </>
  );
  const box = 'group block min-w-0 rounded-lg border border-zinc-200 bg-white px-4 py-3';
  return href ? (
    <Link href={href} className={cn(box, 'transition-colors hover:border-zinc-400')}>
      {body}
    </Link>
  ) : (
    <div className={box}>{body}</div>
  );
}

export function Section({ title, children, className, aside }: { title: string; children: ReactNode; className?: string; aside?: ReactNode }) {
  return (
    <section className="mb-5 min-w-0">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-xs font-medium tracking-wide text-zinc-500 uppercase">{title}</h2>
        {aside ? <div className="text-xs text-zinc-500">{aside}</div> : null}
      </div>
      <div className={cn('grid gap-3', className ?? 'grid-cols-2 lg:grid-cols-4')}>{children}</div>
    </section>
  );
}

/** A progress bar: how much of something is done (e.g. apartments leased for next year). */
export function Meter({ part, whole, label }: { part: number; whole: number; label: string }) {
  const pct = whole === 0 ? 0 : Math.round((part / whole) * 100);
  return (
    <div role="img" aria-label={`${label}: ${part} of ${whole}`} className="h-2 w-full overflow-hidden rounded-full bg-zinc-100">
      <div className="h-full rounded-full bg-emerald-600" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-zinc-900">{children ?? '—'}</dd>
    </div>
  );
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">{children}</dl>;
}

export function PageLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-medium text-zinc-900 underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}

/** Filter chips: links that set one query value. */
export function Chips({ items, current }: { items: { label: string; href: string; key: string; count?: number }[]; current: string }) {
  return (
    <nav className="flex flex-wrap gap-1" aria-label="Filter">
      {items.map((item) => (
        <Link key={item.key} href={item.href} aria-current={item.key === current ? 'page' : undefined} className={buttonClass({ variant: item.key === current ? 'primary' : 'ghost', size: 'sm' })}>
          {item.label}
          {item.count != null ? <span className="ml-1 tabular-nums opacity-70">{item.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

export function SearchBox({ action, q, placeholder, hidden }: { action: string; q?: string; placeholder: string; hidden?: Record<string, string | undefined> }) {
  return (
    <form action={action} className="flex gap-2">
      {Object.entries(hidden ?? {}).map(([name, value]) => (value ? <input key={name} type="hidden" name={name} value={value} /> : null))}
      <input name="q" defaultValue={q ?? ''} placeholder={placeholder} aria-label={placeholder} className={`${inputClass} w-72`} />
      <button className={buttonClass({ variant: 'secondary', size: 'md' })}>Search</button>
    </form>
  );
}

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <select className={cn(inputClass, className)} {...props}>
      {children}
    </select>
  );
}

/** The query string of a list page with one value changed (for filters and paging links). */
export function hrefWith(basePath: string, params: Record<string, string | undefined>, change: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...params, ...change })) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `${basePath}?${text}` : basePath;
}

// ---- labels and badges -------------------------------------------------------------------------

export const LEASE_STATUS_LABELS: Record<LeaseStatus, string> = { future: 'Future', current: 'Current', notice: 'Moving out', past: 'Past' };
const LEASE_TONES: Record<LeaseStatus, BadgeTone> = { future: 'blue', current: 'green', notice: 'amber', past: 'neutral' };
export function LeaseStatusBadge({ status }: { status: LeaseStatus }) {
  return <Badge tone={LEASE_TONES[status]}>{LEASE_STATUS_LABELS[status]}</Badge>;
}

export const ROLE_LABELS: Record<PartyRole, string> = { resident: 'Resident', cosigner: 'Co-signer', occupant: 'Occupant' };

export const WORK_ORDER_STATUS_LABELS: Record<WorkOrderStatus, string> = { new: 'New', assigned: 'Assigned', scheduled: 'Scheduled', waiting: 'Waiting', work_done: 'Work done', completed: 'Completed', canceled: 'Canceled' };
const WORK_ORDER_TONES: Record<WorkOrderStatus, BadgeTone> = { new: 'red', assigned: 'blue', scheduled: 'violet', waiting: 'amber', work_done: 'green', completed: 'neutral', canceled: 'neutral' };
export function WorkOrderStatusBadge({ status }: { status: WorkOrderStatus }) {
  return <Badge tone={WORK_ORDER_TONES[status]}>{WORK_ORDER_STATUS_LABELS[status]}</Badge>;
}
export const WORK_ORDER_TYPE_LABELS: Record<WorkOrderType, string> = { resident: 'Resident request', internal: 'Internal', unit_turn: 'Unit turn' };
export const PRIORITY_LABELS: Record<WorkOrderPriority, string> = { urgent: 'Urgent', normal: 'Normal', low: 'Low' };
export function PriorityBadge({ priority }: { priority: WorkOrderPriority }) {
  if (priority === 'normal') return <span className="text-zinc-500">Normal</span>;
  return <Badge tone={priority === 'urgent' ? 'red' : 'neutral'}>{PRIORITY_LABELS[priority]}</Badge>;
}

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  new: 'New', in_review: 'In review', decision_pending: 'Decision pending', approved: 'Approved', denied: 'Denied', canceled: 'Canceled', converting: 'Lease in progress', converted: 'Became a lease',
};
const APPLICATION_TONES: Record<ApplicationStatus, BadgeTone> = { new: 'red', in_review: 'blue', decision_pending: 'amber', approved: 'green', denied: 'neutral', canceled: 'neutral', converting: 'violet', converted: 'neutral' };
export function ApplicationStatusBadge({ status }: { status: ApplicationStatus }) {
  return <Badge tone={APPLICATION_TONES[status]}>{APPLICATION_STATUS_LABELS[status]}</Badge>;
}

/** What a unit is for next lease year. */
export function NextYearBadge({ leased, staying }: { leased: boolean; staying: boolean }) {
  if (!leased) return <Badge tone="red">Open</Badge>;
  return <Badge tone={staying ? 'green' : 'blue'}>{staying ? 'Staying' : 'Leased'}</Badge>;
}

/** "Studio", "2 bed · 1 bath". */
export function bedBath(unit: { bedrooms: number | null; bathrooms: string | null }): string {
  if (unit.bedrooms == null) return '—';
  const beds = unit.bedrooms === 0 ? 'Studio' : `${unit.bedrooms} bed`;
  return unit.bathrooms ? `${beds} · ${Number(unit.bathrooms)} bath` : beds;
}

/** "2026-27" → "2026–27". */
export function yearText(label: string | null | undefined): string {
  return label ? label.replace('-', '–') : '—';
}
