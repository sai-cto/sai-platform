/**
 * Small pieces every Cornellian screen uses: number cards, filter chips, the search box, steps
 * (badge, track and the one-click "next step" button), facts, notes and the staff picker.
 */
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import type { BusinessContext } from '@/core/tenancy/context';
import { can } from '@/core/rbac/permissions';
import { ActionForm, type ActionResult } from '@/ui/action-form';
import { Badge, type BadgeTone } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDay, formatRelative } from '@/ui/format';
import { Card, Field, inputClass } from '@/ui/layout';
import { addNoteAction } from '../actions';
import { P } from '../permissions';
import { AD_STEPS, DEDICATION_STEPS, PAGE_STEPS, dueText, stepLabel, type Step } from '../rules';
import type { AdStage, DedicationStage, PageStatus } from '../schema';
import type { NoteRow, NoteSubject } from '../services/notes';

export { formatDay } from '@/ui/format';

/** One headline number; the whole card opens the list behind it. */
export function NumberCard({ label, value, hint, href, tone, testId }: { label: string; value: string; hint?: ReactNode; href?: string; tone?: 'red' | 'amber' | 'green'; testId?: string }) {
  const body = (
    <>
      <div className="text-xs font-medium text-zinc-600">{label}</div>
      <div
        data-testid={testId}
        className={cn('mt-1 truncate text-xl font-semibold tracking-tight tabular-nums underline-offset-4', href && 'group-hover:underline', tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : tone === 'green' ? 'text-emerald-700' : 'text-zinc-900')}
      >
        {value}
      </div>
      {hint ? <div className="mt-0.5 text-xs text-zinc-600">{hint}</div> : null}
    </>
  );
  const box = 'group block min-w-0 rounded-lg border border-zinc-200 bg-white px-4 py-3 shadow-xs';
  return href ? <Link href={href} className={cn(box, 'transition-colors hover:border-zinc-400')}>{body}</Link> : <div className={box}>{body}</div>;
}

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

/** Facts in columns; `half` when the card takes half the page. */
export const Facts = ({ children, half = false }: { children: ReactNode; half?: boolean }) => <dl className={cn('grid grid-cols-2 gap-x-4 gap-y-3', !half && 'sm:grid-cols-3 lg:grid-cols-4')}>{children}</dl>;

export function PageLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="font-medium text-zinc-900 underline-offset-4 hover:underline">{children}</Link>;
}

/** A link to another site, always in a new tab. */
export function OutsideLink({ href, children, button = false }: { href: string; children: ReactNode; button?: boolean }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={button ? buttonClass({ variant: 'secondary', size: 'md' }) : 'inline-flex min-h-11 items-center gap-1 font-medium break-all text-sky-800 underline-offset-2 hover:underline sm:min-h-0'}>
      {children}
      <ExternalLink aria-hidden className="size-3.5 shrink-0" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

export const BackLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="inline-flex min-h-11 items-center text-sm text-zinc-600 underline-offset-4 hover:underline sm:min-h-0">← {children}</Link>
);

// ---- steps -------------------------------------------------------------------------------------------

const DEDICATION_TONES: Record<DedicationStage, BadgeTone> = { paid: 'amber', form_submitted: 'blue', in_design: 'violet', proof_sent: 'violet', approved: 'green', placed: 'neutral' };
const AD_TONES: Record<AdStage, BadgeTone> = { paid: 'amber', files_received: 'blue', in_design: 'violet', approved: 'green', placed: 'neutral' };
const PAGE_TONES: Record<PageStatus, BadgeTone> = { not_started: 'amber', collecting: 'blue', in_design: 'violet', proof: 'violet', done: 'green' };

export const DedicationBadge = ({ stage }: { stage: DedicationStage }) => <Badge tone={DEDICATION_TONES[stage]}>{stepLabel(DEDICATION_STEPS, stage)}</Badge>;
export const AdBadge = ({ stage }: { stage: AdStage }) => <Badge tone={AD_TONES[stage]}>{stepLabel(AD_STEPS, stage)}</Badge>;
export const PageBadge = ({ status }: { status: PageStatus }) => <Badge tone={PAGE_TONES[status]}>{stepLabel(PAGE_STEPS, status)}</Badge>;

/** Where a record stands, all its steps in a row: done ones ticked, the current one filled in. */
export function StepTrack<K extends string>({ steps, current }: { steps: Step<K>[]; current: K }) {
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

/** The one button that moves a record to its next step. */
export function NextButton({ action, label, primary = true, size = 'sm' }: { action: () => Promise<ActionResult>; label: string | null; primary?: boolean; size?: 'sm' | 'md' }) {
  return label ? <ConfirmButton action={action} variant={primary ? 'primary' : 'secondary'} size={size}>{label}</ConfirmButton> : null;
}

export function Due({ day, today, done = false }: { day: string | null; today: string; done?: boolean }) {
  if (!day) return <span className="text-zinc-500">—</span>;
  const late = !done && day < today;
  return (
    <span className="whitespace-nowrap">
      {formatDay(day)}
      {done ? null : <span className={cn('block text-xs', late ? 'font-semibold text-red-700' : 'text-zinc-600')}>{dueText(day, today)}</span>}
    </span>
  );
}

// ---- people and notes --------------------------------------------------------------------------------

/** Who has it. Someone who has left stays listed on the work they already have. */
/** Goes in every edit form: which version of the record the person was looking at. */
export const SeenAt = ({ row }: { row: { updatedAt: Date } }) => <input type="hidden" name="seenAt" value={row.updatedAt.toISOString()} />;

export function AssigneeField({ id, name = 'assignee', label = 'Assigned to', team, current }: { id: string; name?: string; label?: string; team: string[]; current: string | null }) {
  const names = current && !team.includes(current) ? [current, ...team] : team;
  return (
    <Field label={label} htmlFor={id}>
      <Select key={current} id={id} name={name} defaultValue={current ?? ''}>
        <option value="">Nobody yet</option>
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
      </Select>
    </Field>
  );
}

export function Notes({ ctx, subject, notes }: { ctx: BusinessContext; subject: NoteSubject; notes: NoteRow[] }) {
  return (
    <Card title="Notes" tone="amber">
      {can(ctx, P.deskWrite) ? (
        <ActionForm action={addNoteAction.bind(null, ctx.business.slug, ctx.environment, subject)} submitLabel="Add note" submitVariant="secondary">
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
