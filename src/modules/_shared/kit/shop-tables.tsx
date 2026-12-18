/** The two lists every Shopify-fed app has: orders and customers. Each app adds its own columns around them. */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge } from '@/ui/badge';
import { formatDate, formatMoney, formatPhone } from '@/ui/format';
import { Table, Td, Th } from '@/ui/layout';
import { RowLink } from '@/ui/row-link';
import { keptCents } from '../shop/money';
import { nameOf, type CustomerRow } from '../shop/read';
import type { ShopOrder } from '../shop/tables';
import { isWebsiteOrder, words } from '../shop/text';
import { OutsideLink } from './kit';

/** Where the order can be seen in full: in Shopify, or nowhere else when it came from the website. */
export function OrderSource({ orderNumber, href, children, button }: { orderNumber: string | null; href: string; children: ReactNode; button?: boolean }) {
  return isWebsiteOrder(orderNumber) ? <Badge tone="violet">Placed on the website</Badge> : <OutsideLink href={href} button={button}>{children}</OutsideLink>;
}

export function PaymentBadge({ order }: { order: Pick<ShopOrder, 'readFrom' | 'financialStatus' | 'canceledAt' | 'totalCents' | 'refundedCents'> }) {
  if (order.readFrom === 'website') return <Badge tone="violet">Test payment</Badge>;
  if (order.canceledAt) return <Badge tone="red">Cancelled</Badge>;
  if (order.refundedCents > 0) return <Badge tone={order.refundedCents >= order.totalCents ? 'red' : 'amber'}>{order.refundedCents >= order.totalCents ? 'Refunded' : `${formatMoney(order.refundedCents)} refunded`}</Badge>;
  return <Badge tone={order.financialStatus === 'paid' ? 'green' : 'amber'}>{words(order.financialStatus)}</Badge>;
}

export function OrdersTable({ orders, hrefFor, column, describe }: { orders: ShopOrder[]; hrefFor: (id: string) => string; /** What the app's own column is called. */ column: string; describe: (order: ShopOrder) => ReactNode }) {
  return (
    <Table>
      <thead><tr><Th>Order</Th><Th className="hidden sm:table-cell">Date</Th><Th className="hidden sm:table-cell">Buyer</Th><Th className="hidden md:table-cell">{column}</Th><Th>Payment</Th><Th className="text-right">Kept</Th></tr></thead>
      <tbody>
        {orders.map((o) => (
          <RowLink key={o.id} href={hrefFor(o.id)} testId="order-row">
            <Td className="font-medium text-zinc-900"><Link href={hrefFor(o.id)}>#{o.orderNumber}</Link><span className="block text-xs font-normal break-words text-zinc-600 sm:hidden">{o.buyerName ?? 'No name'}<span className="block">{formatDate(o.placedAt)}</span></span></Td>
            <Td className="hidden whitespace-nowrap sm:table-cell">{formatDate(o.placedAt)}</Td>
            <Td className="hidden break-words sm:table-cell">{o.buyerName ?? '—'}</Td>
            <Td className="hidden md:table-cell">{describe(o) || '—'}</Td>
            <Td><span className="flex flex-wrap gap-1"><PaymentBadge order={o} />{o.risk === 'high' ? <Badge tone="red">Fraud warning</Badge> : null}</span></Td>
            <Td className="text-right tabular-nums">{formatMoney(keptCents(o))}</Td>
          </RowLink>
        ))}
      </tbody>
    </Table>
  );
}

export function CustomersTable({ rows, hrefFor, money }: { rows: CustomerRow[]; hrefFor: (id: string) => string; money: boolean }) {
  return (
    <Table>
      <thead><tr><Th>Customer</Th><Th className="hidden sm:table-cell">Email</Th><Th className="hidden md:table-cell">Phone</Th><Th className="text-right">Orders</Th>{money ? <Th className="text-right">Spent</Th> : null}<Th className="hidden text-right sm:table-cell">Last order</Th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <RowLink key={r.customer.id} href={hrefFor(r.customer.id)} testId="customer-row">
            <Td className="font-medium break-words text-zinc-900"><Link href={hrefFor(r.customer.id)}>{nameOf(r.customer)}</Link>{r.lastOrderAt ? <span className="block text-xs font-normal text-zinc-600 sm:hidden">Last order {formatDate(r.lastOrderAt)}</span> : null}</Td>
            <Td className="hidden break-all sm:table-cell">{r.customer.email ?? '—'}</Td>
            <Td className="hidden whitespace-nowrap md:table-cell">{r.customer.phone ? formatPhone(r.customer.phone) : '—'}</Td>
            <Td className="text-right tabular-nums">{r.orders}</Td>
            {money ? <Td className="text-right tabular-nums">{formatMoney(r.keptCents)}</Td> : null}
            <Td className="hidden text-right whitespace-nowrap sm:table-cell">{r.lastOrderAt ? formatDate(r.lastOrderAt) : '—'}</Td>
          </RowLink>
        ))}
      </tbody>
    </Table>
  );
}
