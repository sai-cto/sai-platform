/** CUSTOMERS: everyone Shopify knows, what they rented and what they spent. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { buttonClass } from '@/ui/button';
import { formatMoney } from '@/ui/format';
import { Card, EmptyState, PageHeader } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { BackLink, Chips, ContactButtons, EmailLink, Fact, Facts, Notes, NumberCard, PhoneLink, SearchBar, hrefWith } from '../../_shared/kit/kit';
import { PAGE_SIZE, pageOf } from '../../_shared/kit/services';
import { CustomersTable } from '../../_shared/kit/shop-tables';
import { addUpMoney } from '../../_shared/shop/money';
import { CUSTOMER_FILTERS, customerFilter, getCustomer, listCustomers, nameOf } from '../../_shared/shop/read';
import { addNoteAction } from '../actions';
import { P } from '../permissions';
import { cbbOrders } from '../schema';
import { bedsOfCustomer, todayIn } from '../services/beds';
import { notesFor } from '../services/rentals';
import { OrderLines } from './money';
import { BedBadges, bedLine, placeOf } from './parts';

export async function CustomersPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const query = searchParams.q ?? '';
  const filter = query ? 'all' : customerFilter(searchParams.show);
  const page = pageOf(searchParams.page);
  const money = can(ctx, P.moneyRead);
  const { rows, total } = await withScope(ctx, 'customers.read', (s) => listCustomers(s, cbbOrders, { query, filter, page }));
  const path = `${basePath}/customers`;
  const keep = { show: searchParams.show };
  return (
    <div className="space-y-4">
      {/* The website works in test mode for now, so only test mode has its messages. */}
      <PageHeader title="Customers" actions={<>{ctx.environment === 'sandbox' ? <Link href={`${basePath}/messages`} className={buttonClass({ variant: 'secondary' })}>Website messages</Link> : null}{money ? <a href={hrefWith(`/console/${ctx.business.slug}/${ctx.environment}/app-export/customers`, { q: query, show: filter })} className={buttonClass({ variant: 'secondary' })}>Download as spreadsheet</a> : null}</>} />
      <SearchBar action={path} keep={keep} query={query} placeholder="Name, email or phone" />
      {query ? <p className="text-sm text-zinc-600">{total} found for “{query}”. <Link href={path} className="font-medium text-sky-800 hover:underline">Clear the search</Link></p> : <Chips current={filter} label="Show customers" items={CUSTOMER_FILTERS.map((f) => ({ key: f.key, label: f.label, href: hrefWith(path, { show: f.key }) }))} />}
      <Card flush>
        {rows.length === 0 ? <EmptyState title="Nobody here">{query ? 'Try part of the name or the email.' : 'Customers arrive with their Shopify orders.'}</EmptyState> : (
          <CustomersTable rows={rows} hrefFor={(id) => `${path}/${id}`} money={money} />
        )}
        {total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => hrefWith(path, { ...keep, q: query, page: String(n) })} /> : null}
      </Card>
    </div>
  );
}

export async function CustomerPage({ ctx, params, basePath }: PortalPageProps) {
  const money = can(ctx, P.moneyRead);
  const data = await withScope(ctx, 'customers.read', async (s) => {
    const found = await getCustomer(s, cbbOrders, params.id);
    return { ...found, today: todayIn(s), beds: can(ctx, P.rentalsRead) ? await bedsOfCustomer(s, params.id) : [], notes: await notesFor(s, { customerId: params.id }) };
  });
  const { customer, orders, beds, today } = data;
  const sum = addUpMoney(orders, ctx.business.timeZone);
  return (
    <div className="space-y-4">
      <BackLink href={`${basePath}/customers`}>Customers</BackLink>
      <PageHeader title={nameOf(customer)} />
      <ContactButtons phone={customer.phone ?? beds[0]?.rental.phone} email={customer.email} />
      {money ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <NumberCard label="Orders" value={String(orders.length)} />
          <NumberCard label="Beds rented" value={String(beds.filter((b) => b.group !== 'canceled').length)} />
          <NumberCard label="Spent" value={formatMoney(sum.keptCents)} hint={sum.refundedCents ? `after ${formatMoney(sum.refundedCents)} refunded` : undefined} />
        </div>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Beds" tone="sky" flush={beds.length > 0}>
          {beds.length === 0 ? <p className="text-sm text-zinc-600">This person has not rented a bed.</p> : (
            <ul className="divide-y divide-zinc-100">
              {beds.map((b) => <li key={b.rental.id}><Link href={`${basePath}/rentals/${b.rental.id}`} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm hover:bg-zinc-50"><span><span className="font-medium text-zinc-900">{bedLine(b)}</span><span className="block text-zinc-600">{placeOf(b)}</span></span><span className="flex gap-1"><BedBadges bed={b} today={today} /></span></Link></li>)}
            </ul>
          )}
        </Card>
        <Card title="Contact" tone="sky">
          <Facts half>
            <Fact label="Email"><EmailLink email={customer.email} /></Fact>
            <Fact label="Phone"><PhoneLink phone={customer.phone} /></Fact>
            {customer.notes ? <Fact label="Note in Shopify">{customer.notes}</Fact> : null}
          </Facts>
        </Card>
        {money ? <Card title="Orders" tone="neutral" flush={orders.length > 0}>{orders.length ? <OrderLines orders={orders} base={basePath} /> : <p className="text-sm text-zinc-600">No orders.</p>}</Card> : null}
        <Notes action={addNoteAction.bind(null, ctx.business.slug, ctx.environment, { customerId: customer.id })} notes={data.notes} canWrite={can(ctx, P.visitsWrite)} />
      </div>
    </div>
  );
}
