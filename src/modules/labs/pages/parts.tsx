/**
 * Small pieces every SAI Labs screen uses: number cards, filter chips, state dots and badges,
 * facts, links, the owner field and the date helpers.
 */
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { formatDay, formatMoney } from '@/ui/format';
import { Field, inputClass } from '@/ui/layout';
import { CLIENT_STATUSES, INVOICE_STATUSES, MONITOR_KINDS, MONITOR_STATES, SERVICE_LINES, daysBetween, inDays, labelOf } from '../rules';
import type { ClientStatus, InvoiceStatus, MonitorKind, MonitorState, ServiceLine } from '../types';

export { formatDay, formatMoney };

/** One headline number; the whole card opens the list behind it. */
export function NumberCard({ label, value, hint, href, tone, testId }: { label: string; value: string; hint?: ReactNode; href?: string; tone?: 'red' | 'amber' | 'green'; testId?: string }) {
  const body = (
    <>
      <div className="text-xs font-medium text-zinc-600">{label}</div>
      <div data-testid={testId} className={cn('mt-1 truncate text-xl font-semibold tracking-tight tabular-nums underline-offset-4', href && 'group-hover:underline', tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : tone === 'green' ? 'text-emerald-700' : 'text-zinc-900')}>
        {value}
      </div>
      {hint ? <div className="mt-0.5 truncate text-xs text-zinc-600">{hint}</div> : null}
    </>
  );
  const box = 'group block min-w-0 rounded-lg border border-zinc-200 bg-white px-4 py-3 shadow-xs';
  return href ? <Link href={href} className={cn(box, 'transition-colors hover:border-zinc-400')}>{body}</Link> : <div className={box}>{body}</div>;
}

export const NumberRow = ({ children }: { children: ReactNode }) => <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">{children}</div>;

/** The query string of a list page with one value changed (for filters and paging links). */
export function hrefWith(basePath: string, params: Record<string, string | undefined>, change: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...params, ...change })) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `${basePath}?${text}` : basePath;
}

