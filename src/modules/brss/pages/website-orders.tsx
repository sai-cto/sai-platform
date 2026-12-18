/**
 * WEBSITE ORDERS (docs/brss/website-orders.md): orders sent in by the website's order form,
 * waiting for a manager to make the order or turn it down. The form is off until the managers
 * approve it; this page says so.
 */
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { formatDateTime, formatDay } from '@/ui/format';
import { Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { acceptWebsiteOrderAction, turnDownWebsiteOrderAction } from '../actions';
import { APPOINTMENT_TYPE_LABELS, ORDER_TYPE_LABELS } from '../constants';
import { P } from '../permissions';
import type { AppointmentType, OrderType, WebsiteOrderStatus } from '../schema';
import { PAGE_SIZE, pageOf } from '../services/common';
import { getWebsiteOrder, listWebsiteOrders, WEBSITE_ORDER_FILTERS, websiteOrdersState } from '../services/website-orders';
import { Empty, Fact, Facts, hrefWith, Loadable, Note, PageLink, Pills, Section } from './parts';

const STATUS: Record<WebsiteOrderStatus, { label: string; tone: 'blue' | 'green' | 'neutral' }> = {
  new: { label: 'Waiting', tone: 'blue' },
  accepted: { label: 'Order made', tone: 'green' },
  turned_down: { label: 'Turned down', tone: 'neutral' },
};

const typesText = (types: OrderType[]) => types.map((t) => ORDER_TYPE_LABELS[t] ?? t).join(', ');

async function FormState({ ctx, basePath }: Pick<PortalPageProps, 'ctx' | 'basePath'>) {
  const state = await websiteOrdersState(ctx);
  if (state.setting && state.here)
    return (
      <Note tone="green" title="The website's order form is on" testId="website-orders-state">
        Orders sent from {state.origins.join(', ')} arrive here. Nothing is booked or charged until you make the order.
      </Note>
    );
  return (
    <Note tone="amber" title="The website's order form is off" testId="website-orders-state">
      The website works as it does today and nothing arrives here.{' '}
      {!state.setting ? (
        <>
          To try it, a manager switches on {can(ctx, P.settingsManage) ? <PageLink href={`${basePath}/settings`}>Settings › Take orders from the website</PageLink> : 'Settings › Take orders from the website'}
          {state.here ? '.' : ', and the CTO turns on the server’s switch (docs/brss/website-orders.md).'}
        </>
      ) : (
        <>The server’s switch is {state.server ? `set for ${state.server === 'live' ? 'Live' : 'Test mode'}, not here` : 'off'} (docs/brss/website-orders.md).</>
      )}
    </Note>
  );
}

export function WebsiteOrdersPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const page = pageOf(searchParams.page);
  const here = `${basePath}/website-orders`;
  const filter = searchParams.filter && searchParams.filter in WEBSITE_ORDER_FILTERS ? searchParams.filter : 'new';
  return (
    <div className="space-y-4">
      <PageHeader title="Website orders" description="Orders sent from the website's order form. Read each one, then make the order (with the visit asked for) or turn it down." />
      <FormState ctx={ctx} basePath={basePath} />
      <Pills label="Show" testIdPrefix="wo-filter" items={Object.entries(WEBSITE_ORDER_FILTERS).map(([key, f]) => ({ key, label: f.label, href: hrefWith(here, {}, { filter: key }), active: key === filter }))} />
      <Section title={WEBSITE_ORDER_FILTERS[filter].label} flush>
        <Loadable load={() => listWebsiteOrders(ctx, { page, filter })} what="the website orders">
          {({ rows, total }) =>
            rows.length === 0 ? (
              <Empty title="No website orders here" />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th className="max-sm:hidden">Received</Th>
                      <Th>Customer</Th>
                      <Th className="max-md:hidden">For</Th>
                      <Th className="max-md:hidden">Visit asked for</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((w) => (
                      <tr key={w.id} data-testid="website-order-row">
                        <Td className="whitespace-nowrap max-sm:hidden">{formatDateTime(w.receivedAt)}</Td>
                        <Td>
                          <PageLink href={`${here}/${w.id}`}>{`${w.firstName} ${w.lastName}`}</PageLink>
                          <span className="block text-xs text-zinc-500">{w.email}</span>
                        </Td>
                        <Td className="max-md:hidden">{typesText(w.types)}</Td>
                        <Td className="max-md:hidden">{w.visit ? `${APPOINTMENT_TYPE_LABELS[w.visit.type as AppointmentType] ?? w.visit.type}, ${formatDay(w.visit.day)}, ${w.visit.timeWindow}` : '—'}</Td>
                        <Td>
                          <Badge tone={STATUS[w.status].tone}>{STATUS[w.status].label}</Badge>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, { filter }, { page: String(p) })} />
              </>
            )
          }
        </Loadable>
      </Section>
    </div>
  );
}

