/** TODAY: what needs doing now, most urgent first, then where the season stands. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { formatDay, formatMoney, formatNumber, formatWeekday } from '@/ui/format';
import { EmptyState, PageHeader } from '@/ui/layout';
import { Notice, NumberCard, TodoItem, TodoList } from '../../_shared/kit/kit';
import { unpaidOrders } from '../../_shared/shop/read';
import { listMessages } from '../../_shared/storefront/messages';
import { localDay } from '../../_shared/shop/days';
import { syncStatus } from '../../_shared/shop/sync';
import { plural } from '../../_shared/shop/text';
import { countBeds, loadList, type Bed } from '../board';
import { P } from '../permissions';
import { CHARGE_LABELS, conditionLabel, visitNoun } from '../rules';
import { cbbMessages, cbbOrders } from '../schema';
import { byDoor, loadBeds, todayIn } from '../services/beds';
import { listCharges } from '../services/charges';
import { listTerms } from '../services/rentals';
import { shop } from '../services/shopify';
import { loadStock } from '../services/stock';
import { BedBadges, bedLine, bedName, orderAddress, placeOf, whenOf, windowOf } from './parts';

const FEW = 6;

async function load({ ctx }: PortalPageProps) {
  return withScope(ctx, P.rentalsRead, async (s) => {
    const today = todayIn(s);
    const beds = await loadBeds(s, today);
    return {
      today,
      beds,
      counts: countBeds(beds),
      stock: can(ctx, P.stockRead) ? await loadStock(s, beds) : null,
      charges: can(ctx, P.moneyRead) ? await listCharges(s, 'owed') : [],
      unpaid: can(ctx, P.moneyRead) ? await unpaidOrders(s, cbbOrders) : [], messages: can(ctx, 'customers.read') ? await listMessages(s, cbbMessages, 'open') : [],
      terms: await listTerms(s),
      shopify: can(ctx, P.importsWrite) ? await syncStatus(s, shop) : null,
    };
  });
}

function Setup({ data, base, live }: { data: Awaited<ReturnType<typeof load>>; base: string; live: boolean }) {
  const { shopify, terms, stock, beds } = data;
  const missing = terms.filter((t) => t.beds > 0 && (!t.term.pickupFrom || !t.term.pickupBy));
  const failure = live ? shopify?.live?.problems[0]?.message : undefined;
  const go = (href: string, label: string) => <Link href={href} className={buttonClass({ variant: 'secondary' })}>{label}</Link>;
  return (
    <>
      {failure ? <Notice tone="red" title="Shopify could not be read" action={go(`${base}/settings?area=shopify`, 'See why')}>{failure}</Notice> : null}
      {live && shopify && !shopify.connected && beds.length ? <Notice tone="amber" title="New orders do not arrive by themselves yet" action={go(`${base}/settings?area=shopify`, 'Bring in orders')}>Shopify is not connected, so bring in a fresh orders file now and then.</Notice> : null}
      {shopify && missing.length ? <Notice tone="sky" title={`Set the pickup dates for ${missing.map((t) => t.term.label).join(' and ')}`} testId="setup-terms" action={go(`${base}/settings?area=terms`, 'Set the dates')}>Then pickups show up here three weeks before they start, and late ones are flagged.</Notice> : null}
      {shopify && stock && beds.length && stock.sizes.some((x) => !x.item) ? <Notice tone="sky" title="Count your beds once" testId="setup-stock" action={go(`${base}/inventory`, 'Enter the counts')}>After that, the app keeps track of how many are free to rent.</Notice> : null}
    </>
  );
}

export async function TodayPage(props: PortalPageProps) {
  const { ctx, basePath } = props;
  const data = await load(props);
  const { today, beds, counts, stock, charges, unpaid, messages } = data;
  const live = ctx.environment === 'live';
  const canPlan = can(ctx, P.rentalsWrite);

  if (!beds.length) {
    return (
      <>
        <PageHeader title="Today" description={formatWeekday(today)} />
        <EmptyState title="No rentals yet" action={can(ctx, P.importsWrite) ? <Link href={`${basePath}/settings?area=shopify`} className={buttonClass({ variant: 'primary' })}>Bring in orders from Shopify</Link> : null}>Every bed sold in Shopify becomes a rental here, ready to schedule.</EmptyState>
      </>
    );
  }

  const stops = beds.filter((b) => b.visit?.day === today).sort((a, b) => (a.visit!.windowStart ?? '99').localeCompare(b.visit!.windowStart ?? '99') || byDoor(a, b));
  const late = beds.filter((b) => b.late);
  const back = beds.filter((b) => b.refundedButOut || b.overdue);
  const toPlan = beds.filter((b) => b.toSchedule && !b.refundedButOut && !b.overdue);
  const noAddress = beds.filter((b) => b.needsAddress);
  const damaged = beds.filter((b) => b.outOfUse);
  const free = stock?.sizes.every((x) => x.free !== null) ? stock.sizes.reduce((sum, x) => sum + x.free!, 0) : null;
  const rentals = (filter: string) => `${basePath}/rentals?show=${filter}`;
  const open = (b: Bed) => `${basePath}/rentals/${b.rental.id}`;
  const quiet = !stops.length && !late.length && !back.length && !toPlan.length && !noAddress.length && !counts['no-record'] && !damaged.length && !charges.length && !unpaid.length && !messages.length;

  return (
    <div className="space-y-5">
      <PageHeader title="Today" description={`${formatWeekday(today)}. ${stops.length ? `${plural(stops.length, 'stop')} planned: load ${loadList(stops.filter((b) => b.visit!.kind === 'delivery')).map((r) => `${r.count} ${r.size}`).join(', ') || 'nothing, pickups only'}.` : 'No stops planned.'}`} actions={stops.length ? <Link href={`${basePath}/schedule?day=${today}`} className={buttonClass({ variant: 'primary' })}>Open today’s route</Link> : null} />
      <Setup data={data} base={basePath} live={live} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <NumberCard label="Stops today" value={formatNumber(stops.length)} href={`${basePath}/schedule?day=${today}`} testId="stops-today" />
        <NumberCard label="To deliver" value={formatNumber(counts['to-deliver'])} href={rentals('to-deliver')} testId="to-deliver" />
        <NumberCard label="With students" value={formatNumber(counts['with-student'] + counts['no-record'])} hint={counts['no-record'] ? `${formatNumber(counts['no-record'])} without a delivery record` : undefined} href={rentals('with-student')} testId="with-students" />
        {stock ? <NumberCard label="Beds free to rent" value={free === null ? 'Not counted' : formatNumber(free)} tone={free !== null && free < 0 ? 'red' : undefined} href={`${basePath}/inventory`} testId="beds-free" /> : null}
      </div>

      {counts['no-record'] ? (
        <Notice tone="amber" testId="no-record" title={`${plural(counts['no-record'], 'bed was', 'beds were')} sold before the app was in use`} action={canPlan ? <Link href={rentals('no-record')} className={buttonClass({ variant: 'primary' })}>Confirm they were delivered</Link> : null}>
          Shopify never recorded their deliveries. Tick the ones that arrived, all at once, so pickups can be planned.
        </Notice>
      ) : null}

      {quiet ? <EmptyState title="All caught up">Nothing needs you right now. New orders show up here by themselves.</EmptyState> : null}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {stops.length ? (
          <TodoList id="stops" title="Today’s stops" tone="blue" total={stops.length} help="Open a stop at the door to call, take the photo and finish it." seeAll={`${basePath}/schedule?day=${today}`}>
            {stops.slice(0, FEW).map((b) => <TodoItem key={b.rental.id} href={`${basePath}/schedule/${b.visit!.id}`} title={`${visitNoun(b.visit!.kind)}: ${placeOf(b)}`} detail={`${windowOf(b.visit!)} · ${bedName(b)} · ${bedLine(b)}${b.visit!.crew ? ` · ${b.visit!.crew}` : ''}`} />)}
          </TodoList>
        ) : null}
        {late.length ? (
          <TodoList id="late" title="How did these go?" tone="red" total={late.length} help="Their day has passed and nobody recorded them. Finish them, or pick a new day.">
            {late.slice(0, FEW).map((b) => <TodoItem key={b.rental.id} late href={`${basePath}/schedule/${b.visit!.id}`} title={`${visitNoun(b.visit!.kind)}: ${bedName(b)}`} detail={`${whenOf(b.visit!, today)} · ${placeOf(b)}`} />)}
          </TodoList>
        ) : null}
        {back.length ? (
          <TodoList id="back" title="Beds to get back" tone="red" total={back.length} help="Refunded while the student still has the bed, or past the last pickup day." seeAll={rentals('overdue')}>
            {back.slice(0, FEW).map((b) => <TodoItem key={b.rental.id} late href={open(b)} title={bedName(b)} tag={<BedBadges bed={b} today={today} />} detail={placeOf(b)} />)}
          </TodoList>
        ) : null}
        {toPlan.length ? (
          <TodoList id="plan" title="To schedule" tone="amber" total={toPlan.length} help="Pick a day. Several at once is quickest: the list groups them by building." seeAll={rentals('to-schedule')}>
            {toPlan.slice(0, FEW).map((b) => <TodoItem key={b.rental.id} href={open(b)} title={bedName(b)} tag={b.risk === 'high' ? <Badge tone="red">Fraud warning</Badge> : null} detail={`${b.waitsFor === 'pickup' ? 'Pickup' : 'Delivery'} · ${placeOf(b)} · ${bedLine(b)} · ordered ${formatDay(b.rental.placedOn)}`} />)}
          </TodoList>
        ) : null}
        {noAddress.length ? (
          <TodoList id="address" title="Campus address needed" tone="amber" total={noAddress.length} help="The order has a home address, or no room number. Ask the student, then fill it in." seeAll={rentals('address')}>
            {noAddress.slice(0, FEW).map((b) => <TodoItem key={b.rental.id} href={open(b)} title={bedName(b)} detail={b.shipTo ? `On the order: ${orderAddress(b.shipTo)}` : 'No address on the order'} />)}
          </TodoList>
        ) : null}
        {damaged.length ? (
          <TodoList id="damaged" title="Beds out of use" tone="violet" total={damaged.length} help="Clean or fix them, or write them off." seeAll={`${basePath}/inventory`}>
            {damaged.slice(0, FEW).map((b) => <TodoItem key={b.rental.id} href={open(b)} title={conditionLabel(b.rental.condition)} detail={`${bedLine(b)} · from ${bedName(b)}${b.rental.returnedOn ? `, picked up ${formatDay(b.rental.returnedOn)}` : ''}`} />)}
          </TodoList>
        ) : null}
        {messages.length ? <TodoList id="messages" title="Website messages" tone="blue" total={messages.length} help="Questions from the website’s contact form." seeAll={`${basePath}/messages`}>{messages.slice(0, FEW).map((m) => <TodoItem key={m.id} href={`${basePath}/messages`} title={m.name ?? m.email} detail={<span className="line-clamp-2">{m.body}</span>} />)}</TodoList> : null}
        {unpaid.length ? (
          <TodoList id="unpaid" title="Waiting for payment" tone="neutral" total={unpaid.length} help="Ordered, but Shopify has no payment yet. The beds show up here once it is paid.">
            {unpaid.slice(0, FEW).map((o) => <TodoItem key={o.id} href={`${basePath}/money/orders/${o.id}`} title={`#${o.orderNumber} · ${o.buyerName ?? 'No name'}`} detail={`${formatMoney(o.totalCents)} · ordered ${formatDay(localDay(o.placedAt, ctx.business.timeZone))}`} />)}
          </TodoList>
        ) : null}
        {charges.length ? (
          <TodoList id="owed" title="Money owed" tone="violet" total={charges.length} help="Collect it in Shopify, then mark it paid." seeAll={`${basePath}/money?view=charges`}>
            {charges.slice(0, FEW).map((c) => <TodoItem key={c.charge.id} href={`${basePath}/rentals/${c.charge.rentalId}`} title={`${formatMoney(c.charge.amountCents)} · ${c.studentName ?? `#${c.orderNumber}`}`} detail={`${CHARGE_LABELS[c.charge.kind]} · added ${formatDay(c.charge.addedOn)}`} />)}
          </TodoList>
        ) : null}
      </div>
    </div>
  );
}
