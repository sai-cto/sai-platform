/** PACKAGES: every package, found by name, room, order or tracking number; and one package with all that happened to it. */
import type { PortalPageProps } from '@/core/modules/contract';
import Link from 'next/link';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatDay, formatMoney } from '@/ui/format';
import { ActionForm } from '@/ui/action-form';
import { Card, EmptyState, Field, PageHeader, inputClass } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { DORM_NAMES } from '../../_shared/campus/dorms';
import { BackLink, Chips, ContactButtons, EmailLink, Fact, Facts, Notes, Notice, PageLink, PhoneLink, SearchBar, SeenAt, Select, StepTrack, hrefWith } from '../../_shared/kit/kit';
import { photosOf } from '../../_shared/kit/photos';
import { SelectBox, SelectionForm, type SelectionAction } from '../../_shared/kit/selection-form';
import { PAGE_SIZE, pageOf } from '../../_shared/kit/services';
import { localDay } from '../../_shared/shop/days';
import { addNoteAction, checkInAction, correctPackageAction, deliverAction, deliveredEarlierAction, matchHeldAction, neverCameAction, settleExtraAction, updateDetailsAction } from '../actions';
import { fillMessage, placeOf, type Read } from '../board';
import { OrderSource } from '../../_shared/kit/shop-tables';
import { P } from '../permissions';
import { CARRIERS, SIZES, STEPS, sizeLabel, statusLabel } from '../rules';
import { FILTERS, activePackages, attemptsOf, countFilters, filterKey, getPackage, listPackages, notesFor, packagesOfOrder, riskOf, todayIn } from '../services/packages';
import { PACKAGE_PHOTO } from '../services/route';
import { admin } from '../services/shopify';
import { loadSettings } from '../settings';
import { FormDialog, HandOver, PackageBadges, PackageList, PackageRow, nameOfPackage, sizeOf, type Bind } from './parts';

export async function PackagesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const query = searchParams.q ?? '';
  const filter = filterKey(searchParams.show);
  const page = pageOf(searchParams.page);
  const zone = ctx.business.timeZone;
  const { rows, total, counts, today } = await withScope(ctx, P.packagesRead, async (s) => ({ ...(await listPackages(s, { query, filter: query ? 'all' : filter, page })), counts: await countFilters(s), today: todayIn(s) }));
  const path = `${basePath}/packages`;
  const bind: Bind = [ctx.business.slug, ctx.environment];
  const tick = can(ctx, P.packagesCorrect) && !query && filter === 'old';
  const actions: SelectionAction[] = [
    { key: 'delivered', label: 'Delivered earlier', submitLabel: 'Mark as delivered', action: deliveredEarlierAction.bind(null, ...bind), fields: <Field label="Day they were delivered" htmlFor="earlier-day" help="Leave it empty if you do not know."><input id="earlier-day" type="date" name="earlierDay" max={today} className={inputClass} /></Field> },
    { key: 'never', label: 'They never came', action: neverCameAction.bind(null, ...bind) },
  ];
  const list = <PackageList>{rows.map((p) => <PackageRow key={p.id} p={p} base={basePath} today={today} timeZone={zone} tick={tick ? <SelectBox id={p.id} label={`${nameOfPackage(p)}, order ${p.orderNumber}`} /> : null} />)}</PackageList>;
  const nothing = rows.length ? undefined : <EmptyState title="No packages here">{query ? 'Try the last digits of the tracking number, or part of the name.' : undefined}</EmptyState>;
  const chips = FILTERS.filter((f) => f.key === filter || ['active', 'here', 'expected', 'delivered', 'all'].includes(f.key) || counts[f.key] > 0);
  return (
    <div className="space-y-4">
      <PageHeader title="Packages" actions={<a href={hrefWith(`/console/${ctx.business.slug}/${ctx.environment}/app-export/packages`, { q: query, show: filter })} className={buttonClass({ variant: 'secondary' })}>Download as spreadsheet</a>} />
      <SearchBar action={path} keep={{ show: searchParams.show }} query={query} placeholder="Name, dorm and room, tracking number, order, phone" />
      {query ? <p className="text-sm text-zinc-600">{total} found for “{query}”, in every list. <Link href={path} className="font-medium text-sky-800 hover:underline">Clear the search</Link></p> : <Chips label="Show packages" current={filter} items={chips.map((f) => ({ key: f.key, label: f.label, count: counts[f.key], href: hrefWith(path, { show: f.key }) }))} />}
      {tick ? <SelectionForm one="package" many="packages" actions={actions} empty={nothing}>{list}</SelectionForm> : (nothing ?? list)}
      {total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => hrefWith(path, { q: query, show: searchParams.show, page: String(n) })} /> : null}
    </div>
  );
}

