/**
 * HOME. Managers (staff app): the dashboard (today and this week, and what needs a person).
 * Crew (field portal, /field/brss): My visits, today's visits they are on as big cards, and
 * the ones coming up.
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { formatMoney, formatPhone, telHref } from '@/ui/format';
import { Stat } from '@/ui/layout';
import { cn } from '@/ui/cn';
import { APPOINTMENT_TYPE_LABELS, ORDER_TYPE_LABELS } from '../constants';
import { addDays, formatLongDay } from '../rules';
import { isManager, today } from '../services/common';
import { crewPreview, visitsOn, type VisitRow } from '../services/crew';
import { crewChoices, myComingVisits } from '../services/crew-assignments';
import { dashboard } from '../services/manager';
import { AppointmentStatusBadge, BrssBanner, Empty, Loadable, Section, TestBadge, TypeDot } from './parts';

export async function HomePage(props: PortalPageProps) {
  if (!isManager(props.ctx)) return <TodayVisits {...props} />;
  const { basePath, ctx } = props;
  return (
    <div className="space-y-6">
      <BrssBanner
        title="Dashboard"
        subtitle={formatLongDay(today())}
        actions={
          <>
            <Link href={`${basePath}/today`} className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium hover:bg-zinc-50 sm:h-9" data-testid="open-crew-today">
              Crew view
            </Link>
            <Link href={`${basePath}/orders/new`} className="inline-flex h-11 items-center rounded-md bg-[#B31B1B] px-3 text-sm font-semibold text-on-accent hover:bg-[#8F1515] sm:h-9" data-testid="new-order">
              New order
            </Link>
          </>
        }
      />
      <Loadable load={() => dashboard(ctx)} what="the dashboard">
        {(d) => (
          <div className="space-y-6" data-testid="brss-dashboard">
            <section aria-label="Today" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile href={`${basePath}/calendar`} label="Pickups today" value={d.today.pickups} hint={`${d.week.pickups} this week`} />
              <Tile href={`${basePath}/calendar`} label="Deliveries today" value={d.today.deliveries} hint={`${d.week.deliveries} this week`} />
              <Tile href={`${basePath}/calendar`} label="Supplies drop-offs today" value={d.today.supplies} hint={`${d.week.supplies} this week`} />
              <Tile href={`${basePath}/calendar`} label="Packing visits today" value={d.today.packing} hint={`${d.week.packing} this week`} />
            </section>
            <Section title="Needs attention" tone="amber">
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="needs-attention">
                <Attention href={`${basePath}/appointments?status=unconfirmed&from=${d.day}`} label="Appointments to confirm" n={d.unconfirmed} testId="attention-unconfirmed" />
                <Attention href={`${basePath}/orders?unpaid=1`} label="Orders with unpaid charges" n={d.unpaidOrders} detail={d.unpaidOrders ? `${formatMoney(d.unpaidCents)} outstanding` : undefined} testId="attention-unpaid" />
                <Attention href={`${basePath}/items?missing=1`} label="Items missing a location" n={d.missingLocations} testId="attention-missing" />
                <Attention href={`${basePath}/moves?status=new`} label="New campus move requests" n={d.newMoveRequests} testId="attention-moves" />
                <Attention href={`${basePath}/reports?report=storage`} label="Storage ending in 14 days or overdue" n={d.storageEnding} testId="attention-storage" />
                <Attention href={`${basePath}/issues?open=1`} label="Open issues and errors" n={d.openIssues} testId="attention-issues" />
              </ul>
            </Section>
          </div>
        )}
      </Loadable>
      <Section title="Today's visits" flush>
        <VisitList ctx={ctx} basePath={basePath} day={today()} />
      </Section>
    </div>
  );
}

function Tile({ href, label, value, hint }: { href: string; label: string; value: number; hint: string }) {
  return (
    <Link href={href} className="block rounded-lg border border-zinc-200 bg-white shadow-xs hover:border-[#B31B1B]">
      <Stat label={label} value={value} hint={hint} />
    </Link>
  );
}

function Attention({ href, label, n, detail, testId }: { href: string; label: string; n: number; detail?: string; testId: string }) {
  return (
    <li>
      <Link href={href} data-testid={testId} className={cn('flex min-h-14 items-center justify-between gap-3 rounded-md border px-3 py-2 hover:bg-white', n > 0 ? 'border-amber-300 bg-amber-50/50' : 'border-zinc-200')}>
        <span className="text-sm text-zinc-800">
          {label}
          {detail ? <span className="block text-xs text-zinc-600">{detail}</span> : null}
        </span>
        <span className={cn('text-2xl font-semibold tabular-nums', n > 0 ? 'text-[#B31B1B]' : 'text-zinc-400')}>{n}</span>
      </Link>
    </li>
  );
}

/**
 * The crew app's home (field portal): today's visits this person is on, then the ones coming up
 * in the next two weeks (opened on the day). A manager here sees all of today's visits.
 */
