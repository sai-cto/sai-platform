/** SALES: read-only. What sold in Shopify this year, next to the same stretch of last year. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { BarList } from '@/ui/charts';
import { formatDateTime, formatMoney, formatMoneyShort, formatMonth, formatNumber } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { P } from '../permissions';
import { KIND_LABELS } from '../rules';
import { PERIODS, changeText, monthsOf, type Amount, type PeriodKey } from '../sales';
import { todayFor } from '../services/common';
import { loadSales } from '../services/sales';
import { shopifyAnalytics, shopifyHome, shopifyOrder, shopifyProduct } from '../shopify-links';
import type { ProductKind } from '../types';
import { Chips, NumberCard, OutsideLink, formatDay, hrefWith } from './parts';

const KINDS: ProductKind[] = ['yearbook', 'past_yearbook', 'dedication', 'ad', 'register', 'merch', 'shipping', 'other'];
const NONE: Amount = { units: 0, cents: 0 };
const TOP_PRODUCTS = 15;

function Change({ now, before }: { now: number; before: number }) {
  const text = changeText(now, before);
  if (!text) return <span className="text-zinc-600">{now > 0 ? 'New' : '—'}</span>;
  return <span className={text.startsWith('−') ? 'text-red-700' : 'text-emerald-700'}>{text}</span>;
}

const statusText = (status: string) => status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ');

export async function SalesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/sales`;
  const key: PeriodKey = searchParams.period === 'school' ? 'school' : 'year';
  const data = await withScope(ctx, P.salesRead, (s) => loadSales(s, key, todayFor(ctx)));
  const { now, before, current, previous, recent } = data;
  const kinds = KINDS.filter((k) => now.byKind.has(k) || before.byKind.has(k));
  const products = [...now.byProduct.entries()].sort((a, b) => b[1].cents - a[1].cents);
  const months = monthsOf(current);
  // Last year is only comparable when the saved orders go back that far.
  const hasBefore = before.orders > 0;

  return (
    <div className="space-y-4">
      <PageHeader title="Sales" description="What sold in Shopify. For looking only: orders, products and money are managed in Shopify." actions={<><OutsideLink button href={shopifyHome}>Open orders in Shopify</OutsideLink><OutsideLink button href={shopifyAnalytics}>Shopify reports</OutsideLink></>} />
      {data.orderCount === 0 ? (
        <Card>
          <EmptyState title="No Shopify orders here yet" action={can(ctx, P.importsWrite) ? <Link href={`${basePath}/dedications/update-data`} className={buttonClass({ variant: 'primary' })}>Bring in orders</Link> : null}>
            Sales appear once Shopify is connected, or once its “Export orders” file is brought in.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Chips label="Period" current={key} items={PERIODS.map((p) => ({ key: p.key, label: p.label, href: hrefWith(here, {}, { period: p.key === 'year' ? undefined : p.key }) }))} />
            <p className="text-sm text-zinc-600">{formatDay(current.from)} to {formatDay(current.to)}, next to {formatDay(previous.from)} to {formatDay(previous.to)}</p>
          </div>
          {hasBefore ? null : <p className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-700">{`There are no orders here from last year’s dates, so there is nothing to compare with. The oldest order here is from ${formatDay(data.firstOrderAt?.toISOString())}.`}</p>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <NumberCard label="Sales" value={formatMoneyShort(now.total.cents)} hint={hasBefore ? <><Change now={now.total.cents} before={before.total.cents} /> from {formatMoneyShort(before.total.cents)}</> : 'Before tax, shipping and refunds'} testId="sales-total" />
            <NumberCard label="Orders" value={formatNumber(now.orders)} hint={hasBefore ? `${formatNumber(before.orders)} last year` : undefined} testId="sales-orders" />
            <NumberCard label="Items sold" value={formatNumber(now.total.units)} hint={hasBefore ? `${formatNumber(before.total.units)} last year` : undefined} />
            <NumberCard label="Partial refunds" value={formatMoneyShort(now.refundsCents)} hint={hasBefore ? `${formatMoneyShort(before.refundsCents)} last year` : 'Not taken off the sales above'} />
          </div>
          <Card title="By product type" tone="sky" flush>
            <Table>
              <thead><tr><Th>Type</Th><Th className="text-right">Sold</Th><Th className="text-right">This year</Th><Th className="text-right">Last year</Th><Th className="text-right">Change</Th></tr></thead>
              <tbody>
                {kinds.map((k) => {
                  const a = now.byKind.get(k) ?? NONE;
                  const b = before.byKind.get(k) ?? NONE;
                  return (
                    <tr key={k} data-testid={`sales-${k}`}>
                      <Td className="font-medium">{KIND_LABELS[k]}</Td>
                      <Td className="text-right tabular-nums">{formatNumber(a.units)}</Td>
                      <Td className="text-right tabular-nums">{formatMoney(a.cents)}</Td>
                      <Td className="text-right tabular-nums">{hasBefore ? formatMoney(b.cents) : '—'}</Td>
                      <Td className="text-right tabular-nums">{hasBefore ? <Change now={a.cents} before={b.cents} /> : '—'}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Card title="By month" tone="violet"><BarList format="money" items={months.map((m) => ({ label: formatMonth(m), value: now.byMonth.get(m) ?? 0 }))} /></Card>
            <Card title="Best sellers" tone="emerald" flush>
              <Table>
                <thead><tr><Th>Product</Th><Th className="text-right">Sold</Th><Th className="text-right">Sales</Th></tr></thead>
                <tbody>
                  {products.slice(0, TOP_PRODUCTS).map(([title, p]) => (
                    <tr key={title}>
                      <Td>{p.productId ? <OutsideLink href={shopifyProduct(p.productId)}>{title}</OutsideLink> : title}</Td>
                      <Td className="text-right tabular-nums">{formatNumber(p.units)}</Td>
                      <Td className="text-right tabular-nums">{formatMoney(p.cents)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          </div>
          <Card title="Latest orders" flush>
            <Table>
              <thead><tr><Th>Order</Th><Th>Placed</Th><Th>What</Th><Th>Payment</Th><Th className="text-right">Total</Th></tr></thead>
              <tbody>
                {recent.map((o) => (
                  <tr key={o.id} data-testid="sales-order">
                    <Td className="whitespace-nowrap"><OutsideLink href={shopifyOrder(o)}>#{o.orderNumber}</OutsideLink></Td>
                    <Td className="whitespace-nowrap">{formatDateTime(o.placedAt)}</Td>
                    <Td><span className="line-clamp-2 max-w-80">{o.lines.map((l) => `${l.quantity > 1 ? `${l.quantity} × ` : ''}${l.title}`).join(', ') || '—'}</span></Td>
                    <Td>{o.canceledAt ? <Badge tone="red">Cancelled</Badge> : <Badge tone={o.financialStatus === 'paid' ? 'green' : 'amber'}>{statusText(o.financialStatus)}</Badge>}</Td>
                    <Td className="text-right tabular-nums">{formatMoney(o.totalCents)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </>
      )}
    </div>
  );
}