// ---- one package -----------------------------------------------------------------------------------

type Seen = { p: Read; bind: Bind; today: string };

function DetailsForm({ p, bind }: Seen) {
  const field = (name: 'recipient' | 'phone' | 'email' | 'room' | 'tracking' | 'shelf', label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => <Field label={label} htmlFor={`d-${name}`}><input id={`d-${name}`} name={name} defaultValue={p[name] ?? ''} className={inputClass} {...props} /></Field>;
  return (
    <FormDialog testId="edit-details" label={p.needsPlace ? 'Fill in the dorm' : 'Edit'} variant={p.needsPlace ? 'primary' : 'secondary'} title="Where it goes" description="Changes stay here. Shopify is not touched, and a later update will not undo them." submitLabel="Save" action={updateDetailsAction.bind(null, ...bind, p.id)}>
      <SeenAt row={p} />
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2">
        <Field label="Dorm" htmlFor="d-building"><input id="d-building" name="building" list="dorm-names" defaultValue={p.building ?? ''} className={inputClass} placeholder="Start typing" autoComplete="off" /></Field>
        {field('room', 'Room')}
      </div>
      <datalist id="dorm-names">{DORM_NAMES.map((d) => <option key={d} value={d} />)}</datalist>
      {field('recipient', 'For')}
      <div className="grid gap-2 sm:grid-cols-2">{field('phone', 'Phone', { type: 'tel' })}{field('email', 'Email', { type: 'email' })}</div>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('tracking', 'Tracking number')}
        <Field label="Carrier" htmlFor="d-carrier"><Select id="d-carrier" name="carrier" defaultValue={p.carrier ?? ''}><option value="">Not known</option>{[...new Set([...CARRIERS, ...(p.carrier ? [p.carrier] : [])])].map((c) => <option key={c}>{c}</option>)}</Select></Field>
      </div>
      {field('shelf', 'Shelf (optional)')}
    </FormDialog>
  );
}

function CorrectForm({ p, bind, today, timeZone }: Seen & { timeZone: string }) {
  return (
    <FormDialog testId="correct-package" label="Correct a mistake" variant="ghost" title="Correct this package" description="For when something was recorded wrongly, or happened without the app." submitLabel="Save the correction" action={correctPackageAction.bind(null, ...bind, p.id)}>
      <SeenAt row={p} />
      <Field label="Where is it?" htmlFor="c-status"><Select id="c-status" name="status" defaultValue={p.status}>{p.status === 'out' ? <option value="out">{statusLabel('out')}</option> : null}{p.orderId ? <option value="expected">{statusLabel('expected')}</option> : null}<option value="here">{statusLabel('here')}</option><option value="delivered">Delivered</option><option value="returned">Sent back to the sender</option><option value="canceled">Cancelled, or it never came</option></Select></Field>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Deliver on (if here)" htmlFor="c-due"><input id="c-due" type="date" name="dueOn" defaultValue={p.dueOn ?? ''} className={inputClass} /></Field>
        <Field label="Delivered on (if it was)" htmlFor="c-delivered"><input id="c-delivered" type="date" name="deliveredOn" max={today} defaultValue={p.deliveredAt ? localDay(p.deliveredAt, timeZone) : ''} className={inputClass} /></Field>
      </div>
      <Field label="Real size" htmlFor="c-size"><Select id="c-size" name="actualSize" defaultValue={p.actualSize ?? ''}><option value="">Not measured</option>{SIZES.map((x) => <option key={x.key} value={x.key}>{x.label}, {x.help}</option>)}</Select></Field>
      <Field label="Why (if sent back or cancelled)" htmlFor="c-reason"><input id="c-reason" name="closedReason" maxLength={300} defaultValue={p.closedReason ?? ''} className={inputClass} /></Field>
    </FormDialog>
  );
}