export async function WebsiteOrderPage({ ctx, params, basePath }: PortalPageProps) {
  const { row: w, problems, openOrders } = await getWebsiteOrder(ctx, params.id ?? '');
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const v = w.visit;
  const write = can(ctx, P.ordersWrite) && w.status === 'new';
  return (
    <div className="max-w-3xl space-y-4" data-testid="website-order">
      <PageHeader title={`${w.firstName} ${w.lastName}`} description={`Website order received ${formatDateTime(w.receivedAt)}`} />
      {w.status !== 'new' ? (
        <Note tone={w.status === 'accepted' ? 'green' : 'blue'} title={w.status === 'accepted' ? `Order made by ${w.reviewedBy ?? 'a manager'}` : `Turned down by ${w.reviewedBy ?? 'a manager'}`}>
          {w.reviewNote}
          {w.orderId ? (
            <>
              {' '}
              <PageLink href={`${basePath}/orders/${w.orderId}`}>Open the order</PageLink>
            </>
          ) : null}
        </Note>
      ) : null}
      {problems.length ? (
        <Note tone="amber" title="Check before making the order" testId="website-order-problems">
          <ul className="list-disc pl-5">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          {openOrders.map((o) => (
            <PageLink key={o.id} href={`${basePath}/orders/${o.id}`}>{`Order ${o.orderNumber}`}</PageLink>
          ))}
        </Note>
      ) : null}
      <Section title="Customer">
        <Facts>
          <Fact label="Email">{w.email}</Fact>
          <Fact label="Phone">{w.phone}</Fact>
          <Fact label="NetID">{w.netId}</Fact>
          <Fact label="Class year">{w.classYear}</Fact>
          <Fact label="Found us through">{w.referrer}</Fact>
        </Facts>
      </Section>
      <Section title="Order">
        <Facts>
          <Fact label="For">{typesText(w.types)}</Fact>
          <Fact label="Storage term">{w.storageTermMonths ? `${w.storageTermMonths} months` : null}</Fact>
          <Fact label="Extra cover">{w.insuranceExtraCents ? `$${(w.insuranceExtraCents / 100).toFixed(2)}` : null}</Fact>
          {w.shipHome ? <Fact label="Ship to" wide>{[w.shipHome.name, w.shipHome.address1, w.shipHome.address2, [w.shipHome.city, w.shipHome.state, w.shipHome.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</Fact> : null}
          {w.supplies.length ? <Fact label="Supplies" wide>{w.supplies.map((s) => `${s.quantity} × ${s.name}`).join(', ')}</Fact> : null}
          {w.notes ? <Fact label="Notes" wide>{w.notes}</Fact> : null}
        </Facts>
      </Section>
      {v ? (
        <Section title="Visit asked for">
          <Facts>
            <Fact label="Visit">{APPOINTMENT_TYPE_LABELS[v.type as AppointmentType] ?? v.type}</Fact>
            <Fact label="Date">{formatDay(v.day)}</Fact>
            <Fact label="Window">{v.timeWindow}</Fact>
            <Fact label="Where" wide>{[v.region, v.building, v.room, v.address1, v.address2, [v.city, v.state, v.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</Fact>
            <Fact label="Boxes">{v.estimatedBoxes}</Fact>
            <Fact label="Other items">{v.estimatedNonBoxed}</Fact>
            {v.notes ? <Fact label="Notes" wide>{v.notes}</Fact> : null}
          </Facts>
        </Section>
      ) : null}
      {write ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Section title="Make the order">
            <ActionForm action={acceptWebsiteOrderAction.bind(null, slug, mode, w.id)} submitLabel="Make the order" resetOnSuccess={false}>
              <p className="text-sm text-zinc-700">Makes the order for this customer{v ? ' and books the visit (unconfirmed)' : ''}. The usual “order received” email goes to the test inbox until customers are emailed.</p>
              {v ? (
                <label className="mt-2 flex items-center gap-2 text-sm">
                  <input type="checkbox" name="override" data-testid="wo-override" /> Book the visit even if the date rules say no
                </label>
              ) : null}
            </ActionForm>
          </Section>
          <Section title="Turn it down">
            <ActionForm action={turnDownWebsiteOrderAction.bind(null, slug, mode, w.id)} submitLabel="Turn down" submitVariant="secondary" resetOnSuccess={false}>
              <Field label="Why (for the record)" htmlFor="wo-reason">
                <input id="wo-reason" name="reason" required maxLength={500} className={inputClass} />
              </Field>
            </ActionForm>
          </Section>
        </div>
      ) : null}
    </div>
  );
}
