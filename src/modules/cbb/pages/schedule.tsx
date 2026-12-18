/** SCHEDULE: a week at a glance and one day in walking order, with what to load. The STOP page is what the crew opens at the door. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { formatDay, formatWeekday } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, inputClass } from '@/ui/layout';
import { areaOf } from '../../_shared/campus/dorms';
import { BackLink, Chips, ContactButtons, Notice, hrefWith } from '../../_shared/kit/kit';
import { PhotoField } from '../../_shared/kit/photo-field';
import { photosOf } from '../../_shared/kit/photos';
import { addDays, dayDistance, isDay, weekStart } from '../../_shared/shop/days';
import { plural } from '../../_shared/shop/text';
import { completeVisitAction, missVisitAction } from '../actions';
import { loadList, type Bed, type Visit } from '../board';
import { P } from '../permissions';
import { CONDITIONS, conditionLabel, sizeLabel, visitNoun } from '../rules';
import { byDoor, loadBeds, todayIn } from '../services/beds';
import { VISIT_PHOTO, getVisit, stopsBetween } from '../services/visits';
import { bedLine, bedName, orderAddress, placeOf, windowOf } from './parts';

type Stop = { visit: Visit; bed: Bed };
const byWindow = (a: Stop, b: Stop) => byDoor(a.bed, b.bed) || (a.visit.windowStart ?? '').localeCompare(b.visit.windowStart ?? '');

async function load({ ctx, searchParams }: PortalPageProps) {
  return withScope(ctx, P.rentalsRead, async (s) => {
    const today = todayIn(s);
    const day = isDay(searchParams.day) ? searchParams.day : today;
    const beds = await loadBeds(s, today);
    const byId = new Map(beds.map((b) => [b.rental.id, b]));
    const first = weekStart(day);
    const week = await stopsBetween(s, first, addDays(first, 6));
    const stops = week.filter((v) => v.day === day).flatMap((visit): Stop[] => (byId.has(visit.rentalId) ? [{ visit, bed: byId.get(visit.rentalId)! }] : []));
    return { today, day, beds, stops, week: week.filter((v) => byId.has(v.rentalId)) };
  });
}

function Week({ day, today, week, path }: { day: string; today: string; week: Visit[]; path: string }) {
  const first = weekStart(day);
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
  const step = (by: number, label: string) => <Link href={hrefWith(path, { day: addDays(day, by) })} className={buttonClass({ variant: 'ghost', size: 'sm' })}>{label}</Link>;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-zinc-900">Week of {formatDay(first)}</h2>
        <span className="flex gap-1">{step(-7, '← Earlier')}{day !== today ? <Link href={path} className={buttonClass({ variant: 'ghost', size: 'sm' })}>Today</Link> : null}{step(7, 'Later →')}</span>
      </div>
      <nav aria-label="Days" className="grid grid-cols-7 gap-1">
        {days.map((d) => {
          const n = week.filter((v) => v.day === d).length;
          return (
            <Link key={d} href={hrefWith(path, { day: d })} aria-current={d === day ? 'date' : undefined} className={cn('flex min-h-16 flex-col items-center justify-center rounded-md border px-1 py-1.5 text-center', d === day ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-800 hover:border-zinc-400')}>
              <span className="text-xs">{formatWeekday(d).slice(0, 3)}{d === today ? ' ·' : ''}</span>
              <span className="text-base font-semibold tabular-nums">{Number(d.slice(8))}</span>
              <span className={cn('text-xs', !n && 'opacity-60')}>{n ? plural(n, 'stop') : '–'}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

function StopRow({ stop, base }: { stop: Stop; base: string }) {
  const { visit, bed } = stop;
  return (
    <li data-testid="stop-row">
      <Link href={`${base}/schedule/${visit.id}`} className={cn('flex min-h-16 items-center gap-3 p-3 hover:bg-zinc-50', visit.status !== 'scheduled' && 'opacity-70')}>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-zinc-900">{bed.rental.room ? `Room ${bed.rental.room}` : 'Room missing'} <Badge tone={visit.kind === 'delivery' ? 'blue' : 'violet'}>{visitNoun(visit.kind)}</Badge>{visit.status === 'done' ? <Badge tone="green">Done</Badge> : visit.status === 'missed' ? <Badge tone="red">Missed</Badge> : null}</span>
          <span className="block text-sm text-zinc-600">{bedName(bed)} · {bedLine(bed)}</span>
          <span className="block text-sm text-zinc-600">{windowOf(visit)}{visit.crew ? ` · ${visit.crew}` : ''}</span>
        </span>
        <span aria-hidden className="text-xl text-zinc-400">›</span>
      </Link>
    </li>
  );
}

export async function SchedulePage(props: PortalPageProps) {
  const { ctx, basePath, searchParams } = props;
  const { today, day, beds, stops, week } = await load(props);
  const path = `${basePath}/schedule`;
  const crews = [...new Set(stops.flatMap((x) => (x.visit.crew ? [x.visit.crew] : [])))].sort();
  const who = crews.includes(searchParams.crew ?? '') ? searchParams.crew! : '';
  const shown = stops.filter((x) => !who || x.visit.crew === who).sort(byWindow);
  const open = shown.filter((x) => x.visit.status === 'scheduled');
  const load_ = loadList(open.filter((x) => x.visit.kind === 'delivery').map((x) => x.bed));
  const pickups = open.filter((x) => x.visit.kind === 'pickup').length;
  const buildings = [...new Set(shown.map((x) => x.bed.rental.building ?? 'No building yet'))];
  const toPlan = beds.filter((b) => b.toSchedule).length;

  return (
    <div className="space-y-4">
      <PageHeader title="Schedule" actions={toPlan && can(ctx, P.rentalsWrite) ? <Link href={`${basePath}/rentals?show=to-schedule`} className={buttonClass({ variant: 'primary' })}>Plan {plural(toPlan, 'bed')}</Link> : null} />
      <Week day={day} today={today} week={week} path={path} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-zinc-900">{formatWeekday(day)} <span className="font-normal text-zinc-600">({dayDistance(day, today)})</span></h2>
        {crews.length > 1 ? <Chips label="Crew" current={who} items={[{ key: '', label: 'Everyone', href: hrefWith(path, { day }) }, ...crews.map((c) => ({ key: c, label: c, href: hrefWith(path, { day, crew: c }) }))]} /> : null}
      </div>
      {open.length ? (
        <Notice tone="sky" title={load_.length ? `Load: ${load_.map((r) => `${r.count} ${r.size}`).join(', ')}` : 'Nothing to load, pickups only'} testId="load-list">{pickups ? `Leave room for ${plural(pickups, 'bed')} coming back.` : `${plural(open.length, 'stop')} to go.`}</Notice>
      ) : null}
      {shown.length === 0 ? (
        <Card><EmptyState title="Nothing planned for this day">{toPlan ? `${plural(toPlan, 'bed is', 'beds are')} waiting for a day. Choose them under Rentals.` : 'Every bed that needs a visit has one.'}</EmptyState></Card>
      ) : buildings.map((building) => (
        <section key={building} aria-label={building}>
          <h3 className="mb-1 text-sm font-semibold text-zinc-900">{building} <span className="font-normal text-zinc-600">{areaOf(building) === 'Other address' ? '' : areaOf(building)}</span></h3>
          <ul className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-white">{shown.filter((x) => (x.bed.rental.building ?? 'No building yet') === building).map((x) => <StopRow key={x.visit.id} stop={x} base={basePath} />)}</ul>
        </section>
      ))}
    </div>
  );
}

// ---- one stop, at the door --------------------------------------------------------------------------

const BIG = '[&_button[type=submit]]:h-12 [&_button[type=submit]]:w-full [&_button[type=submit]]:text-base';

function Finish({ visit, bind }: { visit: Visit; bind: readonly [string, string] }) {
  const delivery = visit.kind === 'delivery';
  return (
    <div className={BIG}>
      <ActionForm action={completeVisitAction.bind(null, ...bind, visit.id)} submitLabel={delivery ? 'Delivered and set up' : 'Picked up'}>
        <div className="space-y-4">
          {delivery ? null : (
            <fieldset>
              <legend className="mb-1 text-sm font-medium text-zinc-900">What shape is the bed in?</legend>
              <div className="grid grid-cols-2 gap-2">
                {CONDITIONS.map((c) => (
                  <label key={c.key} className="flex min-h-14 cursor-pointer items-center gap-2 rounded-md border border-zinc-300 p-2 has-checked:border-zinc-900 has-checked:bg-zinc-100">
                    <input type="radio" name="condition" value={c.key} required className="size-5 shrink-0 accent-zinc-900" />
                    <span className="text-sm"><span className="block font-medium text-zinc-900">{c.label}</span><span className="text-xs text-zinc-600">{c.help}</span></span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <PhotoField label={delivery ? 'Photo of the bed, set up' : 'Photo of the bed'} />
          <Field label="Note (optional)" htmlFor="stop-note"><input id="stop-note" name="note" maxLength={500} className={inputClass} /></Field>
        </div>
      </ActionForm>
    </div>
  );
}

function Missed({ visit, bind }: { visit: Visit; bind: readonly [string, string] }) {
  return (
    <details className="rounded-lg border border-zinc-200 bg-white">
      <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-medium text-zinc-900">Could not do it</summary>
      <div className={cn('border-t border-zinc-200 p-4', BIG)}>
        <ActionForm action={missVisitAction.bind(null, ...bind, visit.id)} submitLabel="Save as missed" submitVariant="secondary">
          <div className="space-y-4">
            <Field label="What happened?" htmlFor="miss-reason"><input id="miss-reason" name="reason" list="miss-reasons" required maxLength={500} placeholder="Nobody home" className={inputClass} /></Field>
            <datalist id="miss-reasons"><option value="Nobody home" /><option value="Could not get into the building" /><option value="Student asked for another day" /><option value="Wrong room" /></datalist>
            <PhotoField label="Photo of the door (optional)" />
          </div>
        </ActionForm>
      </div>
    </details>
  );
}

export async function StopPage({ ctx, params, basePath }: PortalPageProps) {
  const bind = [ctx.business.slug, ctx.environment] as const;
  const { visit, bed, today, rest, photos } = await withScope(ctx, P.rentalsRead, async (s) => {
    const found = await getVisit(s, params.id);
    const day = (await loadBeds(s)).filter((b) => b.visit?.day === found.visit.day && b.visit.id !== found.visit.id).sort(byDoor);
    return { ...found, today: todayIn(s), rest: day, photos: await photosOf(s, VISIT_PHOTO, found.visit.id) };
  });
  const r = bed.rental;
  const next = rest[0];
  const done = visit.status !== 'scheduled';
  const file = `/console/${ctx.business.slug}/${ctx.environment}/app-file/visit-photo`;
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <BackLink href={`${basePath}/schedule?day=${visit.day}`}>{visit.day === today ? 'Today’s stops' : formatDay(visit.day)}</BackLink>
      <div>
        <p className="text-sm font-medium text-zinc-600">{visitNoun(visit.kind)} · {windowOf(visit)}{visit.crew ? ` · ${visit.crew}` : ''}</p>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">{placeOf(bed)}</h1>
        <p className="mt-1 text-base text-zinc-800">{bedName(bed)}</p>
      </div>
      {!r.building ? <Notice tone="amber" title="No campus address yet" action={<Link href={`${basePath}/rentals/${r.id}`} className={buttonClass({ variant: 'secondary' })}>Open the rental</Link>}>{orderAddress(bed.shipTo) ? `On the order: ${orderAddress(bed.shipTo)}` : 'Call the student.'}</Notice> : null}
      <ContactButtons phone={r.phone} email={r.email} />
      <Card>
        <p className="text-base font-semibold text-zinc-900">{visit.kind === 'delivery' ? 'Bring' : 'Take back'}: {sizeLabel(r.size)}</p>
        <p className="text-sm text-zinc-700">{r.sheets ? (visit.kind === 'delivery' ? 'With a set of sheets.' : 'The order came with sheets.') : 'No sheets on the order.'}</p>
        {r.placeNotes ? <p className="mt-2 text-sm text-zinc-900"><strong>Getting there:</strong> {r.placeNotes}</p> : null}
      </Card>

      {done ? (
        <>
          <Notice tone={visit.status === 'done' ? 'green' : 'amber'} title={visit.status === 'done' ? `${visit.kind === 'delivery' ? 'Delivered' : 'Picked up'}${visit.kind === 'pickup' && r.condition ? `: ${conditionLabel(r.condition).toLowerCase()}` : ''}` : visit.status === 'missed' ? 'Missed' : 'Taken off the schedule'} testId="stop-result">{[visit.finishedBy ? `By ${visit.finishedBy}.` : '', visit.outcomeNote ?? ''].filter(Boolean).join(' ')}</Notice>
          {/* eslint-disable-next-line @next/next/no-img-element -- a private photo, served by the app itself */}
          {photos.map((p) => <img key={p.id} src={`${file}/${p.id}`} alt="Photo from this stop" className="w-full rounded-lg border border-zinc-200" />)}
          <div className="grid gap-2">
            {next ? <Link href={`${basePath}/schedule/${next.visit!.id}`} className={buttonClass({ variant: 'primary', className: 'h-12 text-base' })}>Next: {placeOf(next)}</Link> : <p className="text-center text-sm font-medium text-emerald-800">That was the last stop of the day.</p>}
            <Link href={`${basePath}/rentals/${r.id}`} className={buttonClass({ variant: 'secondary', className: 'h-12 text-base' })}>Open the rental</Link>
          </div>
        </>
      ) : bed.group === 'canceled' ? (
        <Notice tone="red" title="Do not deliver this one">The order was refunded or cancelled.</Notice>
      ) : can(ctx, P.visitsWrite) ? (
        <>
          <Card><Finish visit={visit} bind={bind} /></Card>
          <Missed visit={visit} bind={bind} />
          {next ? <p className="text-center text-sm text-zinc-600">After this: {placeOf(next)}</p> : null}
        </>
      ) : null}
    </div>
  );
}
