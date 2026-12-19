/**
 * Small pieces the Shopify-fed apps build their own screens from: number cards, filter chips,
 * facts, to-do lists, callouts and progress tracks. No business rules here.
 */
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { ActionForm, type ActionResult } from '@/ui/action-form';
import { Badge, type BadgeTone } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { formatPhone, formatRelative, telHref } from '@/ui/format';
import { Card, inputClass } from '@/ui/layout';

/** One headline number; the whole card opens the list behind it. */
export function NumberCard({ label, value, hint, href, tone, testId }: { label: string; value: string; hint?: ReactNode; href?: string; tone?: 'red' | 'amber' | 'green'; testId?: string }) {
  const color = tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : tone === 'green' ? 'text-emerald-700' : 'text-zinc-900';
  const body = (
    <>
      <div className="text-xs font-medium text-zinc-600">{label}</div>
      <div data-testid={testId} className={cn('mt-1 truncate text-2xl font-semibold tracking-tight tabular-nums underline-offset-4', href && 'group-hover:underline', color)}>{value}</div>
      {hint ? <div className="mt-0.5 text-xs text-zinc-600">{hint}</div> : null}
    </>
  );
  const box = 'group block min-w-0 rounded-lg border border-zinc-200 bg-white px-4 py-3 shadow-xs';
  return href ? <Link href={href} className={cn(box, 'transition-colors hover:border-zinc-400')}>{body}</Link> : <div className={box}>{body}</div>;
}

/** The query string of a list page with some values changed (for filters and paging links). */
export function hrefWith(path: string, params: Record<string, string | undefined>, change: Record<string, string | undefined> = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...params, ...change })) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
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

/** The search box and extra filters above a list. Hidden fields keep the filters already chosen. */
export function SearchBar({ action, keep = {}, query, placeholder, children }: { action: string; keep?: Record<string, string | undefined>; query: string; placeholder: string; children?: ReactNode }) {
  return (
    <form action={action} className="flex flex-wrap items-end gap-2" role="search">
      {Object.entries(keep).map(([name, value]) => (value ? <input key={name} type="hidden" name={name} value={value} /> : null))}
      <div className="min-w-0 flex-1 basis-full sm:basis-56">
        <label htmlFor="list-search" className="sr-only">Search</label>
        <input id="list-search" type="search" name="q" defaultValue={query} placeholder={placeholder} className={inputClass} />
      </div>
      {children}
      <button type="submit" className={buttonClass({ variant: 'secondary' })}>Search</button>
    </form>
  );
}

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return <select className={cn(inputClass, className)} {...props}>{children}</select>;
}

export function Fact({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-zinc-600">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-zinc-900">{children || '—'}</dd>
    </div>
  );
}

/** Facts in columns; `half` when the card takes half the page. */
export const Facts = ({ children, half = false }: { children: ReactNode; half?: boolean }) => <dl className={cn('grid grid-cols-2 gap-x-4 gap-y-3', !half && 'sm:grid-cols-3 lg:grid-cols-4')}>{children}</dl>;

export function PageLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return <Link href={href} className={cn('font-medium text-zinc-900 underline-offset-4 hover:underline', className)}>{children}</Link>;
}

/** A link to another site, always in a new tab. */
export function OutsideLink({ href, children, button = false }: { href: string; children: ReactNode; button?: boolean }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={button ? buttonClass({ variant: 'secondary', size: 'md' }) : 'inline-flex min-h-11 items-center gap-1 font-medium text-sky-800 underline-offset-2 hover:underline sm:min-h-0'}>
      {children}
      <ExternalLink aria-hidden className="size-3.5 shrink-0" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

export const BackLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="inline-flex min-h-11 items-center text-sm text-zinc-600 underline-offset-4 hover:underline sm:min-h-0">← {children}</Link>
);

const mailtoHref = (email: string): string => `mailto:${encodeURIComponent(email).replace('%40', '@')}`;

/** A phone number to tap, or a dash. */
export const PhoneLink = ({ phone }: { phone: string | null | undefined }) => (phone ? <a href={telHref(phone)} className="font-medium text-sky-800 underline-offset-2 hover:underline">{formatPhone(phone)}</a> : <>—</>);
export const EmailLink = ({ email }: { email: string | null | undefined }) => (email ? <a href={mailtoHref(email)} className="font-medium break-all text-sky-800 underline-offset-2 hover:underline">{email}</a> : <>—</>);

/**
 * Big buttons for someone standing in a hallway. `message` opens the person's own messages (or
 * mail) app with the words filled in; they read it and press send themselves. The app sends nothing.
 */
export function ContactButtons({ phone, email, message, subject }: { phone: string | null | undefined; email: string | null | undefined; message?: string; subject?: string }) {
  const big = 'h-12 flex-1 text-base sm:h-10 sm:flex-none sm:px-4 sm:text-sm';
  if (!phone && !email) return <p className="text-sm text-zinc-600">No phone or email on the order.</p>;
  const sms = phone ? `${telHref(phone).replace('tel:', 'sms:')}${message ? `?&body=${encodeURIComponent(message)}` : ''}` : '';
  const mail = email ? `${mailtoHref(email)}${message ? `?subject=${encodeURIComponent(subject ?? '')}&body=${encodeURIComponent(message)}` : ''}` : '';
  return (
    <div className="flex flex-wrap gap-2">
      {phone ? (
        <>
          <a href={telHref(phone)} className={buttonClass({ variant: 'secondary', className: big })}>Call</a>
          <a href={sms} className={buttonClass({ variant: 'secondary', className: big })}>{message ? 'Write a text' : 'Text'}</a>
        </>
      ) : null}
      {email && (!phone || message) ? <a href={mail} className={buttonClass({ variant: 'secondary', className: big })}>{message ? 'Write an email' : 'Email'}</a> : null}
    </div>
  );
}

