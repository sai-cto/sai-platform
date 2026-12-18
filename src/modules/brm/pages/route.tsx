/** ROUTE: pick what goes out, walk it door by door, and prove each delivery. Made for a phone in one hand. */
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDay, formatTime } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, inputClass } from '@/ui/layout';
import { BackLink, ContactButtons, Notice, Select } from '../../_shared/kit/kit';
import { SelectBox, SelectionForm, type SelectionAction } from '../../_shared/kit/selection-form';
import { teamNames } from '../../_shared/kit/services';
import { plural } from '../../_shared/shop/text';
import { couldNotDeliverAction, deliverAction, finishRunAction, moveDueAction, startRunAction } from '../actions';
import { byArea, byDoor, doorKey, doorsOf, placeOf, type Door, type Read } from '../board';
import { P } from '../permissions';
import { activePackages, getPackage, riskOf, todayIn } from '../services/packages';
import { getRun, openRuns, recentRuns, type OpenRun } from '../services/route';
import { BIG, HandOver, PackageBadges, Section, nameOfPackage, sizeOf, type Bind } from './parts';

function Ready({ packages, base, today, tick }: { packages: Read[]; base: string; today: string; tick: boolean }) {
  const buildings = [...new Set(packages.map((p) => p.building ?? 'Dorm missing'))];
  return (
    <div className="space-y-3">
      {buildings.map((building) => (
        <section key={building} aria-label={building}>
          <h3 className="mb-1 text-sm font-semibold text-zinc-900">{building}</h3>
          <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-white">
            {packages.filter((p) => (p.building ?? 'Dorm missing') === building).map((p) => (
              <li key={p.id} data-testid="ready-row" className="flex items-center gap-1 p-2">
                {tick ? (p.building ? <SelectBox id={p.id} label={`${nameOfPackage(p)}, ${placeOf(p)}`} checked={p.deliverNow} /> : <span className="size-11 shrink-0 sm:size-8" />) : null}
                <Link href={`${base}/packages/${p.id}`} className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md px-2 py-1.5 hover:bg-zinc-50">
                  <span className="min-w-0"><span className="block font-semibold text-zinc-900">{p.room ? `Room ${p.room}` : 'Room missing'} · {nameOfPackage(p)}</span><span className="block text-xs text-zinc-600">{[sizeOf(p), p.carrier, p.shelf && `shelf ${p.shelf}`].filter(Boolean).join(' · ')}</span></span>
                  <span className="flex flex-wrap gap-1"><PackageBadges p={p} today={today} /></span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const RunCard = ({ open, base }: { open: OpenRun; base: string }) => (
  <Link href={`${base}/route/${open.run.id}`} data-testid="open-run" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-sky-500 bg-sky-50 p-4 hover:bg-sky-100">
    <span><span className="block text-base font-semibold text-sky-950">{open.run.runner} is out</span><span className="block text-sm text-sky-900">Since {formatTime(open.run.startedAt)}. {plural(open.packages.length, 'package')} to go, {open.delivered} delivered.</span></span>
    <span className={buttonClass({ variant: 'primary' })}>{open.packages.length ? 'Open the route' : 'Finish the route'}</span>
  </Link>
);

export async function RoutePage({ ctx, basePath }: PortalPageProps) {
  const { today, here, runs, past } = await withScope(ctx, P.packagesRead, async (s) => ({ today: todayIn(s), here: (await activePackages(s)).filter((p) => p.status === 'here' && !p.held && !p.canceledInShopify).sort(byDoor), runs: await openRuns(s), past: await recentRuns(s) }));
  const canWork = can(ctx, P.packagesWrite);
  const team = canWork ? await teamNames(ctx) : [];
  const bind: Bind = [ctx.business.slug, ctx.environment];
  const now = here.filter((p) => p.deliverNow);
  const later = here.filter((p) => !p.deliverNow);
  const actions: SelectionAction[] = [
    { key: 'start', label: 'Take them out', submitLabel: 'Start the route', action: startRunAction.bind(null, ...bind), fields: <Field label="Who is delivering?" htmlFor="runner"><Select id="runner" name="runner" defaultValue={ctx.actor.name}>{team.map((name) => <option key={name}>{name}</option>)}</Select></Field> },
    { key: 'move', label: 'Another day', submitLabel: 'Move them', action: moveDueAction.bind(null, ...bind), fields: <Field label="Deliver on" htmlFor="move-day"><input id="move-day" type="date" name="dueOn" min={today} className={inputClass} /></Field> },
  ];
  const nothing = here.length ? undefined : <EmptyState title="Nothing to take out" action={canWork ? <Link href={`${basePath}/receive`} className={buttonClass({ variant: 'primary' })}>Receive packages</Link> : null}>Packages show up here once they are checked in.</EmptyState>;
  const lists = (
    <div className="space-y-6">
      {now.length ? <Section title="For today" count={now.length}><Ready packages={now} base={basePath} today={today} tick={canWork} /></Section> : null}
      {later.length ? <Section title="For another day" count={later.length}><Ready packages={later} base={basePath} today={today} tick={canWork} /></Section> : null}
    </div>
  );
  return (
    <div className="space-y-5">
      <PageHeader title="Route" description="Today’s packages are ticked for you, in walking order." />
      {runs.map((open) => <RunCard key={open.run.id} open={open} base={basePath} />)}
      {canWork ? <SelectionForm one="package" many="packages" actions={actions} empty={nothing}>{lists}</SelectionForm> : (nothing ?? lists)}
      {past.length ? (
        <Card title="Finished routes" flush>
          <ul className="divide-y divide-zinc-100">{past.map(({ run, delivered }) => <li key={run.id}><Link href={`${basePath}/route/${run.id}`} className="flex flex-wrap justify-between gap-2 p-3 text-sm hover:bg-zinc-50"><span className="font-medium text-zinc-900">{formatDay(run.day)}, {run.runner}</span><span className="text-zinc-600">{delivered} delivered · {formatTime(run.startedAt)} to {formatTime(run.finishedAt)}</span></Link></li>)}</ul>
        </Card>
      ) : null}
    </div>
  );
}

// ---- one trip --------------------------------------------------------------------------------------

const doorHref = (base: string, runId: string, door: Door) => `${base}/route/${runId}/${door.packages[0].id}`;

export async function RunPage({ ctx, params, basePath }: PortalPageProps) {
  const { run, packages, delivered } = await withScope(ctx, P.packagesRead, (s) => getRun(s, params.id));
  const doors = doorsOf(packages);
  const bind: Bind = [ctx.business.slug, ctx.environment];
  const areas = byArea(doors);
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <BackLink href={`${basePath}/route`}>Route</BackLink>
      <PageHeader title={run.finishedAt ? 'Finished route' : `${run.runner}’s route`} description={`${run.finishedAt ? `${formatDay(run.day)}, ${run.runner}` : plural(doors.length, 'door')}${run.finishedAt ? '' : ' to go'}, ${delivered} delivered`} />
      {run.finishedAt ? <Notice tone="green" title="All done">Back at {formatTime(run.finishedAt)}. <Link href={`${basePath}/packages?show=delivered`} className="font-medium underline">See the delivered packages</Link></Notice> : null}
      {!run.finishedAt && doors.length ? <Link href={doorHref(basePath, run.id, areas[0].buildings[0].doors[0])} className={buttonClass({ variant: 'primary', className: 'h-14 w-full text-base' })}>Next: {placeOf(areas[0].buildings[0].doors[0])}</Link> : null}
      {areas.map(({ area, buildings }) => (
        <section key={area} aria-label={area}>
          <h2 className="mb-1 text-sm font-semibold text-zinc-600">{area}</h2>
          {buildings.map(({ building, doors: stops }) => (
            <div key={building} className="mb-3">
              <h3 className="mb-1 text-base font-semibold text-zinc-900">{building}</h3>
              <ul className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-white">
                {stops.map((d) => (
                  <li key={d.key} data-testid="door-row"><Link href={doorHref(basePath, run.id, d)} className="flex min-h-16 items-center gap-3 p-3 hover:bg-zinc-50"><span className="min-w-0 flex-1"><span className="block text-lg font-semibold text-zinc-900">{d.room ? `Room ${d.room}` : 'Room missing'}</span><span className="block text-sm text-zinc-600">{d.recipient ?? 'No name'} · {d.packages.map(sizeOf).join(', ')}</span></span>{d.packages.length > 1 ? <Badge tone="blue">{d.packages.length} packages</Badge> : null}<span aria-hidden className="text-xl text-zinc-400">›</span></Link></li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
      {!run.finishedAt && can(ctx, P.packagesWrite) ? (
        doors.length ? (
          <ConfirmButton size="md" variant="secondary" action={finishRunAction.bind(null, ...bind, run.id)} confirmTitle="Come back early?" confirmBody={`${plural(packages.length, 'package goes', 'packages go')} back on the shelf, still due the same day.`} confirmLabel="Finish the route">Finish early</ConfirmButton>
        ) : (
          <Card><p className="mb-3 text-base font-semibold text-zinc-900">That was the last door.</p><ConfirmButton size="md" variant="primary" action={finishRunAction.bind(null, ...bind, run.id)}>Finish the route</ConfirmButton></Card>
        )
      ) : null}
    </div>
  );
}

// ---- one door --------------------------------------------------------------------------------------

export async function DoorPage({ ctx, params, basePath }: PortalPageProps) {
  const { run, doors, door, one, risk } = await withScope(ctx, P.packagesRead, async (s) => {
    const open = await getRun(s, params.id);
    const first = await getPackage(s, params.packageId);
    const all = byArea(doorsOf(open.packages)).flatMap((a) => a.buildings.flatMap((b) => b.doors));
    return { run: open.run, doors: all, one: first, door: all.find((d) => d.key === doorKey(first)), risk: await riskOf(s, first.orderId) };
  });
  const back = `${basePath}/route/${run.id}`;
  // Recorded a moment ago: straight on to the next door.
  if (!door || one.status !== 'out') redirect(back);
  const bind: Bind = [ctx.business.slug, ctx.environment];
  const ids = door.packages.map((p) => p.id);
  const at = doors.indexOf(door);
  const next = doors[at + 1] ?? doors.find((d) => d.key !== door.key);
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <BackLink href={back}>{plural(doors.length, 'door')} to go</BackLink>
      <div>
        <p className="text-base font-medium text-zinc-600">{door.building}</p>
        <h1 className="text-4xl font-semibold tracking-tight text-zinc-900">{door.room ? `Room ${door.room}` : 'Room missing'}</h1>
        <p className="mt-1 text-lg text-zinc-800">{door.recipient ?? 'No name on the order'}</p>
      </div>
      <ContactButtons phone={one.phone} email={one.email} />
      {risk === 'high' ? <Notice tone="red" title="Shopify has a fraud warning on this order">Check with the manager before you hand it over.</Notice> : null}
      <Card title={plural(door.packages.length, 'package')} tone="sky">
        <ul className="space-y-2">{door.packages.map((p) => <li key={p.id} className="text-sm text-zinc-900"><span className="font-semibold">{sizeOf(p)}</span>{p.carrier ? `, ${p.carrier}` : ''}<span className="block text-xs break-all text-zinc-600">{p.tracking ?? 'No tracking number'}{p.orderNumber ? ` · #${p.orderNumber}` : ''}</span></li>)}</ul>
      </Card>
      {can(ctx, P.packagesWrite) ? (
        <>
          <Card><HandOver action={deliverAction.bind(null, ...bind, ids)} submitLabel={ids.length > 1 ? `Delivered all ${ids.length}` : 'Delivered'} /></Card>
          <details className="rounded-lg border border-zinc-200 bg-white">
            <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-medium text-zinc-900">Could not deliver</summary>
            <div className={cn('border-t border-zinc-200 p-4', BIG)}>
              <ActionForm action={couldNotDeliverAction.bind(null, ...bind, ids)} submitLabel="Bring it back for tomorrow" submitVariant="secondary">
                <Field label="What happened?" htmlFor="door-reason"><input id="door-reason" name="reason" list="door-reasons" required maxLength={300} placeholder="Nobody home" className={inputClass} /></Field>
                <datalist id="door-reasons"><option value="Nobody home" /><option value="Could not get into the building" /><option value="Wrong room" /><option value="Student asked for another day" /></datalist>
              </ActionForm>
            </div>
          </details>
        </>
      ) : null}
      {next ? <p className="text-center text-sm text-zinc-600">After this: {placeOf(next)}</p> : <p className="text-center text-sm text-zinc-600">This is the last door.</p>}
    </div>
  );
}
