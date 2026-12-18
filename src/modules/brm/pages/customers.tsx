/** CUSTOMERS: who uses the mailroom, how often, and where their packages go. */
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
import { placeOf } from '../board';
import { P } from '../permissions';
import { brmOrders } from '../schema';
import { notesFor, packagesOfCustomer, todayIn } from '../services/packages';
import { PackageList, PackageRow, Section } from './parts';
import { OrderLines } from './sales';

export async function CustomersPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const query = searchParams.q ?? '';
  const filter = query ? 'all' : customerFilter(searchParams.show);
  const page = pageOf(searchParams.page);
  const money = can(ctx, P.moneyRead);
  const { rows, total } = await withScope(ctx, 'customers.read', (s) => listCustomers(s, brmOrders, { query, filter, page }));
  const path = `${basePath}/customers`;
  return (
    <div className="space-y-4">
      {/* The website works in test mode for now, so only test mode has its messages. */}
      <PageHeader title="Customers" actions={<>{ctx.environment === 'sandbox' ? <Link href={`${basePath}/messages`} className={buttonClass({ variant: 'secondary' })}>Website messages</Link> : null}{money ? <a href={hrefWith(`/console/${ctx.business.slug}/${ctx.environment}/app-export/customers`, { q: query, show: filter })} className={buttonClass({ variant: 'secondary' })}>Download as spreadsheet</a> : null}</>} />
      <SearchBar action={path} keep={{ show: searchParams.show }} query={query} placeholder="Name, email or phone" />
      {query ? <p className="text-sm text-zinc-600">{total} found for “{query}”. <Link href={path} className="font-medium text-sky-800 hover:underline">Clear the search</Link></p> : <Chips current={filter} label="Show customers" items={CUSTOMER_FILTERS.map((f) => ({ key: f.key, label: f.label, href: hrefWith(path, { show: f.key }) }))} />}
      <Card flush>
        {rows.length === 0 ? <EmptyState title="Nobody here">{query ? 'Try part of the name or the email.' : 'Customers arrive with their Shopify orders.'}</EmptyState> : <CustomersTable rows={rows} hrefFor={(id) => `${path}/${id}`} money={money} />}
        {total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(n) => hrefWith(path, { show: searchParams.show, q: query, page: String(n) })} /> : null}
      </Card>
    </div>
  );
}

export async function CustomerPage({ ctx, params, basePath }: PortalPageProps) {
  const money = can(ctx, P.moneyRead);
  const { customer, orders, packages, notes, today } = await withScope(ctx, 'customers.read', async (s) => ({ ...(await getCustomer(s, brmOrders, params.id)), today: todayIn(s), packages: can(ctx, P.packagesRead) ? await packagesOfCustomer(s, params.id) : [], notes: await notesFor(s, { customerId: params.id }) }));
  const sum = addUpMoney(orders, ctx.business.timeZone);
  const places = [...new Set(packages.filter((p) => p.building).map(placeOf))];
  return (
    <div className="space-y-4">
      <BackLink href={`${basePath}/customers`}>Customers</BackLink>
      <PageHeader title={nameOf(customer)} description={places.slice(0, 2).join(' · ') || undefined} />
      <ContactButtons phone={customer.phone ?? packages[0]?.phone} email={customer.email} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <NumberCard label="Packages" value={String(packages.filter((p) => !p.closed).length)} />
        <NumberCard label="Orders" value={String(orders.length)} />
        {money ? <NumberCard label="Spent" value={formatMoney(sum.keptCents)} hint={sum.refundedCents ? `after ${formatMoney(sum.refundedCents)} refunded` : undefined} /> : null}
      </div>
      <Section title="Packages">{packages.length ? <PackageList>{packages.map((p) => <PackageRow key={p.id} p={p} base={basePath} today={today} timeZone={ctx.business.timeZone} />)}</PackageList> : <p className="text-sm text-zinc-600">None yet.</p>}</Section>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Contact" tone="sky">
          <Facts half>
            <Fact label="Email"><EmailLink email={customer.email} /></Fact>
            <Fact label="Phone"><PhoneLink phone={customer.phone} /></Fact>
            {places.length ? <Fact label="Delivered to">{places.join(', ')}</Fact> : null}
            {customer.notes ? <Fact label="Note in Shopify">{customer.notes}</Fact> : null}
          </Facts>
        </Card>
        <Notes action={addNoteAction.bind(null, ctx.business.slug, ctx.environment, { customerId: customer.id })} notes={notes} canWrite={can(ctx, P.packagesWrite)} />
      </div>
      {money && orders.length ? <Card title="Orders" flush><OrderLines orders={orders} base={basePath} /></Card> : null}
    </div>
  );
}
