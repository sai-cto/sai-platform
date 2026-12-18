/** MONEY: what the rentals bring in, every order, and the charges students still owe. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { BarList } from '@/ui/charts';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDay, formatMoney, formatMonth, formatNumber } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { BackLink, Chips, EmailLink, Fact, Facts, NumberCard, PageLink, PhoneLink, SearchBar, hrefWith } from '../../_shared/kit/kit';
import { PAGE_SIZE, pageOf } from '../../_shared/kit/services';
import { OrdersTable, PaymentBadge, OrderSource } from '../../_shared/kit/shop-tables';
import { localDay } from '../../_shared/shop/days';
import { PERIODS, addUpMoney, inPeriod, isPaid, keptCents, periodKey, periodOf } from '../../_shared/shop/money';
import { ORDER_FILTERS, getOrder, listOrders, orderFilter, orderMoney } from '../../_shared/shop/read';
import type { ShopOrder } from '../../_shared/shop/tables';
import { plural, words } from '../../_shared/shop/text';
import { settleChargeAction } from '../actions';
import { P } from '../permissions';
import { CHARGE_LABELS, bedsIn, sizeShort } from '../rules';
import { cbbOrders } from '../schema';
import { bedsOfOrder, todayIn } from '../services/beds';
import { listCharges } from '../services/charges';
import { admin } from '../services/shopify';
import { BedBadges, bedLine, orderAddress, placeOf } from './parts';

export const OrderLines = ({ orders, base }: { orders: ShopOrder[]; base: string }) => (
  <OrdersTable
    orders={orders}
    hrefFor={(id) => `${base}/money/orders/${id}`}
    column="Beds"
    describe={(o) => {
      const beds = bedsIn(o);
      return `${[...new Set(beds.map((b) => sizeShort(b.size)))].join(', ')}${beds.length > 1 ? ` × ${beds.length}` : ''}`;
    }}
  />
);

const VIEWS = [{ key: '', label: 'Summary' }, { key: 'orders', label: 'Orders' }, { key: 'charges', label: 'Charges owed' }];
const viewChips = (path: string, current: string) => <Chips label="Money pages" current={current} items={VIEWS.map((v) => ({ key: v.key, label: v.label, href: hrefWith(path, { view: v.key }) }))} />;

async function Summary({ ctx, basePath, searchParams }: PortalPageProps) {
  const key = periodKey(searchParams.period);
  const { today, orders } = await withScope(ctx, P.moneyRead, async (s) => ({ today: todayIn(s), orders: await orderMoney(s, cbbOrders) }));
  const zone = ctx.business.timeZone;
  const mine = inPeriod(orders, periodOf(key, today), zone);
  const sum = addUpMoney(mine, zone);
  const path = `${basePath}/money`;
  const kinds = new Map<string, { beds: number; cents: number }>();
  for (const order of mine.filter(isPaid)) {
    const beds = bedsIn(order);
    // An order's money is shared evenly by its beds, refunds included.
    for (const bed of beds) {
      const label = `${bed.termLabel ?? 'No term'} · ${sizeShort(bed.size)}`;
      const row = kinds.get(label) ?? { beds: 0, cents: 0 };
      kinds.set(label, { beds: row.beds + 1, cents: row.cents + keptCents(order) / beds.length });
    }
  }
  const beds = [...kinds.values()].reduce((n, k) => n + k.beds, 0);
  const discounts = mine.reduce((n, o) => n + o.discountCents, 0);
  return (
    <>
      <Chips label="Period" current={key} items={PERIODS.map((p) => ({ key: p.key, label: p.label, href: hrefWith(path, { period: p.key }) }))} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <NumberCard label="Sales after refunds" value={formatMoney(sum.keptCents)} hint={sum.refundedCents ? `${formatMoney(sum.refundedCents)} refunded` : 'Nothing refunded'} testId="money-kept" />
        <NumberCard label="Orders" value={formatNumber(sum.orders)} href={`${path}?view=orders`} testId="money-orders" />
        <NumberCard label="Beds rented" value={formatNumber(beds)} />
        <NumberCard label="Average per bed" value={beds ? formatMoney(Math.round(sum.keptCents / beds)) : '—'} hint={discounts ? `${formatMoney(discounts)} given in discounts` : undefined} />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="By month" tone="emerald">{sum.byMonth.size ? <BarList format="money" items={[...sum.byMonth.entries()].sort(([a], [b]) => b.localeCompare(a)).slice(0, 12).map(([month, value]) => ({ label: formatMonth(month), value }))} /> : <p className="text-sm text-zinc-600">No sales in this period.</p>}</Card>
        <Card title="What was rented" tone="emerald" flush={kinds.size > 0}>
          {kinds.size === 0 ? <p className="text-sm text-zinc-600">Nothing in this period.</p> : (
            <Table>
              <thead><tr><Th>Term and size</Th><Th className="text-right">Beds</Th><Th className="text-right">Sales</Th></tr></thead>
              <tbody>{[...kinds.entries()].sort(([, a], [, b]) => b.beds - a.beds).map(([label, k]) => <tr key={label}><Td className="font-medium text-zinc-900">{label}</Td><Td className="text-right tabular-nums">{k.beds}</Td><Td className="text-right tabular-nums">{formatMoney(Math.round(k.cents))}</Td></tr>)}</tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}

async function Orders({ ctx, basePath, searchParams }: PortalPageProps) {
  const path = `${basePath}/money`;
  const query = searchParams.q ?? '';
  const filter = orderFilter(searchParams.show);
  const page = pageOf(searchParams.page);
  const { rows, total } = await withScope(ctx, P.moneyRead, (s) => listOrders(s, cbbOrders, { query, filter, page }));
  return (
    <>
      <SearchBar action={path} keep={{ view: 'orders', show: searchParams.show }} query={query} placeholder="Order number, name, email, phone"><a href={hrefWith(`/console/${ctx.business.slug}/${ctx.environment}/app-export/orders`, { q: query, show: filter })} className={buttonClass({ variant: 'ghost' })}>Download as spreadsheet</a></SearchBar>
      <Chips label="Show orders" current={filter} items={ORDER_FILTERS.map((f) => ({ key: f.key, label: f.label, href: hrefWith(path, { view: 'orders', q: query, show: f.key }) }))} />
      <Card flush>
        {rows.length ? <OrderLines orders={rows} base={basePath} /> : <EmptyState title="No orders match" />}
        {total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => hrefWith(path, { view: 'orders', q: query, show: searchParams.show, page: String(n) })} /> : null}
      </Card>
    </>
  );
}

async function ChargesView({ ctx, basePath }: PortalPageProps) {
  const rows = await withScope(ctx, P.moneyRead, (s) => listCharges(s));
  const bind = [ctx.business.slug, ctx.environment] as const;
  const owed = rows.filter((r) => r.charge.status === 'owed');
  const canWrite = can(ctx, P.moneyWrite);
  return (
    <>
      <p className="text-sm text-zinc-600">{owed.length ? <><strong className="text-zinc-900">{formatMoney(owed.reduce((n, r) => n + r.charge.amountCents, 0))}</strong> owed by {plural(owed.length, 'student')}. Collect it in Shopify, then mark it paid here.</> : 'Nobody owes anything. Add a charge from a rental’s page.'}</p>
      <Card flush>
        {rows.length === 0 ? <EmptyState title="No charges yet" /> : (
          <ul className="divide-y divide-zinc-100">
            {rows.map(({ charge: c, studentName, orderNumber }) => (
              <li key={c.id} data-testid="charge-row" className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
                <span className="min-w-0 flex-1 basis-48 text-sm">
                  <PageLink href={`${basePath}/rentals/${c.rentalId}`}>{studentName ?? `#${orderNumber}`}</PageLink>
                  <span className="block text-zinc-700">{CHARGE_LABELS[c.kind]}{c.note ? `: ${c.note}` : ''}</span>
                  <span className="block text-xs text-zinc-600">Added {formatDay(c.addedOn)}</span>
                </span>
                <span className="text-base font-semibold text-zinc-900 tabular-nums">{formatMoney(c.amountCents)}</span>
                {c.status === 'owed' && canWrite ? <span className="flex gap-2"><ConfirmButton action={settleChargeAction.bind(null, ...bind, c.id, 'paid')}>Mark paid</ConfirmButton><ConfirmButton variant="ghost" action={settleChargeAction.bind(null, ...bind, c.id, 'waived')}>Waive</ConfirmButton></span> : <Badge tone={c.status === 'owed' ? 'amber' : c.status === 'paid' ? 'green' : 'neutral'}>{words(c.status)}</Badge>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

export function MoneyPage(props: PortalPageProps) {
  const view = VIEWS.find((v) => v.key === props.searchParams.view)?.key ?? '';
  return (
    <div className="space-y-4">
      <PageHeader title="Money" description="Payments and refunds happen in Shopify. This is a copy." />
      {viewChips(`${props.basePath}/money`, view)}
      {view === 'orders' ? <Orders {...props} /> : view === 'charges' ? <ChargesView {...props} /> : <Summary {...props} />}
    </div>
  );
}

export async function OrderPage({ ctx, params, basePath }: PortalPageProps) {
  const { order: o, beds, today } = await withScope(ctx, P.moneyRead, async (s) => {
    const order = await getOrder(s, cbbOrders, params.id);
    return { order, beds: await bedsOfOrder(s, order.id), today: todayIn(s) };
  });
  return (
    <div className="space-y-4">
      <BackLink href={`${basePath}/money?view=orders`}>Orders</BackLink>
      <PageHeader title={`Order #${o.orderNumber}`} description={`${o.buyerName ?? 'No name'}, ${formatDay(localDay(o.placedAt, ctx.business.timeZone))}`} actions={<OrderSource button orderNumber={o.orderNumber} href={admin.order(o.shopifyId, o.orderNumber)}>Open in Shopify</OrderSource>} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="What was bought" tone="sky" flush>
          <Table>
            <thead><tr><Th>Item</Th><Th className="text-right">Qty</Th><Th className="text-right">Paid</Th></tr></thead>
            <tbody>{o.lines.map((l, i) => <tr key={i}><Td><span className="font-medium text-zinc-900">{l.title}</span>{l.variant ? <span className="block text-xs text-zinc-600">{l.variant}</span> : null}</Td><Td className="text-right tabular-nums">{l.quantity}</Td><Td className="text-right tabular-nums">{formatMoney(l.netCents)}</Td></tr>)}</tbody>
          </Table>
        </Card>
        <Card title="Payment" tone="emerald">
          <Facts half>
            <Fact label="Status"><PaymentBadge order={o} /></Fact>
            <Fact label="Total">{formatMoney(o.totalCents)}</Fact>
            <Fact label="Discount">{o.discountCents ? formatMoney(o.discountCents) : 'None'}</Fact>
            <Fact label="Refunded">{o.refundedCents ? formatMoney(o.refundedCents) : 'Nothing'}</Fact>
            <Fact label="Kept">{formatMoney(keptCents(o))}</Fact>
            <Fact label="Fraud check">{o.risk ? words(o.risk) : 'Not checked'}</Fact>
          </Facts>
        </Card>
        <Card title="Buyer" tone="sky">
          <Facts half>
            <Fact label="Name">{o.customerId && can(ctx, 'customers.read') ? <PageLink href={`${basePath}/customers/${o.customerId}`}>{o.buyerName ?? 'Open'}</PageLink> : o.buyerName}</Fact>
            <Fact label="Phone"><PhoneLink phone={o.buyerPhone} /></Fact>
            <Fact label="Email"><EmailLink email={o.buyerEmail} /></Fact>
            <Fact label="Address on the order">{orderAddress(o.shipTo)}</Fact>
            {o.note ? <Fact label="Note in Shopify">{o.note}</Fact> : null}
            {o.tags.length ? <Fact label="Tags">{o.tags.join(', ')}</Fact> : null}
          </Facts>
        </Card>
        <Card title="Beds" tone="sky" flush={beds.length > 0}>
          {beds.length === 0 ? <p className="text-sm text-zinc-600">No bed to deliver: the order was refunded or cancelled before one was planned.</p> : <ul className="divide-y divide-zinc-100">{beds.map((b) => <li key={b.rental.id}><Link href={`${basePath}/rentals/${b.rental.id}`} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm hover:bg-zinc-50"><span><span className="font-medium text-zinc-900">{bedLine(b)}</span><span className="block text-zinc-600">{placeOf(b)}</span></span><span className="flex gap-1"><BedBadges bed={b} today={today} /></span></Link></li>)}</ul>}
        </Card>
      </div>
    </div>
  );
}
