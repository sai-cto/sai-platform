/**
 * Small pieces every BRSS screen uses: the BRSS header mark, badges, form fields, the
 * loading / error wrappers for lists, and the location pickers.
 */
import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { Badge, type BadgeTone } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { Card, EmptyState, Field, inputClass } from '@/ui/layout';
import { APPOINTMENT_STATUS_LABELS, APPOINTMENT_TYPE_LABELS, ARTICLE_STATUS_LABELS, BRAND, ORDER_STATUS_LABELS, ORDER_TYPE_LABELS, ROWS, SECTIONS, TYPE_COLORS, WAREHOUSES } from '../constants';
import { P } from '../permissions';
import type { AppointmentStatus, AppointmentType, ArticleStatus, OrderStatus, OrderType } from '../schema';
import type { ExportList } from '../services/exports';

export { formatDay, formatWeekday } from '@/ui/format';

/** The BRSS mark at the top of the app's main screens (logo and colours from the BRSS site). */
export function BrssBanner({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3" style={{ backgroundColor: BRAND.paper, borderColor: BRAND.kraft }} data-testid="brss-banner">
      <div className="flex min-w-0 items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- a small static logo */}
        <img src="/brss/BRSS_SiteLogoLight.png" alt="Big Red Shipping & Storage" width={40} height={42} className="size-10 shrink-0 rounded" />
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight" style={{ color: BRAND.ink }}>{title}</h1>
          {subtitle ? <p className="text-sm" style={{ color: BRAND.muted }}>{subtitle}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** The BRSS red, for the one main action on a screen. */
export const brandButton = 'inline-flex items-center justify-center gap-1.5 rounded-md px-4 font-semibold text-on-accent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 bg-[#B31B1B] hover:bg-[#8F1515] disabled:opacity-50';

const ORDER_TONES: Record<OrderStatus, BadgeTone> = { open: 'blue', activated: 'green', closed: 'neutral', cancelled: 'red' };
export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <Badge tone={ORDER_TONES[status]}>{ORDER_STATUS_LABELS[status]}</Badge>;
}

const APPOINTMENT_TONES: Record<AppointmentStatus, BadgeTone> = { unconfirmed: 'amber', confirmed: 'blue', truck_en_route: 'violet', completed: 'green', cancelled: 'neutral', no_show: 'red' };
export function AppointmentStatusBadge({ status }: { status: AppointmentStatus }) {
  return <Badge tone={APPOINTMENT_TONES[status]}>{APPOINTMENT_STATUS_LABELS[status]}</Badge>;
}

export function TypeDot({ type }: { type: AppointmentType }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ backgroundColor: TYPE_COLORS[type] }} />
      {APPOINTMENT_TYPE_LABELS[type]}
    </span>
  );
}

export function OrderTypes({ types }: { types: OrderType[] }) {
  return <span className="whitespace-nowrap">{types.map((t) => ORDER_TYPE_LABELS[t]).join(', ')}</span>;
}

export function ItemStatusBadge({ status }: { status: ArticleStatus | null }) {
  if (!status) return <Badge>No status</Badge>;
  const tone: BadgeTone = status === 'stored' ? 'green' : status === 'delivered' || status === 'shipped' ? 'neutral' : status.startsWith('on_truck') ? 'violet' : 'blue';
  return <Badge tone={tone}>{ARTICLE_STATUS_LABELS[status]}</Badge>;
}

export function TestBadge() {
  return <Badge tone="amber">Test order</Badge>;
}

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <select className={cn(inputClass, className)} {...props}>
      {children}
    </select>
  );
}

export function Check({ name, label, defaultChecked, value, testId }: { name: string; label: ReactNode; defaultChecked?: boolean; value?: string; testId?: string }) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-800 sm:min-h-0">
      <input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} data-testid={testId} className="size-5 rounded border-zinc-300 sm:size-4" />
      {label}
    </label>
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
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">{children}</dl>;
}

export function Note({ tone = 'amber', title, children, testId }: { tone?: 'amber' | 'green' | 'red' | 'blue'; title: string; children?: ReactNode; testId?: string }) {
  return (
    <div
      role="note"
      data-testid={testId}
      className={cn(
        'rounded-md border px-3 py-2 text-sm',
        tone === 'green' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : tone === 'red' ? 'border-red-200 bg-red-50 text-red-900' : tone === 'blue' ? 'border-sky-200 bg-sky-50 text-sky-900' : 'border-amber-200 bg-amber-50 text-amber-900',
      )}
    >
      <p className="font-medium">{title}</p>
      {children ? <div className="mt-1 space-y-1">{children}</div> : null}
    </div>
  );
}

/** The marker on every screen where money would move: in this phase, nothing does. */
export function LaterPhase({ children }: { children?: ReactNode }) {
  return (
    <Note tone="blue" title="Payment processing comes in a later phase" testId="later-phase-payments">
      {children ?? 'This records what was paid and how. No card is charged and no money moves.'}
    </Note>
  );
}

