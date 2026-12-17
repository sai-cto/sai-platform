/** The portal's building blocks: hairlines instead of boxes, one red, pill buttons, big plain type. */
import { cva, type VariantProps } from 'class-variance-authority';
import { ArrowRight, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Info, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { dayInZone } from '../../rules';

const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
/** "Jan 1" for a calendar day, or for a moment as it was in Ithaca. */
export const shortDay = (day: string | Date) => DAY.format(new Date(`${typeof day === 'string' ? day : dayInZone(day)}T00:00:00Z`));

const WHEN = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** "Dec 14, 3:05 PM", Ithaca time. */
export const when = (at: Date) => WHEN.format(at);

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-r-ink';

export const btn = cva(
  `inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full font-r-body font-semibold whitespace-nowrap transition-colors duration-150 disabled:cursor-default disabled:opacity-55 ${FOCUS}`,
  {
    variants: {
      look: {
        main: 'bg-r-red text-on-accent hover:bg-r-red-deep',
        line: 'border border-r-line-2 bg-r-paper text-r-ink hover:border-r-ink',
        quiet: 'text-r-ink underline decoration-r-line-2 decoration-1 underline-offset-4 hover:decoration-r-ink',
      },
      size: { md: 'h-12 px-6 text-[15px]', sm: 'h-11 px-5 text-sm sm:h-10', text: 'min-h-11 px-0 text-sm sm:min-h-0' },
    },
    defaultVariants: { look: 'main', size: 'md' },
  },
);
export type BtnLook = VariantProps<typeof btn>;

export function LinkButton({ look, size, className, ...props }: ComponentProps<typeof Link> & BtnLook) {
  return <Link className={cn(btn({ look, size }), className)} {...props} />;
}

/** A link that opens a file: a plain anchor, so nothing is fetched before it is pressed. */
export function FileLink({ children, className, ...props }: ComponentProps<'a'>) {
  return (
    <a className={cn(`rounded-sm text-sm font-medium text-r-ink underline decoration-r-line-2 decoration-1 underline-offset-4 hover:decoration-r-ink ${FOCUS}`, className)} {...props}>
      {children}
    </a>
  );
}

export function PageHead({ title, children, back }: { title: string; children?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <header className="mb-8 sm:mb-10">
      {back ? (
        <Link href={back.href} className={`-ml-1 mb-3 inline-flex min-h-11 items-center gap-1 rounded-md pr-2 text-sm font-medium text-r-ink-2 hover:text-r-ink sm:min-h-0 ${FOCUS}`}>
          <ChevronLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
          {back.label}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <h1 className="font-r-head text-[28px] leading-tight font-semibold tracking-[-0.015em] text-balance text-r-ink sm:text-[34px]">{title}</h1>
        {children}
      </div>
    </header>
  );
}

export function Section({ title, action, children, className, id }: { title: string; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={cn('scroll-mt-24', className)} id={id}>
      <div className="flex min-h-11 items-center justify-between gap-4 border-b border-r-ink pb-2 sm:min-h-0 sm:pb-3">
        <h2 className="font-r-head text-[17px] font-semibold text-r-ink">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className={`group inline-flex items-center gap-1 rounded-md text-sm font-medium text-r-ink-2 hover:text-r-ink ${FOCUS}`}>
      {children}
      <ArrowRight className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5" strokeWidth={1.75} aria-hidden="true" />
    </Link>
  );
}

/** Rows between hairlines. */
export function Rows({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn('divide-y divide-r-line', className)}>{children}</ul>;
}

/** A row that opens something: title left, meta or amount right. */
export function RowLink({ href, title, sub, right, strong }: { href: string; title: ReactNode; sub?: ReactNode; right?: ReactNode; strong?: boolean }) {
  return (
    <li>
      <Link href={href} className={`group -mx-3 flex min-h-16 items-center gap-4 rounded-lg px-3 py-3 transition-colors duration-150 hover:bg-r-wash ${FOCUS}`}>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[15px] text-r-ink', strong ? 'font-semibold' : 'font-medium')}>{title}</span>
          {sub ? <span className="mt-0.5 block truncate text-sm text-r-ink-2">{sub}</span> : null}
        </span>
        {right ? <span className="shrink-0 text-right text-sm text-r-ink-2">{right}</span> : null}
        <ChevronRight className="size-4 shrink-0 text-r-ink-3" strokeWidth={1.75} aria-hidden="true" />
      </Link>
    </li>
  );
}

/** Label left, value right, for facts and sums. */
export function Fact({ label, children, strong }: { label: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-3 text-[15px]">
      <dt className={strong ? 'font-semibold text-r-ink' : 'text-r-ink-2'}>{label}</dt>
      <dd className={cn('min-w-0 text-right text-r-ink tabular-nums', strong && 'font-semibold')}>{children}</dd>
    </div>
  );
}

export type Tone = 'plain' | 'ok' | 'warn' | 'bad';
const DOT: Record<Tone, string> = { plain: 'bg-r-ink-3', ok: 'bg-r-ok', warn: 'bg-r-warn', bad: 'bg-r-red' };

/** A state in words with a small dot: never colour alone. */
export function Status({ tone = 'plain', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm whitespace-nowrap text-r-ink-2">
      <span className={cn('size-1.5 rounded-full', DOT[tone])} aria-hidden="true" />
      {children}
    </span>
  );
}

/** Nothing here yet: what will be here, and what to do. */
export function Nothing({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="py-8">
      <p className="text-[15px] font-medium text-r-ink">{title}</p>
      {children ? <div className="mt-1 max-w-prose text-[15px] text-r-ink-2">{children}</div> : null}
    </div>
  );
}

const NOTE: Record<Exclude<Tone, 'plain'> | 'info', { Icon: LucideIcon; color: string }> = {
  info: { Icon: Info, color: 'text-r-ink-2' },
  ok: { Icon: CircleCheck, color: 'text-r-ok' },
  warn: { Icon: CircleAlert, color: 'text-r-warn' },
  bad: { Icon: CircleAlert, color: 'text-r-red-ink' },
};

export function Note({ tone = 'info', title, children, action, className }: { tone?: keyof typeof NOTE; title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  const { Icon, color } = NOTE[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cn('flex gap-3 rounded-xl p-4 sm:items-center', tone === 'bad' ? 'bg-r-red-wash' : 'bg-r-wash', className)}>
      <Icon className={cn('mt-0.5 size-5 shrink-0 sm:mt-0', color)} strokeWidth={1.75} aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 text-[15px]">
          <p className="font-medium text-r-ink">{title}</p>
          {children ? <div className="mt-0.5 text-r-ink-2">{children}</div> : null}
        </div>
        {action}
      </div>
    </div>
  );
}

/** The apartment's number the way it hangs by its door. The portal's one signature. */
export function DoorPlate({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' }) {
  const number = name.replace(/^(apt|apartment|unit)\.?\s*/i, '');
  return (
    <span className={cn('inline-flex flex-col items-center overflow-hidden rounded-[6px] bg-[#1c1a19] font-r-head font-semibold text-on-accent tabular-nums', size === 'md' ? 'min-w-[72px] text-[26px]' : 'min-w-11 text-[15px]')}>
      <span className={cn('w-full bg-r-red', size === 'md' ? 'h-1.5' : 'h-1')} aria-hidden="true" />
      <span className={size === 'md' ? 'px-4 pt-2.5 pb-3 leading-none' : 'px-2.5 py-2 leading-none'}>{number}</span>
    </span>
  );
}

// ---- form fields ------------------------------------------------------------------------------

export const inputClass = `block h-12 w-full rounded-[10px] border border-r-line-2 bg-r-paper px-3.5 text-base text-r-ink transition-colors duration-150 placeholder:text-r-ink-3 hover:border-r-ink-3 focus:border-r-ink focus:outline-2 focus:-outline-offset-1 focus:outline-r-ink disabled:opacity-60`;

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-2 block text-[15px] font-medium text-r-ink">
        {label}
      </label>
      {children}
      {hint ? <p className="mt-2 text-sm text-r-ink-2">{hint}</p> : null}
    </div>
  );
}

/** A group of choices with a question above it. */
export function Choices({ legend, hint, children }: { legend: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-3 text-[15px] font-medium text-r-ink">
        {legend}
        {hint ? <span className="mt-0.5 block text-sm font-normal text-r-ink-2">{hint}</span> : null}
      </legend>
      {children}
    </fieldset>
  );
}

/** One radio choice as a full row; the whole row is the target. */
export function Choice({ title, sub, right, className, type = 'radio', ...input }: { title: ReactNode; sub?: ReactNode; right?: ReactNode } & Omit<ComponentProps<'input'>, 'title'>) {
  return (
    <label className={cn('flex min-h-14 cursor-pointer items-center gap-3 rounded-[10px] border border-r-line-2 px-4 py-3 transition-colors duration-150 hover:border-r-ink-3 has-checked:border-r-ink has-checked:bg-r-wash has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-r-ink has-disabled:opacity-55', className)}>
      <input type={type} className="size-[18px] shrink-0 accent-r-red outline-none" {...input} />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium text-r-ink">{title}</span>
        {sub ? <span className="block text-sm text-r-ink-2">{sub}</span> : null}
      </span>
      {right ? <span className="shrink-0 text-right text-[15px] text-r-ink tabular-nums">{right}</span> : null}
    </label>
  );
}
