/** RENTALS: every bed, found and filtered, with the bulk work (plan visits, catch up on records) on the list itself. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { buttonClass } from '@/ui/button';
import { formatDay } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, inputClass } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { Chips, SearchBar, Select, hrefWith } from '../../_shared/kit/kit';
import { SelectBox, SelectionForm, type SelectionAction } from '../../_shared/kit/selection-form';
import { PAGE_SIZE, pageOf, teamNames } from '../../_shared/kit/services';
import { plural } from '../../_shared/shop/text';
import { deliveredEarlierAction, returnedEarlierAction, scheduleAction } from '../actions';
import { FILTERS, countBeds, filterKey, matches, type Bed } from '../board';
import { P } from '../permissions';
import { SIZES } from '../rules';
import { byDoor, loadBeds, todayIn } from '../services/beds';
import { BedBadges, PlanFields, bedLine, bedName, orderAddress, placeOf, type Bind } from './parts';

const CATCH_UP_SIZE = 200;

function Row({ bed, base, today, tick }: { bed: Bed; base: string; today: string; tick: boolean }) {
  const r = bed.rental;
  return (
    <li data-testid="rental-row" className="flex items-start gap-1 p-2 sm:items-center">
      {tick ? <SelectBox id={r.id} label={`${bedName(bed)}, order ${r.orderNumber}`} /> : null}
      <Link href={`${base}/rentals/${r.id}`} className="group grid min-w-0 flex-1 gap-x-4 gap-y-0.5 rounded-md px-2 py-1.5 hover:bg-zinc-50 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)] sm:items-center">
        <span className="min-w-0">
          <span className="block truncate font-semibold text-zinc-900 group-hover:underline">{bedName(bed)}</span>
          <span className="block text-xs text-zinc-600">#{r.orderNumber}{r.ordinal > 1 ? ` · bed ${r.ordinal}` : ''} · {formatDay(r.placedOn)}</span>
        </span>
        <span className="min-w-0 text-sm text-zinc-700">
          <span className="block break-words">{r.building ? placeOf(bed) : (orderAddress(bed.shipTo) ?? placeOf(bed))}</span>
          <span className="block text-xs text-zinc-600">{bedLine(bed)}</span>
        </span>
        <span className="flex flex-wrap gap-1 pt-1 sm:justify-end sm:pt-0"><BedBadges bed={bed} today={today} /></span>
      </Link>
    </li>
  );
}

function actionsFor(filter: string, bind: Bind, team: string[], today: string): SelectionAction[] {
  const earlier = (id: string, label: string) => <Field label={label} htmlFor={id} help="Leave it empty if you do not know."><input id={id} type="date" name="earlierDay" max={today} className={inputClass} /></Field>;
  const plan: SelectionAction = { key: 'plan', label: 'Plan the visit', submitLabel: 'Put on the schedule', fields: <PlanFields id="bulk" team={team} today={today} />, action: scheduleAction.bind(null, ...bind) };
  const delivered: SelectionAction = { key: 'delivered', label: 'Delivered earlier', submitLabel: 'Mark as delivered', fields: earlier('delivered-day', 'Day they were delivered'), action: deliveredEarlierAction.bind(null, ...bind) };
  const returned: SelectionAction = { key: 'returned', label: 'Picked up earlier', submitLabel: 'Mark as picked up', fields: earlier('returned-day', 'Day they were picked up'), action: returnedEarlierAction.bind(null, ...bind) };
  if (filter === 'no-record') return [delivered, plan];
  if (filter === 'to-deliver') return [plan, delivered];
  if (filter === 'with-student' || filter === 'overdue') return [plan, returned];
  if (filter === 'returned' || filter === 'canceled') return [];
  return [plan, delivered, returned];
}

export async function RentalsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const filter = filterKey(searchParams.show);
  const query = searchParams.q ?? '';
  const { today, beds } = await withScope(ctx, P.rentalsRead, async (s) => ({ today: todayIn(s), beds: await loadBeds(s) }));
  const canPlan = can(ctx, P.rentalsWrite);
  const team = canPlan ? await teamNames(ctx) : [];
  const terms = [...new Map(beds.flatMap((b) => (b.term ? [[b.term.key, b.term.label] as const] : []))).entries()];
  const counts = countBeds(beds);
  // A search looks everywhere: somebody on the phone does not know which list they are on.
  const test = FILTERS.find((f) => f.key === filter)!.test;
  const found = beds.filter((b) => (query ? matches(b, query) : test(b)) && (!searchParams.size || b.rental.size === searchParams.size) && (!searchParams.term || b.term?.key === searchParams.term));
  const byBuilding = filter === 'to-schedule' || filter === 'with-student' || searchParams.sort === 'building';
  const sorted = byBuilding ? [...found].sort(byDoor) : found;
  // Catching up on old records is one sweep through the whole list, not page by page.
  const perPage = filter === 'no-record' && !query ? CATCH_UP_SIZE : PAGE_SIZE;
  const page = pageOf(searchParams.page);
  const shown = sorted.slice((page - 1) * perPage, page * perPage);
  const path = `${basePath}/rentals`;
  const keep = { show: filter === 'open' ? undefined : filter, size: searchParams.size, term: searchParams.term, sort: searchParams.sort };
  const actions = canPlan ? actionsFor(query ? 'open' : filter, [ctx.business.slug, ctx.environment], team, today) : [];
  const list = <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-white">{shown.map((b) => <Row key={b.rental.id} bed={b} base={basePath} today={today} tick={actions.length > 0} />)}</ul>;
  const nothing = shown.length ? undefined : <Card><EmptyState title={query ? 'Nothing matches' : 'Nothing here'}>{query ? 'Try the last name, the order number or just the building.' : 'No rentals are in this state right now.'}</EmptyState></Card>;

  return (
    <div className="space-y-4">
      <PageHeader title="Rentals" description="One line per bed. Tick several to plan them together." actions={<a href={hrefWith(`/console/${ctx.business.slug}/${ctx.environment}/app-export/rentals`, { ...keep, q: query })} className={buttonClass({ variant: 'secondary' })}>Download as spreadsheet</a>} />
      <SearchBar action={path} keep={{ show: keep.show, sort: keep.sort }} query={query} placeholder="Name, order number, building, room, phone">
        <label className="sr-only" htmlFor="f-size">Size</label>
        <div className="min-w-0 flex-1 sm:w-32 sm:flex-none"><Select id="f-size" name="size" defaultValue={searchParams.size ?? ''}><option value="">Any size</option>{SIZES.map((x) => <option key={x.key} value={x.key}>{x.short}</option>)}</Select></div>
        {terms.length > 1 ? <><label className="sr-only" htmlFor="f-term">Term</label><div className="min-w-0 flex-1 sm:w-48 sm:flex-none"><Select id="f-term" name="term" defaultValue={searchParams.term ?? ''}><option value="">Any term</option>{terms.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></div></> : null}
      </SearchBar>
      {query ? (
        <p className="text-sm text-zinc-600">{plural(found.length, 'rental')} for “{query}”. <Link href={hrefWith(path, keep)} className="font-medium text-sky-800 hover:underline">Clear the search</Link></p>
      ) : (
        <Chips current={filter} label="Show rentals" items={FILTERS.filter((f) => f.key === 'open' || f.key === filter || counts[f.key] > 0).map((f) => ({ key: f.key, label: f.label, count: counts[f.key], href: hrefWith(path, { ...keep, show: f.key === 'open' ? undefined : f.key }) }))} />
      )}
      {actions.length ? <SelectionForm key={filter} actions={actions} one="bed" many="beds" empty={nothing}>{list}</SelectionForm> : (nothing ?? list)}
      {found.length > perPage ? <Pagination page={page} pageSize={perPage} total={found.length} hrefFor={(n) => hrefWith(path, { ...keep, q: query, page: String(n) })} /> : null}
    </div>
  );
}
