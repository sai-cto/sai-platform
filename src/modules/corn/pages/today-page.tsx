/**
 * TODAY: the first screen. What needs a person, most urgent first, each with one button that does
 * the next thing. Lists show the first few and link to the rest.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { Badge, type BadgeTone } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatWeekday } from '@/ui/format';
import { EmptyState, PageHeader } from '@/ui/layout';
import { advanceAdAction, advanceDedicationAction, advertiserContactedAction, buyerContactedAction, deadlineDoneAction, takeDedicationAction } from '../actions';
import { P } from '../permissions';
import { AREA_LABELS, dueText, sizeLabel } from '../rules';
import type { DatedItem } from '../services/calendar';
import { loadToday, type Short } from '../services/today';
import { formatDay } from './parts';

type Bound = { slug: string; mode: string; base: string };

/** One thing to do: what it is, a line about it, and its button. */
function Item({ href, title, tag, detail, late = false, children }: { href: string | null; title: string; tag?: ReactNode; detail: ReactNode; late?: boolean; children?: ReactNode }) {
  return (
    <li data-testid="today-item" className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-l-4 p-3', late ? 'border-l-red-500' : 'border-l-transparent')}>
      <div className="min-w-0 flex-1 basis-52">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {href ? <Link href={href} className="inline-flex min-h-11 items-center font-semibold break-words text-zinc-900 hover:underline sm:min-h-0">{title}</Link> : <span className="font-semibold break-words text-zinc-900">{title}</span>}
          {tag}
        </p>
        <p className="text-sm text-zinc-600">{detail}</p>
      </div>
      {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
    </li>
  );
}

function List<T>({ id, title, help, tone, list, seeAll, empty, render }: { id: string; title: string; help: string; tone: BadgeTone; list: Short<T>; seeAll: string; empty: string; render: (row: T) => ReactNode }) {
  return (
    <section aria-labelledby={`today-${id}`} data-testid={`today-${id}`} className="min-w-0">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h2 id={`today-${id}`} className="flex items-center gap-2 text-base font-semibold text-zinc-900">
          {title}
          {list.total ? <Badge tone={tone}>{list.total}</Badge> : null}
        </h2>
        {list.total > list.rows.length ? <Link href={seeAll} className="inline-flex min-h-11 shrink-0 items-center text-sm font-medium text-sky-800 hover:underline sm:min-h-0">{`See all ${list.total} →`}</Link> : null}
      </div>
      <p className="mb-2 text-sm text-zinc-600">{help}</p>
      {list.rows.length ? (
        <ul className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-white">{list.rows.map(render)}</ul>
      ) : (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">✓ {empty}</p>
      )}
    </section>
  );
}

function DatedRow({ item, today, bound, canFinish }: { item: DatedItem; today: string; bound: Bound; canFinish: boolean }) {
  const late = item.date < today;
  const href = item.path ? `${bound.base}/${item.path}` : null;
  return (
    <Item href={href} title={item.title} late={late} tag={<Badge tone={late ? 'red' : 'neutral'}>{dueText(item.date, today)}</Badge>} detail={item.deadlineId ? item.detail : `${AREA_LABELS[item.area]} · ${item.detail}`}>
      {item.deadlineId && canFinish ? (
        <ConfirmButton action={deadlineDoneAction.bind(null, bound.slug, bound.mode, item.deadlineId, true)} variant="primary">Mark done</ConfirmButton>
      ) : href ? (
        <Link href={href} className={buttonClass({ variant: 'primary', size: 'sm' })}>Open</Link>
      ) : null}
    </Item>
  );
}

const orderTitle = (row: { orderNumber: string; buyerName: string | null }) => `#${row.orderNumber} ${row.buyerName ?? ''}`.trim();
const contacted = (on: string | null) => (on ? ` · contacted ${formatDay(on)}` : '');

export async function TodayPage({ ctx, basePath }: PortalPageProps) {
  const { today, formDeadline, dedications, ads, late, thisWeek } = await loadToday(ctx);
  const bound: Bound = { slug: ctx.business.slug, mode: ctx.environment, base: basePath };
  const { slug, mode } = bound;
  const canWork = can(ctx, P.dedicationsWrite);
  const canAds = can(ctx, P.adsWrite);
  const canFinish = can(ctx, P.deskWrite);
  const todo = late.total + (dedications ? dedications.fresh.total + dedications.missing.total + dedications.ready.total + (dedications.unmatched ? 1 : 0) : 0) + (ads?.total ?? 0);
  const formLine = !formDeadline ? '' : formDeadline < today ? ` The form was due ${formatDay(formDeadline)}.` : ` The form is due ${formatDay(formDeadline)}.`;

  return (
    <>
      <PageHeader title="Today" description={`${formatWeekday(today)}, ${today.slice(0, 4)}`} />
      <p data-testid="how-to-test-banner" className="mb-5 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
        New here? Read <Link href={`${basePath}/how-to-test`} className="font-medium underline">How to test</Link>: what each tab is for, what to try, and how to send feedback.
      </p>
      {todo === 0 && thisWeek.total === 0 ? (
        <div className="mb-6 rounded-lg border border-emerald-200 bg-emerald-50">
          <EmptyState title="All clear">Nothing needs you right now.</EmptyState>
        </div>
      ) : null}

      <div className="grid gap-x-6 gap-y-7 lg:grid-cols-2">
        <div className="min-w-0 space-y-7">
          {late.total ? (
            <List id="late" title="Late" help="Past the date and not finished." tone="red" list={late} seeAll={`${basePath}/calendar?show=late`} empty="Nothing is late." render={(i) => <DatedRow key={i.key} item={i} today={today} bound={bound} canFinish={canFinish} />} />
          ) : null}
          {dedications ? (
            <>
              <List
                id="new" title="New dedication orders" help="Just paid, and nobody has them yet." tone="blue" list={dedications.fresh} seeAll={`${basePath}/dedications?who=nobody`} empty="Every new order has somebody on it."
                render={(d) => (
                  <Item key={d.id} href={`${basePath}/dedications/${d.id}`} title={orderTitle(d)} detail={`${sizeLabel(d.size)}${d.designHelp ? ' · wants design help' : ''} · paid ${formatDay(d.paidOn)}`}>
                    {canWork ? <ConfirmButton action={takeDedicationAction.bind(null, slug, mode, d.id)} variant="primary">Assign to me</ConfirmButton> : null}
                  </Item>
                )}
              />
              <List
                id="missing" title="Waiting for the buyer’s form" help={`Paid, but no text or photos yet.${formLine} Buyers get their reminder emails automatically.`} tone="amber" list={dedications.missing} seeAll={`${basePath}/dedications?show=missing`} empty="Every buyer has sent the form."
                render={(d) => (
                  <Item key={d.id} href={`${basePath}/dedications/${d.id}`} title={orderTitle(d)} late={Boolean(formDeadline && formDeadline < today)} detail={`${d.buyerEmail ?? 'No email'}${contacted(d.contactedOn)}`}>
                    {canWork ? <ConfirmButton action={buyerContactedAction.bind(null, slug, mode, d.id)} variant="secondary" title="Remembers that you wrote to or called the buyer yourself. Nothing is sent.">I contacted them</ConfirmButton> : null}
                  </Item>
                )}
              />
            </>
          ) : null}
        </div>
        <div className="min-w-0 space-y-7">
          {dedications?.unmatched ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="today-unmatched">
              <p className="font-semibold">{`${dedications.unmatched} form answer${dedications.unmatched === 1 ? '' : 's'} without an order`}</p>
              <p className="mt-0.5">The order number the buyer typed does not match. Pick the right order once and it is fixed.</p>
              <Link href={`${basePath}/dedications/unmatched`} className={buttonClass({ variant: 'primary', size: 'sm', className: 'mt-2' })}>Match them</Link>
            </div>
          ) : null}
          {dedications ? (
            <List
              id="ready" title="Ready to design" help="The form is in. Start the design." tone="violet" list={dedications.ready} seeAll={`${basePath}/dedications?show=form_submitted`} empty="Nothing is waiting for a design."
              render={(d) => (
                <Item key={d.id} href={`${basePath}/dedications/${d.id}`} title={orderTitle(d)} detail={`${sizeLabel(d.size)}${d.designHelp ? ' · wants design help' : ''} · ${d.assignee ?? 'nobody assigned'}`}>
                  {canWork ? <ConfirmButton action={advanceDedicationAction.bind(null, slug, mode, d.id, d.stage)} variant="primary">Start design</ConfirmButton> : null}
                </Item>
              )}
            />
          ) : null}
          {ads ? (
            <List
              id="ads" title="Ads missing files" help="Paid Freshman Register ads with no artwork yet." tone="amber" list={ads} seeAll={`${basePath}/ads?show=paid`} empty="No ad is waiting for files."
              render={(a) => (
                <Item key={a.id} href={`${basePath}/ads/${a.id}`} title={a.advertiser ?? orderTitle(a)} detail={`${a.packageName ?? 'Ad'} · ${a.buyerEmail ?? 'no email'}${contacted(a.contactedOn)}`}>
                  {canAds ? (
                    <>
                      <ConfirmButton action={advanceAdAction.bind(null, slug, mode, a.id, a.stage)} variant="primary">Files received</ConfirmButton>
                      <ConfirmButton action={advertiserContactedAction.bind(null, slug, mode, a.id)} variant="secondary" title="Remembers that you wrote to or called them yourself. Nothing is sent.">I contacted them</ConfirmButton>
                    </>
                  ) : null}
                </Item>
              )}
            />
          ) : null}
          <List id="week" title="Due in the next 7 days" help="Pages, dedications, ads and the team’s deadlines." tone="blue" list={thisWeek} seeAll={`${basePath}/calendar`} empty="Nothing is due this week." render={(i) => <DatedRow key={i.key} item={i} today={today} bound={bound} canFinish={canFinish} />} />
        </div>
      </div>
    </>
  );
}