export async function CrewHome({ ctx, basePath }: PortalPageProps) {
  const manager = isManager(ctx);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <BrssBanner title={manager ? 'Today: every visit' : 'My visits today'} subtitle={formatLongDay(today())} />
      <VisitList ctx={ctx} basePath={basePath} day={today()} big />
      {manager ? null : (
        <Section title="Coming up (next two weeks)" flush>
          <Loadable load={() => myComingVisits(ctx)} what="your coming visits">
            {(rows) => <ComingList rows={rows} empty="A manager adds you to visits; they show here." />}
          </Loadable>
        </Section>
      )}
      {manager ? (
        <Section title="See the crew app as…" flush>
          <Loadable load={() => crewChoices(ctx)} what="the crew">
            {(people) =>
              people.length === 0 ? (
                <Empty title="Nobody can use the crew app yet" compact>
                  Add staff in Settings › People and access.
                </Empty>
              ) : (
                <ul className="divide-y divide-zinc-100" data-testid="crew-preview-links">
                  {people.map((p) => (
                    <li key={p.userId}>
                      <Link href={`${basePath}/as/${p.userId}`} className="flex min-h-11 items-center px-4 py-2 text-sm text-zinc-900 hover:bg-zinc-50">
                        {p.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              )
            }
          </Loadable>
        </Section>
      ) : null}
      <p className="text-center text-sm text-zinc-500">
        <Link href={`${basePath}/find-item`} className="inline-flex min-h-11 items-center underline" data-testid="find-item-link">
          Find an item by number to set its location
        </Link>
      </p>
    </div>
  );
}

type ComingRow = Awaited<ReturnType<typeof myComingVisits>>[number];

function ComingList({ rows, empty }: { rows: ComingRow[]; empty: string }) {
  return rows.length === 0 ? (
    <Empty title="Nothing else yet" compact>
      {empty}
    </Empty>
  ) : (
    <ul className="divide-y divide-zinc-100" data-testid="coming-visits">
      {rows.map((a) => (
        <li key={a.id} className="px-4 py-3 text-sm" data-testid="coming-visit">
          <span className="block font-medium text-zinc-900">
            {a.day ? formatLongDay(a.day) : 'No date'} · {a.timeWindow ?? 'No time'} · <TypeDot type={a.type} />
          </span>
          <span className="block text-zinc-600">{[a.building, a.room ? `room ${a.room}` : null, a.address1].filter(Boolean).join(', ') || 'No address'}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Managers: the crew app as one crew member sees it (read-only), from "See the crew app as…".
 * Opening a visit from here opens it as the manager: nothing is done as the crew member.
 */
export async function CrewPreviewPage({ ctx, basePath, params }: PortalPageProps) {
  const view = await crewPreview(ctx, params.userId ?? '');
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div role="note" data-testid="crew-preview-bar" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-300 bg-sky-50 px-4 py-2 text-sm text-sky-950">
        <span>
          You are seeing the crew app as <strong>{view.member.name}</strong>. Only looking: a visit you open opens as you.
        </span>
        <Link href={basePath} className="inline-flex min-h-11 items-center font-medium underline">
          Back to every visit
        </Link>
      </div>
      <BrssBanner title={`${view.member.name}: visits today`} subtitle={formatLongDay(view.day)} />
      <VisitCards rows={view.rows} basePath={basePath} big empty={`${view.member.name} is not on any visit today.`} />
      <Section title="Coming up (next two weeks)" flush>
        <ComingList rows={view.coming} empty={`${view.member.name} is not on any other visit yet.`} />
      </Section>
    </div>
  );
}

/** Managers: the day's visits, one big card each, for any day (?day=). */
export async function TodayVisits({ ctx, basePath, searchParams }: PortalPageProps) {
  const manager = isManager(ctx);
  const day = manager && searchParams.day ? searchParams.day : today();
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <BrssBanner title="Today" subtitle={formatLongDay(day)} />
      {manager ? (
        <nav aria-label="Day" className="flex gap-2">
          <Link className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm" href={`${basePath}/today?day=${addDays(day, -1)}`}>
            ← Day before
          </Link>
          <Link className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm" href={`${basePath}/today?day=${addDays(day, 1)}`}>
            Next day →
          </Link>
        </nav>
      ) : null}
      <VisitList ctx={ctx} basePath={basePath} day={day} big />
      <p className="text-center text-sm text-zinc-500">
        <Link href={`${basePath}/find-item`} className="inline-flex min-h-11 items-center underline" data-testid="find-item-link">
          Find an item by number to set its location
        </Link>
      </p>
    </div>
  );
}

function VisitList({ ctx, basePath, day, big = false }: { ctx: PortalPageProps['ctx']; basePath: string; day: string; big?: boolean }) {
  const empty = big ? (isManager(ctx) ? 'Nothing is booked.' : 'You are not on any visit today. Check with a manager if you expected one.') : 'Nothing is booked for today.';
  return (
    <Loadable load={() => visitsOn(ctx, day)} what="today's visits">
      {({ rows }) => <VisitCards rows={rows} basePath={basePath} big={big} empty={empty} />}
    </Loadable>
  );
}

function VisitCards({ rows, basePath, big, empty }: { rows: VisitRow[]; basePath: string; big: boolean; empty: string }) {
  return (
    rows.length === 0 ? (
      <Empty title="No visits on this day" compact={!big}>
        {empty}
      </Empty>
    ) : (
      <ul className={cn(big ? 'space-y-3' : 'divide-y divide-zinc-100')} data-testid="visit-list">
        {rows.map(({ appointment: a, orderNumber, orderTypes, isTest, crew }) => (
          <li key={a.id}>
            <Link
              href={`${basePath}/visits/${a.id}`}
              data-testid="visit-card"
              className={cn('flex items-start justify-between gap-3', big ? 'min-h-20 rounded-lg border-2 border-zinc-200 bg-white p-4 shadow-xs active:bg-zinc-50' : 'px-4 py-3 hover:bg-zinc-50')}
            >
              <span className="min-w-0">
                <span className={cn('block font-semibold text-zinc-900', big && 'text-lg')}>
                  {a.timeWindow ?? 'No time'} · <TypeDot type={a.type} />
                </span>
                <span className="block text-sm text-zinc-700">
                  {[a.building, a.room ? `room ${a.room}` : null, a.address1].filter(Boolean).join(', ') || 'No address'}
                </span>
                <span className="block text-sm text-zinc-600">
                  {a.contactName ?? 'Customer'}
                  {a.contactPhone ? ` · ${formatPhone(a.contactPhone)}` : ''}
                </span>
                <span className="block text-xs text-zinc-500">
                  Order {orderNumber ?? '—'} · {(orderTypes ?? []).map((t) => ORDER_TYPE_LABELS[t]).join(', ')}
                  {a.estimatedBoxes != null || a.estimatedNonBoxed != null ? ` · est. ${a.estimatedBoxes ?? 0} boxes, ${a.estimatedNonBoxed ?? 0} non-boxed` : ''}
                </span>
                <span className="block text-xs text-zinc-500" data-testid="visit-crew">
                  Crew: {crew.length ? crew.join(', ') : 'nobody yet'}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <AppointmentStatusBadge status={a.status} />
                {isTest ? <TestBadge /> : null}
              </span>
            </Link>
            {big && a.contactPhone ? (
              <a href={telHref(a.contactPhone)} className="mt-1 inline-flex min-h-11 items-center px-1 text-sm text-[#B31B1B] underline">
                Call {APPOINTMENT_TYPE_LABELS[a.type].toLowerCase()} contact
              </a>
            ) : null}
          </li>
        ))}
      </ul>
    )
  );
}
