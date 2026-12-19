/** SALES: what the mailroom takes in, by month, size and dorm; whether the same-day promise was kept; and every order. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { buttonClass } from '@/ui/button';
import { BarList } from '@/ui/charts';
import { formatDateTime, formatMoney, formatMonth, formatNumber } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { BackLink, Chips, EmailLink, Fact, Facts, NumberCard, PageLink, PhoneLink, SearchBar, hrefWith } from '../../_shared/kit/kit';
import { PAGE_SIZE, pageOf } from '../../_shared/kit/services';
import { OrdersTable, PaymentBadge, OrderSource } from '../../_shared/kit/shop-tables';
import { PERIODS, addUpMoney, keptCents, periodKey, periodOf } from '../../_shared/shop/money';
import { ORDER_FILTERS, getOrder, listOrders, orderFilter } from '../../_shared/shop/read';
import type { ShopOrder } from '../../_shared/shop/tables';
import { words } from '../../_shared/shop/text';
import { P } from '../permissions';
import { packagesIn, sizeLabel } from '../rules';
import { brmOrders } from '../schema';
import { deliveredSince, packagesOfOrder, todayIn } from '../services/packages';
import { deliveredIn, inPeriod, onTime, orderMoney, packagesByDorm, salesBySize } from '../services/sales';
import { admin } from '../services/shopify';
import { PackageList, PackageRow, Section } from './parts';

export const OrderLines = ({ orders, base }: { orders: ShopOrder[]; base: string }) => <OrdersTable orders={orders} hrefFor={(id) => `${base}/sales/orders/${id}`} column="Packages" describe={(o) => packagesIn(o).map((p) => sizeLabel(p.paidSize)).join(', ')} />;

async function Summary({ ctx, basePath, searchParams }: PortalPageProps) {
  const key = periodKey(searchParams.period);
  const zone = ctx.business.timeZone;
  const { orders, dorms, delivered } = await withScope(ctx, P.moneyRead, async (s) => {
    const period = periodOf(key, todayIn(s));
    const all = await orderMoney(s, brmOrders);
    return { orders: inPeriod(all, period, zone), dorms: await packagesByDorm(s, period), delivered: deliveredIn(await deliveredSince(s, null), period, zone) };
  });
  const sum = addUpMoney(orders, zone);
  const sizes = salesBySize(orders);
  const packages = sizes.reduce((n, r) => n + r.packages, 0);
  const promise = onTime(delivered, zone);
  const path = `${basePath}/sales`;
  return (
    <>
      <Chips label="Period" current={key} items={PERIODS.map((p) => ({ key: p.key, label: p.label, href: hrefWith(path, { period: p.key }) }))} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <NumberCard label="Sales after refunds" value={formatMoney(sum.keptCents)} hint={sum.refundedCents ? `${formatMoney(sum.refundedCents)} refunded` : 'Nothing refunded'} testId="sales-kept" />
        <NumberCard label="Orders" value={formatNumber(sum.orders)} href={`${path}?view=orders`} testId="sales-orders" />
        <NumberCard label="Packages" value={formatNumber(packages)} hint={packages ? `${formatMoney(Math.round(sum.keptCents / packages))} each` : undefined} />
        <NumberCard label="Delivered on time" value={promise.counted ? `${Math.round((promise.kept / promise.counted) * 100)}%` : '—'} hint={promise.counted ? `${promise.kept} of ${promise.counted} by the promised day` : 'Counts from the first route in the app'} testId="on-time" />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="By month" tone="emerald">{sum.byMonth.size ? <BarList format="money" items={[...sum.byMonth.entries()].sort(([a], [b]) => b.localeCompare(a)).slice(0, 12).map(([month, value]) => ({ label: formatMonth(month), value }))} /> : <p className="text-sm text-zinc-600">No sales in this period.</p>}</Card>
        <Card title="By size" tone="emerald" flush={sizes.length > 0}>
          {sizes.length === 0 ? <p className="text-sm text-zinc-600">Nothing in this period.</p> : <Table><thead><tr><Th>Size</Th><Th className="text-right">Packages</Th><Th className="text-right">Sales</Th></tr></thead><tbody>{sizes.map((r) => <tr key={r.label}><Td className="font-medium text-zinc-900">{r.label}</Td><Td className="text-right tabular-nums">{r.packages}</Td><Td className="text-right tabular-nums">{formatMoney(Math.round(r.cents))}</Td></tr>)}</tbody></Table>}
        </Card>
        <Card title="Where packages go" tone="sky">{dorms.length ? <BarList format="number" items={dorms.slice(0, 12)} /> : <p className="text-sm text-zinc-600">Nothing in this period.</p>}</Card>
      </div>
    </>
  );
}

async function Orders({ ctx, basePath, searchParams }: PortalPageProps) {
  const path = `${basePath}/sales`;
  const query = searchParams.q ?? '';
  const filter = orderFilter(searchParams.show);
  const page = pageOf(searchParams.page);
  const { rows, total } = await withScope(ctx, P.moneyRead, (s) => listOrders(s, brmOrders, { query, filter, page }));
  return (
    <>
      <SearchBar action={path} keep={{ view: 'orders', show: searchParams.show }} query={query} placeholder="Order number, name, email, tracking number"><a href={hrefWith(`/console/${ctx.business.slug}/${ctx.environment}/app-export/orders`, { q: query, show: filter })} className={buttonClass({ variant: 'ghost' })}>Download as spreadsheet</a></SearchBar>
      <Chips label="Show orders" current={filter} items={ORDER_FILTERS.map((f) => ({ key: f.key, label: f.label, href: hrefWith(path, { view: 'orders', q: query, show: f.key }) }))} />
      <Card flush>
        {rows.length ? <OrderLines orders={rows} base={basePath} /> : <EmptyState title="No orders match" />}
        {total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => hrefWith(path, { view: 'orders', q: query, show: searchParams.show, page: String(n) })} /> : null}
      </Card>
    </>
  );
}

export function SalesPage(props: PortalPageProps) {
  const orders = props.searchParams.view === 'orders';
  const path = `${props.basePath}/sales`;
  return (
    <div className="space-y-4">
      <PageHeader title="Sales" description="Payments and refunds happen in Shopify. This is a copy." />
      <Chips label="Sales pages" current={orders ? 'orders' : ''} items={[{ key: '', label: 'Summary', href: path }, { key: 'orders', label: 'Orders', href: `${path}?view=orders` }]} />
      {orders ? <Orders {...props} /> : <Summary {...props} />}
    </div>
  );
}

export async function OrderPage({ ctx, params, basePath }: PortalPageProps) {
  const { o, packages, today } = await withScope(ctx, P.moneyRead, async (s) => {
    const order = await getOrder(s, brmOrders, params.id);
    return { o: order, packages: can(ctx, P.packagesRead) ? await packagesOfOrder(s, order.id) : [], today: todayIn(s) };
  });
  return (
    <div className="space-y-4">
      <BackLink href={`${basePath}/sales?view=orders`}>Orders</BackLink>
      <PageHeader title={`Order #${o.orderNumber}`} description={`${o.buyerName ?? 'No name'}, ${formatDateTime(o.placedAt)}`} actions={<OrderSource button orderNumber={o.orderNumber} href={admin.order(o.shopifyId, o.orderNumber)}>Open in Shopify</OrderSource>} />
      {packages.length ? <Section title="Packages"><PackageList>{packages.map((p) => <PackageRow key={p.id} p={p} base={basePath} today={today} timeZone={ctx.business.timeZone} />)}</PackageList></Section> : null}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="What was bought" tone="sky">
          <ul className="space-y-4">
            {o.lines.map((l, i) => (
              <li key={i} className="text-sm">
                <p className="flex justify-between gap-3 font-medium text-zinc-900"><span>{l.quantity > 1 ? `${l.quantity} × ` : ''}{l.title}{l.variant ? `, ${l.variant}` : ''}</span><span className="tabular-nums">{formatMoney(l.netCents)}</span></p>
                {l.properties.length ? <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-xs text-zinc-600">{l.properties.map((x) => <div key={x.key} className="contents"><dt>{x.key}</dt><dd className="break-all text-zinc-800">{x.value}</dd></div>)}</dl> : null}
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Payment" tone="emerald">
          <Facts half>
            <Fact label="Status"><PaymentBadge order={o} /></Fact>
            <Fact label="Total">{formatMoney(o.totalCents)}</Fact>
            <Fact label="Refunded">{o.refundedCents ? formatMoney(o.refundedCents) : 'Nothing'}</Fact>
            <Fact label="Kept">{formatMoney(keptCents(o))}</Fact>
            {o.discountCents ? <Fact label="Discount">{formatMoney(o.discountCents)}</Fact> : null}
            <Fact label="Fraud check">{o.risk ? words(o.risk) : 'Not checked'}</Fact>
          </Facts>
        </Card>
        <Card title="Buyer" tone="sky">
          <Facts half>
            <Fact label="Name">{o.customerId && can(ctx, 'customers.read') ? <PageLink href={`${basePath}/customers/${o.customerId}`}>{o.buyerName ?? 'Open'}</PageLink> : o.buyerName}</Fact>
            <Fact label="Phone"><PhoneLink phone={o.buyerPhone} /></Fact>
            <Fact label="Email"><EmailLink email={o.buyerEmail} /></Fact>
            {o.note ? <Fact label="Note in Shopify">{o.note}</Fact> : null}
            {o.tags.length ? <Fact label="Tags">{o.tags.join(', ')}</Fact> : null}
          </Facts>
        </Card>
      </div>
      <p className="text-sm text-zinc-600">Refunds are made in Shopify. <Link href={`${basePath}/sales?view=orders&show=refunded`} className="font-medium text-sky-800 hover:underline">See every refunded order</Link></p>
    </div>
  );
}