/** The query string of a list page with one value changed (for filters and paging links). */
export function hrefWith(basePath: string, params: Record<string, string | undefined>, change: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...params, ...change })) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `${basePath}?${text}` : basePath;
}

/** "Export CSV" on a list: exactly what the list shows. Managers only; every export is logged. */
export function ExportButton({ ctx, list, searchParams }: { ctx: BusinessContext; list: ExportList; searchParams: Record<string, string | undefined> }) {
  if (!can(ctx, P.exports)) return null;
  const href = hrefWith(`/console/${ctx.business.slug}/${ctx.environment}/app-export/${list}`, searchParams, { page: undefined });
  return (
    <a href={href} download data-testid={`export-${list}`} className={buttonClass({ variant: 'secondary' })}>
      <Download aria-hidden className="size-4" />
      Export CSV
    </a>
  );
}

// ---- loading and error states ----------------------------------------------------------------

export function LoadingRows({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" data-testid="brss-loading" className="space-y-2 p-4">
      <span className="sr-only">{label}</span>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-6 animate-pulse rounded bg-zinc-100" />
      ))}
    </div>
  );
}

export function ErrorState({ what }: { what: string }) {
  return (
    <div role="alert" data-testid="brss-error" className="m-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
      <p className="font-medium">Could not load {what}.</p>
      <p className="mt-1">Reload the page to try again. If it keeps happening, use &quot;Send feedback&quot;.</p>
    </div>
  );
}

/**
 * A list that loads on its own: a skeleton while it loads, a clear message if it fails, so a
 * slow or broken list never blanks the whole screen.
 */
export function Loadable<T>({ load, what, children }: { load: () => Promise<T>; what: string; children: (data: T) => ReactNode }) {
  return (
    <Suspense fallback={<LoadingRows label={`Loading ${what}…`} />}>
      <LoadInner load={load} what={what}>
        {children}
      </LoadInner>
    </Suspense>
  );
}

async function LoadInner<T>({ load, what, children }: { load: () => Promise<T>; what: string; children: (data: T) => ReactNode }) {
  let data: T;
  try {
    data = await load();
  } catch {
    return <ErrorState what={what} />;
  }
  return <>{children(data)}</>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div data-testid="brss-empty">
      <EmptyState title={title} action={action}>
        {children}
      </EmptyState>
    </div>
  );
}

// ---- location pickers ------------------------------------------------------------------------

/** Warehouse / Section / Row / Pallet, as big selects (the crew use them on a phone). */
export function LocationFields({ value, idPrefix = 'loc' }: { value?: { warehouse?: string | null; section?: string | null; row?: string | null; pallet?: string | null }; idPrefix?: string }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Field label="Warehouse" htmlFor={`${idPrefix}-warehouse`}>
        <Select id={`${idPrefix}-warehouse`} name="warehouse" defaultValue={value?.warehouse ?? ''} className="h-12 text-base sm:h-9 sm:text-sm">
          <option value="">—</option>
          {WAREHOUSES.map((w) => (
            <option key={w}>{w}</option>
          ))}
        </Select>
      </Field>
      <Field label="Section" htmlFor={`${idPrefix}-section`}>
        <Select id={`${idPrefix}-section`} name="section" defaultValue={value?.section ?? ''} className="h-12 text-base sm:h-9 sm:text-sm">
          <option value="">—</option>
          {SECTIONS.map((w) => (
            <option key={w}>{w}</option>
          ))}
        </Select>
      </Field>
      <Field label="Row" htmlFor={`${idPrefix}-row`}>
        <Select id={`${idPrefix}-row`} name="row" defaultValue={value?.row ?? ''} className="h-12 text-base sm:h-9 sm:text-sm">
          <option value="">—</option>
          {ROWS.map((w) => (
            <option key={w}>{w}</option>
          ))}
        </Select>
      </Field>
      <Field label="Pallet" htmlFor={`${idPrefix}-pallet`}>
        <input id={`${idPrefix}-pallet`} name="pallet" inputMode="numeric" pattern="[0-9]{1,2}" defaultValue={value?.pallet ?? ''} className={cn(inputClass, 'h-12 text-base sm:h-9 sm:text-sm')} />
      </Field>
    </div>
  );
}

export function PageLink({ href, children, testId }: { href: string; children: ReactNode; testId?: string }) {
  return (
    <Link href={href} data-testid={testId} className="font-medium text-[#B31B1B] hover:underline">
      {children}
    </Link>
  );
}

export function Section({ title, children, tone, actions, flush }: { title: string; children: ReactNode; tone?: 'neutral' | 'sky' | 'amber' | 'emerald' | 'violet' | 'rose'; actions?: ReactNode; flush?: boolean }) {
  return (
    <Card title={title} tone={tone} actions={actions} flush={flush}>
      {children}
    </Card>
  );
}