const NOTICE = {
  amber: 'border-amber-300 bg-amber-50 text-amber-950',
  red: 'border-red-300 bg-red-50 text-red-950',
  sky: 'border-sky-300 bg-sky-50 text-sky-950',
  green: 'border-emerald-300 bg-emerald-50 text-emerald-950',
} as const;

/** One thing to know, with at most one thing to do about it. */
export function Notice({ tone, title, children, action, testId }: { tone: keyof typeof NOTICE; title: string; children?: ReactNode; action?: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className={cn('flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm', NOTICE[tone])}>
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-semibold">{title}</p>
        {children ? <div className="mt-0.5">{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

// ---- to-do lists -------------------------------------------------------------------------------------

export function TodoItem({ href, title, tag, detail, late = false, children }: { href: string | null; title: string; tag?: ReactNode; detail: ReactNode; late?: boolean; children?: ReactNode }) {
  return (
    <li data-testid="todo-item" className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-l-4 p-3', late ? 'border-l-red-500' : 'border-l-transparent')}>
      <div className="min-w-0 flex-1 basis-52">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {href ? <Link href={href} className="inline-flex min-h-11 items-center font-semibold break-words text-zinc-900 hover:underline sm:min-h-0">{title}</Link> : <span className="font-semibold break-words text-zinc-900">{title}</span>}
          {tag}
        </p>
        <div className="text-sm text-zinc-600">{detail}</div>
      </div>
      {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
    </li>
  );
}

/** A to-do list: a title, what it is for, the first few rows and a way to the rest. */
export function TodoList({ id, title, help, tone, total, seeAll, children }: { id: string; title: string; help: string; tone: BadgeTone; total: number; seeAll?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`todo-${id}`} data-testid={`todo-${id}`} className="min-w-0">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h2 id={`todo-${id}`} className="flex items-center gap-2 text-base font-semibold text-zinc-900">
          {title}
          <Badge tone={tone}>{total}</Badge>
        </h2>
        {seeAll ? <Link href={seeAll} className="inline-flex min-h-11 shrink-0 items-center text-sm font-medium text-sky-800 hover:underline sm:min-h-0">See all →</Link> : null}
      </div>
      <p className="mb-2 text-sm text-zinc-600">{help}</p>
      <ul className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-white">{children}</ul>
    </section>
  );
}

/** Where a record stands, all its steps in a row: done ones ticked, the current one filled in. */
export function StepTrack({ steps, current }: { steps: { key: string; label: string }[]; current: string }) {
  const at = steps.findIndex((s) => s.key === current);
  return (
    <ol className="flex flex-wrap gap-x-1 gap-y-2" aria-label="Progress" data-testid="step-track">
      {steps.map((step, i) => (
        <li key={step.key} aria-current={i === at ? 'step' : undefined} className={cn('flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs', i === at ? 'border-zinc-900 bg-zinc-900 font-semibold text-white' : i < at ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-zinc-300 bg-white text-zinc-600')}>
          <span aria-hidden>{i < at ? '✓' : i + 1}</span>
          {step.label}
        </li>
      ))}
    </ol>
  );
}

/** Goes in every edit form: which version of the record the person was looking at. */
export const SeenAt = ({ row }: { row: { updatedAt: Date } }) => <input type="hidden" name="seenAt" value={row.updatedAt.toISOString()} />;

export type NoteRow = { id: string; body: string; authorName: string; createdAt: Date };

export function Notes({ action, notes, canWrite }: { action: (previous: ActionResult | null, form: FormData) => Promise<ActionResult>; notes: NoteRow[]; canWrite: boolean }) {
  return (
    <Card title="Notes" tone="amber">
      {canWrite ? (
        <ActionForm action={action} submitLabel="Add note" submitVariant="secondary">
          <label className="sr-only" htmlFor="note-body">New note</label>
          <textarea id="note-body" name="body" rows={2} maxLength={4000} required placeholder="Anything the next person should know" className={cn(inputClass, 'h-auto py-2 sm:h-auto')} />
        </ActionForm>
      ) : null}
      {notes.length ? (
        <ul className="mt-4 space-y-3">
          {notes.map((n) => (
            <li key={n.id} className="border-l-2 border-zinc-200 pl-3 text-sm">
              <p className="break-words whitespace-pre-wrap text-zinc-900">{n.body}</p>
              <p className="mt-0.5 text-xs text-zinc-600">{n.authorName} · {formatRelative(n.createdAt)}</p>
            </li>
          ))}
        </ul>
      ) : <p className="mt-3 text-sm text-zinc-600">No notes yet.</p>}
    </Card>
  );
}
