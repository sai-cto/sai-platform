import type { ReactNode } from 'react';
import { cn } from './cn';

/** The title row at the top of a page. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900">{title}</h1>
        {description ? (
          <p data-page-description className="mt-1 max-w-2xl text-sm text-zinc-600">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** A bordered white panel, optionally with a title bar. */
/**
 * Section header colours (feedback, Dec 2026: "way more color"). A tinted header with a coloured
 * bar on the left; text stays dark on a light tint, so contrast is unchanged (AA and better).
 */
const CARD_TONES = {
  neutral: 'border-l-zinc-400 bg-zinc-50',
  sky: 'border-l-sky-600 bg-sky-50',
  amber: 'border-l-amber-500 bg-amber-50',
  emerald: 'border-l-emerald-600 bg-emerald-50',
  violet: 'border-l-violet-600 bg-violet-50',
  rose: 'border-l-rose-600 bg-rose-50',
} as const;
export type CardTone = keyof typeof CARD_TONES;

export function Card({
  title,
  description,
  actions,
  children,
  className,
  flush,
  tone = 'neutral',
}: {
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
  tone?: CardTone;
}) {
  return (
    <section className={cn('min-w-0 rounded-lg border border-zinc-200 bg-white shadow-xs', className)}>
      {title ? (
        <header data-card-action className={cn('flex flex-wrap items-center justify-between gap-2 rounded-t-[7px] border-b border-l-4 border-b-zinc-200 px-4 py-2.5', CARD_TONES[tone])}>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
            {description ? <p className="mt-0.5 text-sm text-zinc-600">{description}</p> : null}
          </div>
          {actions}
        </header>
      ) : null}
      <div className={flush ? '' : 'p-4 sm:p-5'}>{children}</div>
    </section>
  );
}

/** One key number. */
export function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white px-4 py-3 shadow-xs">
      <div className="text-xs font-medium text-zinc-600">{label}</div>
      <div className="mt-1 text-xl font-semibold tracking-tight text-zinc-900 tabular-nums">
        {value}
      </div>
      {hint ? <div className="mt-0.5 text-xs text-zinc-600">{hint}</div> : null}
    </div>
  );
}

/** An empty list or page: what it means, and (when there is one) the next thing to do. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div data-testid="empty-state" className="px-4 py-10 text-center">
      <span aria-hidden className="mx-auto mb-2 flex size-9 items-center justify-center rounded-full bg-zinc-100 text-zinc-500">○</span>
      <p className="text-sm font-semibold text-zinc-900">{title}</p>
      {children ? (
        <div className="mx-auto mt-1 max-w-md text-sm text-zinc-600">{children}</div>
      ) : null}
      {action ? <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

/** A table that scrolls sideways on small screens instead of breaking the page. */
export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className={cn('w-full border-collapse text-left text-sm', className)}>
        {children}
      </table>
    </div>
  );
}

export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <th
      scope="col"
      className={cn(
        'border-b border-zinc-200 bg-zinc-50 px-3 py-2.5 text-xs font-semibold whitespace-nowrap text-zinc-600',
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <td className={cn('border-b border-zinc-100 px-3 py-2.5 align-middle text-zinc-800', className)}>
      {children}
    </td>
  );
}

/** Label + control + optional help text, stacked. */
export function Field({
  label,
  htmlFor,
  help,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  help?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={htmlFor} className="mb-1 block text-xs font-medium text-zinc-700">
        {label}
      </label>
      {children}
      {help ? <p className="mt-1 text-xs text-zinc-600">{help}</p> : null}
    </div>
  );
}

export const inputClass =
  'h-11 w-full min-w-0 rounded-md border border-zinc-300 bg-white px-2.5 text-base sm:h-8 sm:text-sm text-zinc-900 placeholder:text-zinc-500 focus-visible:border-zinc-900 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-900 disabled:bg-zinc-50 disabled:text-zinc-500';