/** Filter chips: links that set one query value. */
export function Chips({ items, current, label = 'Show' }: { items: { label: string; href: string; key: string; count?: number }[]; current: string; label?: string }) {
  return (
    <nav className="flex flex-wrap gap-1" aria-label={label}>
      {items.map((item) => (
        <Link key={item.key} href={item.href} aria-current={item.key === current ? 'page' : undefined} className={buttonClass({ variant: item.key === current ? 'primary' : 'ghost', size: 'sm' })}>
          {item.label}
          {item.count != null ? <span className="ml-1 tabular-nums opacity-70">{item.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

/** A search box that keeps the page's other filters. */
export function SearchBox({ action, params, placeholder, label }: { action: string; params: Record<string, string | undefined>; placeholder: string; label: string }) {
  return (
    <form action={action} method="get" className="flex min-w-0 flex-1 gap-2 sm:max-w-sm" role="search">
      {Object.entries(params).map(([k, v]) => (k !== 'q' && v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <label className="sr-only" htmlFor="labs-search">{label}</label>
      <input id="labs-search" name="q" type="search" defaultValue={params.q ?? ''} placeholder={placeholder} className={inputClass} />
      <button type="submit" className={buttonClass({ variant: 'secondary', size: 'md' })}>Search</button>
    </form>
  );
}

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return <select className={cn(inputClass, className)} {...props}>{children}</select>;
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-zinc-600">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-zinc-900">{children ?? '—'}</dd>
    </div>
  );
}

export const Facts = ({ children, half = false }: { children: ReactNode; half?: boolean }) => <dl className={cn('grid grid-cols-2 gap-x-4 gap-y-3', !half && 'sm:grid-cols-3 lg:grid-cols-4')}>{children}</dl>;

/** Monospace, for hostnames, domains, record numbers and Dashlane item names. */
export const Mono = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn('font-mono text-[0.92em] break-all', className)}>{children}</span>;

export function PageLink({ href, children, mono = false }: { href: string; children: ReactNode; mono?: boolean }) {
  return <Link href={href} className={cn('font-medium text-zinc-900 underline-offset-4 hover:underline', mono && 'font-mono text-[0.92em] break-all')}>{children}</Link>;
}

/** A link to another site, always in a new tab. */
export function OutsideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 font-medium break-all text-sky-800 underline-offset-2 hover:underline sm:min-h-0">
      {children}
      <ExternalLink aria-hidden className="size-3.5 shrink-0" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

export const BackLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="inline-flex min-h-11 items-center text-sm text-zinc-600 underline-offset-4 hover:underline sm:min-h-0">← {children}</Link>
);

// ---- states -------------------------------------------------------------------------------------

const STATE_TONES: Record<MonitorState, BadgeTone> = { up: 'green', warn: 'amber', down: 'red', unknown: 'neutral' };
const STATE_DOTS: Record<MonitorState | 'paused', string> = { up: 'bg-emerald-500', warn: 'bg-amber-500', down: 'bg-red-600', unknown: 'bg-zinc-300', paused: 'bg-zinc-300' };

export const StateBadge = ({ state, enabled = true }: { state: MonitorState; enabled?: boolean }) => (enabled ? <Badge tone={STATE_TONES[state]}>{labelOf(MONITOR_STATES, state)}</Badge> : <Badge>Paused</Badge>);

/** A coloured dot with its meaning for screen readers (and as a tooltip). */
export function StateDot({ state, enabled = true, label }: { state: MonitorState; enabled?: boolean; label?: string }) {
  const text = label ?? (enabled ? labelOf(MONITOR_STATES, state) : 'Paused');
  return <span title={text} className={cn('inline-block size-2.5 shrink-0 rounded-full', STATE_DOTS[enabled ? state : 'paused'])}><span className="sr-only">{text}</span></span>;
}

export const kindLabel = (kind: MonitorKind) => labelOf(MONITOR_KINDS, kind);

const CLIENT_TONES: Record<ClientStatus, BadgeTone> = { active: 'green', prospect: 'blue', paused: 'amber', former: 'neutral' };
export const ClientStatusBadge = ({ status }: { status: ClientStatus }) => <Badge tone={CLIENT_TONES[status]}>{labelOf(CLIENT_STATUSES, status)}</Badge>;

const INVOICE_TONES: Record<InvoiceStatus, BadgeTone> = { draft: 'neutral', sent: 'blue', paid: 'green', void: 'neutral' };
export function InvoiceBadge({ status, overdue = false }: { status: InvoiceStatus; overdue?: boolean }) {
  return overdue ? <Badge tone="red">Overdue</Badge> : <Badge tone={INVOICE_TONES[status]}>{labelOf(INVOICE_STATUSES, status)}</Badge>;
}

const LINE_TONES: Record<ServiceLine, BadgeTone> = { website: 'blue', consulting: 'violet', software: 'amber' };
/** The service lines a client uses, as short tags. */
export const LineTags = ({ lines }: { lines: ServiceLine[] }) => (lines.length ? <span className="flex flex-wrap gap-1">{lines.map((l) => <Badge key={l} tone={LINE_TONES[l]}>{labelOf(SERVICE_LINES, l)}</Badge>)}</span> : <span className="text-zinc-500">—</span>);

/** A day with how far away it is; red when past or close. */
export function When({ day, today, warnDays = 14 }: { day: string | null; today: string; warnDays?: number }) {
  if (!day) return <span className="text-zinc-500">—</span>;
  const left = daysBetween(today, day);
  return (
    <span className="whitespace-nowrap">
      {formatDay(day)}
      <span className={cn('block text-xs', left < 0 ? 'font-semibold text-red-700' : left <= warnDays ? 'font-semibold text-amber-800' : 'text-zinc-600')}>{inDays(day, today)}</span>
    </span>
  );
}

/** "$1,200/mo" for a monthly amount. */
export const perMonth = (cents: number) => (cents ? `${formatMoney(cents)}/mo` : '—');

// ---- forms ----------------------------------------------------------------------------------------

/** A free-text name with the team's names offered (platform people are not Labs members, so it is not a fixed list). */
export function PersonField({ id, name, label, team, current, help }: { id: string; name: string; label: string; team: string[]; current: string | null; help?: string }) {
  return (
    <Field label={label} htmlFor={id} help={help}>
      <input id={id} name={name} list={`${id}-team`} defaultValue={current ?? ''} maxLength={80} autoComplete="off" className={inputClass} />
      <datalist id={`${id}-team`}>{team.map((n) => <option key={n} value={n} />)}</datalist>
    </Field>
  );
}

export function TextArea({ id, name, rows = 3, defaultValue, placeholder, maxLength }: { id: string; name: string; rows?: number; defaultValue?: string | null; placeholder?: string; maxLength?: number }) {
  return <textarea id={id} name={name} rows={rows} defaultValue={defaultValue ?? ''} placeholder={placeholder} maxLength={maxLength} className={cn(inputClass, 'h-auto py-2 sm:h-auto')} />;
}

/** Goes in every edit form: which version of the record the person was looking at. */
export const SeenAt = ({ row }: { row: { updatedAt: Date } }) => <input type="hidden" name="seenAt" value={row.updatedAt.toISOString()} />;

/** The one rule, said where people type. */
export const NoSecretsHint = () => <p className="text-xs text-zinc-600">Never type a password, key or token here: it is refused. Logins live in Dashlane; add a Dashlane reference that says where.</p>;

/** Cents shown as dollars in a money input. */
export const dollars = (cents: number | null | undefined) => (cents ? (cents / 100).toFixed(2).replace(/\.00$/, '') : '');
