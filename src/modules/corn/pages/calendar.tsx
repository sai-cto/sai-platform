/**
 * CALENDAR: every date in one month, for dedications, ads, production and the team's own
 * deadlines. A grid on a computer, a list on a phone. Each kind has a word and a symbol as well as
 * its colour. Which kinds show is in the address, so a view can be shared.
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatMonth, formatWeekday } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, inputClass } from '@/ui/layout';
import { addDeadlineAction, deadlineDoneAction } from '../actions';
import { P } from '../permissions';
import { AREA_LABELS, addDays, dueText, weekStart } from '../rules';
import type { DeadlineArea } from '../schema';
import { AREAS, datedItems, isArea, type DatedItem } from '../services/calendar';
import { teamNames, todayFor } from '../services/common';
import { DialogButton } from './dialog-button';
import { AssigneeField, Select, hrefWith } from './parts';

const LOOK: Record<DeadlineArea, { chip: string; symbol: string }> = {
  dedications: { chip: 'border-violet-600 bg-violet-50 text-violet-950', symbol: '♥' },
  ads: { chip: 'border-amber-600 bg-amber-50 text-amber-950', symbol: '◆' },
  production: { chip: 'border-sky-600 bg-sky-50 text-sky-950', symbol: '■' },
  general: { chip: 'border-zinc-500 bg-zinc-50 text-zinc-900', symbol: '●' },
};
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const shiftMonth = (month: string, by: number): string => {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + by);
  return date.toISOString().slice(0, 7);
};

type Props = { item: DatedItem; today: string; base: string; bind: readonly [string, string]; canFinish: boolean };

/** One dated thing in the grid: the chip opens it (or its day in the list below for a deadline). */
function Chip({ item, today, base }: Props) {
  const look = LOOK[item.area];
  const late = !item.done && item.date < today;
  const label = `${AREA_LABELS[item.area]}: ${item.title}. ${item.detail}${item.done ? '. Done' : late ? '. Late' : ''}`;
  return (
    <Link href={item.path ? `${base}/${item.path}` : `#day-${item.date}`} title={label} aria-label={label} className={cn('flex min-w-0 items-baseline gap-1 rounded-r border border-l-4 px-1.5 py-0.5 text-xs leading-tight hover:brightness-95', look.chip, late && 'ring-1 ring-red-500')}>
      <span aria-hidden className="shrink-0">{item.done ? '✓' : look.symbol}</span>
      <span className={cn('truncate', item.done && 'line-through')}>{item.title}</span>
    </Link>
  );
}