function Next({ p, bind, waiting, base, settings, today }: Seen & { waiting: Read[]; base: string; settings: Awaited<ReturnType<typeof loadSettings>> }) {
  if (p.held) {
    return (
      <Card title="Find its order" tone="amber">
        {waiting.length ? (
          <ActionForm action={matchHeldAction.bind(null, ...bind, p.id)} submitLabel="This is the order">
            <Field label="Orders still waiting for a package" htmlFor="match"><Select id="match" name="expectedId" required defaultValue=""><option value="" disabled>Choose the order</option>{waiting.map((w) => <option key={w.id} value={w.id}>{`#${w.orderNumber} · ${nameOfPackage(w)} · ${placeOf(w)} · ${w.tracking ?? 'no number'}`}</option>)}</Select></Field>
          </ActionForm>
        ) : <p className="text-sm text-zinc-700">No order is waiting for a package right now. If one comes in with this tracking number, the two are joined by themselves.</p>}
      </Card>
    );
  }
  if (p.status === 'expected' && !p.closed) {
    return (
      <Card title="Is it here?" tone="sky" description="Scanning it under Receive does the same.">
        <ActionForm action={checkInAction.bind(null, ...bind, p.id)} submitLabel="Check it in">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Real size" htmlFor="in-size"><Select id="in-size" name="actualSize" defaultValue={p.paidSize ?? ''} required><option value="" disabled>Choose</option>{SIZES.map((x) => <option key={x.key} value={x.key}>{x.label}, {x.help}</option>)}</Select></Field>
            <Field label="Shelf (optional)" htmlFor="in-shelf"><input id="in-shelf" name="shelf" maxLength={40} className={inputClass} /></Field>
          </div>
        </ActionForm>
      </Card>
    );
  }
  if (p.status === 'here' && !p.canceledInShopify) {
    return (
      <Card title="Next" tone="sky">
        <p className="mb-3 text-sm text-zinc-800">It goes out on the <PageLink href={`${base}/route`}>route</PageLink>{p.dueOn ? ` ${p.dueOn <= today ? 'today' : formatDay(p.dueOn)}` : ''}. If the student is at the desk, hand it over here.</p>
        <HandOver desk action={deliverAction.bind(null, ...bind, [p.id])} submitLabel="Handed over at the desk" />
        <div className="mt-4"><p className="mb-1 text-sm font-medium text-zinc-900">Let them know</p><ContactButtons phone={p.phone} email={p.email} subject="Your package is here" message={fillMessage(settings.arrivedMessage, p, today)} /><p className="mt-1 text-xs text-zinc-600">Opens on your own phone or mail. You press send.</p></div>
      </Card>
    );
  }
  if (p.status === 'delivered' && p.deliveredAt && !p.recordedLater) {
    return <Card title="Let them know" tone="emerald"><ContactButtons phone={p.phone} email={p.email} subject="Your package was delivered" message={fillMessage(settings.deliveredMessage, p, today)} /><p className="mt-1 text-xs text-zinc-600">Opens on your own phone or mail. You press send.</p></Card>;
  }
  return null;
}

