/** TODAY: how long until the cutoff, what has to go out, and anything that is stuck. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { buttonClass } from '@/ui/button';
import { formatClock, formatMoney, formatNumber, formatWeekday } from '@/ui/format';
import { EmptyState, PageHeader } from '@/ui/layout';
import { Notice, NumberCard, TodoItem, TodoList } from '../../_shared/kit/kit';
import { localDay } from '../../_shared/shop/days';
import { unpaidOrders } from '../../_shared/shop/read';
import { listMessages } from '../../_shared/storefront/messages';
import { syncStatus } from '../../_shared/shop/sync';
import { plural } from '../../_shared/shop/text';
import { byDoor, doorsOf, placeOf, type Read } from '../board';
import { P } from '../permissions';
import { cutoffFor, minutesToCutoff, sizeLabel } from '../rules';
import { activePackages, countFilters, deliveredSince, todayIn } from '../services/packages';
import { brmMessages, brmOrders } from '../schema';
import { openRuns } from '../services/route';
import { admin, shop } from '../services/shopify';
import { riskyOrders } from '../services/sales';
import { cutoffsOf, loadSettings } from '../settings';
import { CutoffClock } from './cutoff-clock';
import { PackageBadges, nameOfPackage, sizeOf, whenLine } from './parts';

const FEW = 6;

export async function TodayPage({ ctx, basePath }: PortalPageProps) {
  const now = new Date();
  const zone = ctx.business.timeZone;
  const cutoffs = cutoffsOf(await loadSettings(ctx));
  const { today, active, counts, runs, deliveredToday, shopify, risky, unpaid, messages } = await withScope(ctx, P.packagesRead, async (s) => {
    const day = todayIn(s, now);
    const recent = await deliveredSince(s, new Date(now.getTime() - 36 * 3_600_000));
    return { today: day, active: await activePackages(s), counts: await countFilters(s, now), runs: await openRuns(s), deliveredToday: recent.filter((d) => localDay(d.deliveredAt!, zone) === day).length, shopify: can(ctx, P.importsWrite) ? await syncStatus(s, shop) : null, risky: can(ctx, P.moneyRead) ? await riskyOrders(s) : [], unpaid: can(ctx, P.moneyRead) ? await unpaidOrders(s, brmOrders) : [], messages: can(ctx, 'customers.read') ? await listMessages(s, brmMessages, 'open') : [] };
  });
  const live = ctx.environment === 'live';
  const canWork = can(ctx, P.packagesWrite);
  const go = (path: string, label: string, primary = false) => <Link href={`${basePath}/${path}`} className={buttonClass({ variant: primary ? 'primary' : 'secondary' })}>{label}</Link>;

  if (!counts.all) {
    return (
      <>
        <PageHeader title="Today" description={formatWeekday(today)} />
        <EmptyState title="No packages yet" action={can(ctx, P.importsWrite) ? go('settings?area=shopify', 'Bring in orders from Shopify', true) : null}>Every package bought in Shopify shows up here, waiting to arrive.</EmptyState>
      </>
    );
  }

  const ready = active.filter((p) => p.deliverNow).sort(byDoor);
  const late = active.filter((p) => p.late);
  const held = active.filter((p) => p.held);
  const noPlace = active.filter((p) => p.needsPlace);
  const refunded = active.filter((p) => p.refundedButHere);
  const slow = active.filter((p) => p.slow && !p.needsPlace);
  const owed = active.filter((p) => p.extraStatus === 'owed');
  const out = active.filter((p) => p.status === 'out').length;
  const left = minutesToCutoff(now, cutoffs, zone);
  const failure = live ? shopify?.live?.problems[0]?.message : undefined;
  const open = (p: Read) => `${basePath}/packages/${p.id}`;
  const quiet = !ready.length && !out && !held.length && !noPlace.length && !refunded.length && !slow.length && !counts.old && !counts.owed && !risky.length && !unpaid.length && !messages.length;
  const mine = runs.find((r) => r.run.runner === ctx.actor.name) ?? runs[0];
  const item = (p: Read, detail: string, isLate = false) => <TodoItem key={p.id} href={open(p)} late={isLate} title={nameOfPackage(p)} tag={<PackageBadges p={p} today={today} />} detail={detail} />;

  return (
    <div className="space-y-5">
      <PageHeader title="Today" description={formatWeekday(today)} actions={canWork ? <>{go('receive', 'Receive packages', !ready.length && !mine)}{mine?.packages.length ? go(`route/${mine.run.id}`, 'Continue the route', true) : ready.length ? go('route', 'Start the route', true) : null}</> : null} />
      <div className="rounded-lg border border-zinc-200 bg-white p-4">
        <p className="text-lg font-semibold text-zinc-900"><CutoffClock minutes={left} cutoff={formatClock(cutoffFor(today, cutoffs))} /></p>
        <p className="mt-0.5 text-sm text-zinc-700">{ready.length ? `${plural(ready.length, 'package')} for ${plural(doorsOf(ready).length, 'door')} ${ready.length === 1 ? 'has' : 'have'} to go out today.` : out ? 'Everything for today is out for delivery.' : 'Nothing is waiting to go out.'}</p>
      </div>
      {failure ? <Notice tone="red" title="Shopify could not be read" action={go('settings?area=shopify', 'See why')}>{failure}</Notice> : null}
      {live && shopify && !shopify.connected ? <Notice tone="amber" title="New orders do not arrive by themselves yet" action={go('settings?area=shopify', 'Bring in orders')}>Shopify is not connected, so packages cannot be matched to today’s orders.</Notice> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <NumberCard label="To deliver today" value={formatNumber(ready.length)} tone={late.length ? 'red' : undefined} hint={late.length ? `${formatNumber(late.length)} late` : undefined} href={`${basePath}/route`} testId="to-deliver" />
        <NumberCard label="Out for delivery" value={formatNumber(out)} hint={runs.length ? runs.map((r) => r.run.runner).join(', ') : undefined} href={`${basePath}/route`} testId="out-now" />
        <NumberCard label="Delivered today" value={formatNumber(deliveredToday)} href={`${basePath}/packages?show=delivered`} testId="delivered-today" />
        <NumberCard label="On the way to us" value={formatNumber(counts.expected)} href={`${basePath}/packages?show=expected`} testId="on-the-way" />
      </div>
      {counts.old ? (
        <Notice tone="amber" testId="old-packages" title={`${plural(counts.old, 'older package has', 'older packages have')} nothing recorded`} action={can(ctx, P.packagesCorrect) ? go('packages?show=old', 'Sort them out') : null}>Ordered before the app was in use and never marked in Shopify. Tick the ones that were delivered, all at once.</Notice>
      ) : null}
      {quiet ? <EmptyState title="All caught up">Nothing needs you right now. New orders show up here by themselves.</EmptyState> : null}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {ready.length ? <TodoList id="ready" title="Going out today" tone="blue" total={ready.length} help="In walking order. Late ones are marked red." seeAll={`${basePath}/route`}>{ready.slice(0, FEW).map((p) => item(p, `${placeOf(p)} · ${sizeOf(p)}${p.shelf ? ` · shelf ${p.shelf}` : ''}`, p.late))}</TodoList> : null}
        {held.length ? <TodoList id="held" title="Whose is this?" tone="amber" total={held.length} help="Here, but no order has the number. It joins its order by itself if one comes in." seeAll={`${basePath}/packages?show=held`}>{held.slice(0, FEW).map((p) => item(p, [p.carrier, p.tracking, p.shelf && `shelf ${p.shelf}`, whenLine(p, zone)].filter(Boolean).join(' · ')))}</TodoList> : null}
        {noPlace.length ? <TodoList id="place" title="Dorm or room missing" tone="amber" total={noPlace.length} help="Ask the customer, then fill it in.">{noPlace.slice(0, FEW).map((p) => item(p, placeOf(p)))}</TodoList> : null}
        {refunded.length ? <TodoList id="refunded" title="Refunded, but here" tone="red" total={refunded.length} help="Do not deliver these. Ask the customer what they want.">{refunded.slice(0, FEW).map((p) => item(p, `${sizeOf(p)} · ${whenLine(p, zone)}`, true))}</TodoList> : null}
        {slow.length ? <TodoList id="slow" title="Ordered, still not here" tone="neutral" total={slow.length} help="Check the tracking number, or ask the customer." seeAll={`${basePath}/packages?show=expected`}>{slow.slice(0, FEW).map((p) => item(p, [p.carrier, p.tracking ?? 'No tracking number', whenLine(p, zone)].filter(Boolean).join(' · ')))}</TodoList> : null}
        {risky.length ? <TodoList id="risk" title="Fraud warnings" tone="red" total={risky.length} help="Shopify’s check is worried about the payment. Look before you deliver.">{risky.slice(0, FEW).map((o) => <TodoItem key={o.id} href={`${basePath}/sales/orders/${o.id}`} title={`#${o.orderNumber} · ${o.buyerName ?? 'No name'}`} detail={`${formatMoney(o.totalCents)} · ${o.financialStatus}`}><a href={admin.order(o.shopifyId, o.orderNumber)} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: 'secondary', size: 'sm' })}>Open in Shopify</a></TodoItem>)}</TodoList> : null}
        {messages.length ? <TodoList id="messages" title="Website messages" tone="blue" total={messages.length} help="Questions from the website’s contact form." seeAll={`${basePath}/messages`}>{messages.slice(0, FEW).map((m) => <TodoItem key={m.id} href={`${basePath}/messages`} title={m.name ?? m.email} detail={<span className="line-clamp-2">{m.body}</span>} />)}</TodoList> : null}
        {unpaid.length ? <TodoList id="unpaid" title="Waiting for payment" tone="neutral" total={unpaid.length} help="Ordered, but Shopify has no payment yet. The packages show up here once it is paid.">{unpaid.slice(0, FEW).map((o) => <TodoItem key={o.id} href={`${basePath}/sales/orders/${o.id}`} title={`#${o.orderNumber} · ${o.buyerName ?? 'No name'}`} detail={formatMoney(o.totalCents)} />)}</TodoList> : null}
        {counts.owed && can(ctx, P.moneyRead) ? <TodoList id="owed" title="Bigger than paid for" tone="violet" total={counts.owed} help="Collect the difference in Shopify, then mark it paid." seeAll={`${basePath}/packages?show=owed`}>{owed.slice(0, FEW).map((p) => <TodoItem key={p.id} href={open(p)} title={`${formatMoney(p.extraCents)} · ${nameOfPackage(p)}`} detail={`Paid for ${sizeLabel(p.paidSize).toLowerCase()}, came as ${sizeLabel(p.actualSize).toLowerCase()}`} />)}</TodoList> : null}
      </div>
    </div>
  );
}