function Row({ item, today, base, bind, canFinish }: Props) {
  const look = LOOK[item.area];
  const late = !item.done && item.date < today;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5" data-testid="calendar-item">
      <div className="min-w-0 flex-1 basis-52">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn('inline-flex items-center gap-1 rounded-r border border-l-4 px-1.5 text-xs', look.chip)}><span aria-hidden>{look.symbol}</span>{AREA_LABELS[item.area]}</span>
          {item.path ? <Link href={`${base}/${item.path}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-zinc-900 hover:underline sm:min-h-0">{item.title}</Link> : <span className="text-sm font-semibold text-zinc-900">{item.title}</span>}
          {item.done ? <Badge tone="green">Done</Badge> : <Badge tone={late ? 'red' : 'neutral'}>{dueText(item.date, today)}</Badge>}
        </p>
        <p className="text-sm text-zinc-600 first-letter:uppercase">{item.detail}</p>
      </div>
      {item.deadlineId && canFinish ? <ConfirmButton action={deadlineDoneAction.bind(null, ...bind, item.deadlineId, !item.done)}>{item.done ? 'Not done' : 'Mark done'}</ConfirmButton> : null}
    </li>
  );
}

function Agenda({ items, ...rest }: Omit<Props, 'item'> & { items: DatedItem[] }) {
  const days = [...new Set(items.map((i) => i.date))];
  return (
    <div className="space-y-3">
      {days.map((day) => (
        <Card key={day} flush className={cn('scroll-mt-4', day === rest.today && 'border-zinc-900')}>
          <h3 id={`day-${day}`} className="border-b border-zinc-100 px-3 py-2 text-sm font-semibold text-zinc-900">{day === rest.today ? `Today · ${formatWeekday(day)}` : formatWeekday(day)}</h3>
          <ul className="divide-y divide-zinc-100">{items.filter((i) => i.date === day).map((i) => <Row key={i.key} item={i} {...rest} />)}</ul>
        </Card>
      ))}
    </div>
  );
}

export async function CalendarPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/calendar`;
  const today = todayFor(ctx);
  const onlyLate = searchParams.show === 'late';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(searchParams.month ?? '') ? searchParams.month! : today.slice(0, 7);
  const hidden = new Set((searchParams.hide ?? '').split(',').filter(isArea));
  const first = `${month}-01`;
  const last = addDays(`${shiftMonth(month, 1)}-01`, -1);
  const gridStart = weekStart(first);
  const gridEnd = addDays(weekStart(last), 6);
  const [all, team] = await Promise.all([
    withScope(ctx, P.deskRead, (s) => datedItems(s, onlyLate ? { from: null, to: addDays(today, -1) } : { from: gridStart, to: gridEnd })),
    teamNames(ctx),
  ]);
  const items = all.filter((i) => !hidden.has(i.area) && (!onlyLate || !i.done));
  const inMonth = onlyLate ? items : items.filter((i) => i.date >= first && i.date <= last);
  const shared = { today, base: basePath, bind: [ctx.business.slug, ctx.environment] as const, canFinish: can(ctx, P.deskWrite) };
  const days = Array.from({ length: Math.round((Date.parse(gridEnd) - Date.parse(gridStart)) / 86_400_000) + 1 }, (_, i) => addDays(gridStart, i));
  const params = { month: searchParams.month, hide: [...hidden].join(',') || undefined, show: searchParams.show };
  const toggle = (area: DeadlineArea) => hrefWith(here, params, { hide: AREAS.filter((a) => (a === area ? !hidden.has(a) : hidden.has(a))).join(',') || undefined });
  const arrow = buttonClass({ variant: 'secondary', size: 'sm', className: 'min-w-11 sm:min-w-0' });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Calendar"
        description="Every date for dedications, ads and the yearbook, in one place."
        actions={can(ctx, P.deskWrite) ? (
          <DialogButton label="Add deadline" title="Add a deadline" description="For dates that are not one dedication, ad or page." variant="primary" testId="add-deadline">
            <ActionForm action={addDeadlineAction.bind(null, ...shared.bind)} submitLabel="Add deadline">
              <Field label="What is due" htmlFor="dl-title"><input id="dl-title" name="title" required maxLength={200} placeholder="e.g. Proofs back to the printer" className={inputClass} /></Field>
              <Field label="Date" htmlFor="dl-date"><input id="dl-date" type="date" name="dueOn" required className={inputClass} /></Field>
              <Field label="For" htmlFor="dl-area"><Select id="dl-area" name="area" defaultValue="production">{AREAS.map((a) => <option key={a} value={a}>{AREA_LABELS[a]}</option>)}</Select></Field>
              <AssigneeField id="dl-assignee" team={team} current={null} />
            </ActionForm>
          </DialogButton>
        ) : null}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-zinc-900">{onlyLate ? 'Late' : formatMonth(month)}</h2>
        {onlyLate ? <Link href={here} className={buttonClass({ variant: 'secondary', size: 'sm' })}>Back to the month</Link> : (
          <div className="flex gap-2">
            <Link className={arrow} href={hrefWith(here, params, { month: shiftMonth(month, -1) })} aria-label="Previous month">←</Link>
            <Link className={arrow} href={hrefWith(here, params, { month: undefined })}>This month</Link>
            <Link className={arrow} href={hrefWith(here, params, { month: shiftMonth(month, 1) })} aria-label="Next month">→</Link>
          </div>
        )}
      </div>
      <nav aria-label="Show or hide on the calendar" className="flex flex-wrap gap-2">
        {AREAS.map((area) => (
          <Link key={area} href={toggle(area)} aria-label={`${AREA_LABELS[area]}: ${hidden.has(area) ? 'hidden. Show them.' : 'shown. Hide them.'}`} className={cn('inline-flex min-h-11 items-center gap-1.5 rounded-md border px-2 py-1 text-xs sm:min-h-0', hidden.has(area) ? 'border-dashed border-zinc-300 bg-zinc-50 text-zinc-600 line-through' : 'border-zinc-300 bg-white text-zinc-900')}>
            <span aria-hidden className={cn('inline-flex size-4 items-center justify-center rounded-r border border-l-4 text-[10px] leading-none', LOOK[area].chip)}>{LOOK[area].symbol}</span>
            {AREA_LABELS[area]}
          </Link>
        ))}
      </nav>
      {onlyLate ? null : (
        <div className="hidden overflow-hidden rounded-lg border border-zinc-200 bg-white md:block" data-testid="calendar-grid">
          <div className="grid grid-cols-7 border-b border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-600">{WEEKDAYS.map((d) => <div key={d} className="px-2 py-1.5">{d}</div>)}</div>
          <div className="grid grid-cols-7">
            {days.map((day) => (
              <div key={day} className={cn('min-h-20 min-w-0 space-y-1 border-r border-b border-zinc-100 p-1.5', day.slice(0, 7) !== month && 'bg-zinc-50/60')}>
                <span className={cn('text-xs', day === today ? 'rounded-full bg-zinc-900 px-1.5 text-white' : 'text-zinc-700')}>{Number(day.slice(8))}</span>
                {items.filter((i) => i.date === day).map((i) => <Chip key={i.key} item={i} {...shared} />)}
              </div>
            ))}
          </div>
        </div>
      )}
      {inMonth.length ? <Agenda items={inMonth} {...shared} /> : <Card><EmptyState title={onlyLate ? 'Nothing is late' : 'Nothing is due this month'}>Dates come from dedications, ads and pages with a due date, and from deadlines you add.</EmptyState></Card>}
    </div>
  );
}