export async function PackagePage({ ctx, params, basePath }: PortalPageProps) {
  const bind: Bind = [ctx.business.slug, ctx.environment];
  const zone = ctx.business.timeZone;
  const settings = await loadSettings(ctx);
  const d = await withScope(ctx, P.packagesRead, async (s) => {
    const p = await getPackage(s, params.id);
    return { p, today: todayIn(s), attempts: await attemptsOf(s, p.id), photos: await photosOf(s, PACKAGE_PHOTO, p.id), notes: await notesFor(s, { packageId: p.id }), risk: await riskOf(s, p.orderId), siblings: p.orderId ? (await packagesOfOrder(s, p.orderId)).filter((x) => x.id !== p.id) : [], waiting: p.held ? (await activePackages(s)).filter((x) => x.status === 'expected' && !x.closed) : [] };
  });
  const { p, today } = d;
  const canWork = can(ctx, P.packagesWrite);
  const file = `/console/${ctx.business.slug}/${ctx.environment}/app-file/package-photo`;
  const step = (label: string, value: string, who?: string | null) => <Fact label={label}>{value}{who ? <span className="block text-xs text-zinc-600">{who}</span> : null}</Fact>;
  return (
    <div className="space-y-4">
      <BackLink href={`${basePath}/packages`}>Packages</BackLink>
      <PageHeader title={nameOfPackage(p)} description={p.held ? 'No order found yet' : `${placeOf(p)} · order #${p.orderNumber}${d.siblings.length ? `, package ${p.ordinal} of ${d.siblings.length + 1}` : ''}`} actions={<span className="flex flex-wrap items-center gap-2"><PackageBadges p={p} today={today} />{can(ctx, P.packagesCorrect) ? <CorrectForm p={p} bind={bind} today={today} timeZone={zone} /> : null}</span>} />
      {p.closed || p.status === 'returned' ? <Notice tone="sky" title={p.status === 'returned' ? 'Sent back' : 'Cancelled'}>{p.closedReason ?? (p.canceledInShopify ? 'The order was refunded or cancelled in Shopify.' : '')}</Notice> : p.held ? null : <StepTrack steps={STEPS} current={p.status} />}
      {p.refundedButHere ? <Notice tone="red" title="Do not deliver this yet">The order was refunded or cancelled in Shopify, but the package is here. Ask the customer what they want, then use “Correct a mistake”.</Notice> : null}
      {d.risk === 'high' && p.status !== 'delivered' && !p.closed ? <Notice tone="red" title="Shopify has a fraud warning on this order">Check the payment before you hand it over.</Notice> : null}
      {p.stale ? <Notice tone="amber" title="Nothing was recorded for this package">It was ordered before the app was in use. Use “Correct a mistake” to say it was delivered.</Notice> : null}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {canWork ? <Next p={p} bind={bind} today={today} waiting={d.waiting} base={basePath} settings={settings} /> : null}
        <Card title="Where it goes" tone="sky" actions={canWork && !p.closed ? <DetailsForm p={p} bind={bind} today={today} /> : null}>
          <Facts half>
            <Fact label="Dorm and room">{p.needsPlace ? <span className="font-medium text-amber-800">{placeOf(p)}</span> : placeOf(p)}</Fact>
            <Fact label="For">{p.customerId && can(ctx, 'customers.read') ? <PageLink href={`${basePath}/customers/${p.customerId}`}>{nameOfPackage(p)}</PageLink> : nameOfPackage(p)}</Fact>
            <Fact label="Phone"><PhoneLink phone={p.phone} /></Fact>
            <Fact label="Email"><EmailLink email={p.email} /></Fact>
          </Facts>
        </Card>
        <Card title="Package" tone="sky" actions={p.orderId && can(ctx, P.moneyRead) ? <PageLink href={`${basePath}/sales/orders/${p.orderId}`}>Order #{p.orderNumber}</PageLink> : null}>
          <Facts half>
            <Fact label="Size">{p.actualSize ? sizeOf(p) : p.held ? 'Not measured' : `${sizeLabel(p.paidSize)}, as ordered`}{p.actualSize && p.paidSize && p.actualSize !== p.paidSize ? <span className="block text-xs text-zinc-600">Paid for {sizeLabel(p.paidSize).toLowerCase()}</span> : null}</Fact>
            <Fact label="Service">{p.held ? '—' : p.service === 'full_service' ? 'Full service' : 'Same day'}</Fact>
            <Fact label="Carrier">{p.carrier}</Fact>
            <Fact label="Tracking number"><span className="break-all">{p.tracking ?? 'Not given'}</span></Fact>
            <Fact label="Shelf">{p.shelf}</Fact>
            {can(ctx, P.moneyRead) && p.orderId ? <Fact label="Price">{formatMoney(p.priceCents)}</Fact> : null}
          </Facts>
          {p.extraStatus ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-violet-200 bg-violet-50 p-3 text-sm">
              <span><strong>{formatMoney(p.extraCents)}</strong> for the bigger size <Badge tone={p.extraStatus === 'owed' ? 'amber' : p.extraStatus === 'paid' ? 'green' : 'neutral'}>{p.extraStatus === 'owed' ? 'Owed' : p.extraStatus === 'paid' ? 'Paid' : 'Waived'}</Badge></span>
              {can(ctx, P.moneyWrite) ? p.extraStatus === 'owed' ? <span className="flex gap-2"><ConfirmButton action={settleExtraAction.bind(null, ...bind, p.id, 'paid')}>Mark paid</ConfirmButton><ConfirmButton variant="ghost" action={settleExtraAction.bind(null, ...bind, p.id, 'waived')}>Waive</ConfirmButton></span> : <ConfirmButton variant="ghost" action={settleExtraAction.bind(null, ...bind, p.id, 'owed')}>Undo</ConfirmButton> : null}
            </div>
          ) : null}
        </Card>
        <Card title="What happened" tone="emerald">
          <Facts half>
            {p.orderedAt ? step('Ordered', formatDateTime(p.orderedAt)) : null}
            {step('Arrived', p.receivedAt ? formatDateTime(p.receivedAt) : p.status === 'expected' ? 'Not yet' : 'Not recorded', p.receivedBy)}
            {p.dueOn ? step('Promised for', formatDay(p.dueOn)) : null}
            {step('Delivered', p.status !== 'delivered' ? 'Not yet' : !p.deliveredAt ? 'Yes, day not known' : p.recordedLater ? formatDay(localDay(p.deliveredAt, zone)) : formatDateTime(p.deliveredAt), p.status === 'delivered' ? [p.deliveredBy, p.handover === 'door' ? 'left at the door' : p.handover === 'person' ? 'handed over' : null].filter(Boolean).join(', ') : null)}
          </Facts>
          {d.attempts.length ? <ul className="mt-4 space-y-2">{d.attempts.map((a) => <li key={a.id} data-testid="attempt" className="border-l-2 border-amber-400 pl-3 text-sm"><span className="font-medium text-zinc-900">Could not deliver: {a.reason}</span><span className="block text-xs text-zinc-600">{formatDateTime(a.at)}, {a.byName}</span></li>)}</ul> : null}
          {/* eslint-disable-next-line @next/next/no-img-element -- a private photo, served by the app itself */}
          {d.photos.map((x) => <a key={x.id} href={`${file}/${x.id}`} target="_blank" rel="noopener noreferrer" className="mt-4 mr-2 inline-block"><img src={`${file}/${x.id}`} alt="Proof of delivery" className="h-40 rounded-md border border-zinc-200 object-cover" /></a>)}
          {d.siblings.length ? <div className="mt-4 text-sm"><p className="text-xs text-zinc-600">Also on this order</p>{d.siblings.map((x) => <p key={x.id}><PageLink href={`${basePath}/packages/${x.id}`}>Package {x.ordinal}, {sizeOf(x)}</PageLink> <PackageBadges p={x} today={today} /></p>)}</div> : null}
        </Card>
        <Notes action={addNoteAction.bind(null, ...bind, { packageId: p.id })} notes={d.notes} canWrite={canWork} />
      </div>
      {p.orderId && can(ctx, P.moneyRead) ? <OrderSource orderNumber={p.orderNumber} href={admin.orders + `?query=${encodeURIComponent(p.orderNumber ?? '')}`}>Find the order in Shopify</OrderSource> : null}
    </div>
  );
}
