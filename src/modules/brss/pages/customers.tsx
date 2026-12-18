/** CUSTOMERS: the list, a new customer, and one customer with their orders and items. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { formatDateTime, formatDay, formatMoney, formatPhone } from '@/ui/format';
import { Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { RowLink } from '@/ui/row-link';
import { createCustomerAction, removeCardAction, saveCardAction, updateCustomerAction } from '../actions';
import { AFFILIATIONS, ARTICLE_TYPE_LABELS, COLLEGES, REFERRERS } from '../constants';
import { P } from '../permissions';
import { locationText } from '../rules';
import { PAGE_SIZE, pageOf } from '../services/common';
import { getCustomer, listCustomers } from '../services/customers';
import { customerCards } from '../services/payments';
import type { BusinessContext } from '@/core/tenancy/context';
import { ConfirmButton } from '@/ui/confirm-button';
import { AttemptKey } from './attempt-key';
import { CardsOff, cardLabel } from './card-pay';
import { DialogButton } from './dialog-button';
import { Check, Empty, ExportButton, Fact, Facts, hrefWith, ItemStatusBadge, Loadable, OrderStatusBadge, OrderTypes, PageLink, Section, Select, TestBadge, FilterBar } from './parts';

export function CustomersPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const page = pageOf(searchParams.page);
  const here = `${basePath}/customers`;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Customers"
        description="Search by name, email, phone or NetID."
        actions={
          <>
            <ExportButton ctx={ctx} list="customers" searchParams={searchParams} />
            {can(ctx, P.customersManage) ? (
              <DialogButton label="New customer" title="New customer" wide testId="new-customer">
                <ActionForm action={createCustomerAction.bind(null, ctx.business.slug, ctx.environment)} submitLabel="Add customer">
                  <CustomerFields />
                </ActionForm>
              </DialogButton>
            ) : null}
          </>
        }
      />
      <FilterBar action={here} search={<input name="q" type="search" defaultValue={searchParams.q ?? ''} placeholder="Search customers" aria-label="Search customers" className={inputClass} />} />
      <Section title="Customers" flush>
        <Loadable load={() => listCustomers(ctx, { q: searchParams.q, page })} what="customers">
          {({ rows, total }) =>
            rows.length === 0 ? (
              <Empty title="No customers match" />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Name</Th>
                      <Th className="max-md:hidden">Email</Th>
                      <Th className="max-sm:hidden">Phone</Th>
                      <Th className="max-sm:hidden">NetID</Th>
                      <Th className="max-lg:hidden">Class</Th>
                      <Th className="text-right">Orders</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ customer, profile, orders }) => (
                      <RowLink key={customer.id} href={`${basePath}/customers/${customer.id}`} testId="customer-row">
                        <Td>
                          <PageLink href={`${basePath}/customers/${customer.id}`}>{`${customer.firstName} ${customer.lastName}`.trim() || 'Customer'}</PageLink>
                          <span className="block max-w-56 truncate text-xs text-zinc-500 md:hidden">{[customer.email, profile?.netId].filter(Boolean).join(' · ')}</span>
                        </Td>
                        <Td className="max-md:hidden">{customer.email ?? '—'}</Td>
                        <Td className="whitespace-nowrap max-sm:hidden">{formatPhone(customer.phone) || '—'}</Td>
                        <Td className="max-sm:hidden">{profile?.netId ?? '—'}</Td>
                        <Td className="max-lg:hidden">{profile?.classYear ?? '—'}</Td>
                        <Td className="text-right tabular-nums">{orders}</Td>
                      </RowLink>
                    ))}
                  </tbody>
                </Table>
                <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
              </>
            )
          }
        </Loadable>
      </Section>
    </div>
  );
}

type CustomerValue = Awaited<ReturnType<typeof getCustomer>>;

function CustomerFields({ value }: { value?: CustomerValue }) {
  const c = value?.customer;
  const p = value?.profile;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="First name" htmlFor="c-first">
          <input id="c-first" name="firstName" defaultValue={c?.firstName ?? ''} className={inputClass} />
        </Field>
        <Field label="Last name" htmlFor="c-last">
          <input id="c-last" name="lastName" defaultValue={c?.lastName ?? ''} className={inputClass} />
        </Field>
        <Field label="Email" htmlFor="c-email">
          <input id="c-email" name="email" type="email" defaultValue={c?.email ?? ''} className={inputClass} />
        </Field>
        <Field label="Phone" htmlFor="c-phone">
          <input id="c-phone" name="phone" defaultValue={c?.phone ?? ''} className={inputClass} />
        </Field>
        <Field label="NetID" htmlFor="c-netid">
          <input id="c-netid" name="netId" defaultValue={p?.netId ?? ''} className={inputClass} />
        </Field>
        <Field label="Class year" htmlFor="c-year">
          <input id="c-year" name="classYear" defaultValue={p?.classYear ?? ''} placeholder="2028 or N/A" className={inputClass} />
        </Field>
        <Field label="Major" htmlFor="c-major">
          <input id="c-major" name="major" defaultValue={p?.major ?? ''} className={inputClass} />
        </Field>
        <Field label="College" htmlFor="c-college">
          <Select id="c-college" name="college" defaultValue={p?.college ?? ''}>
            <option value="">—</option>
            {COLLEGES.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label="Cornell affiliation" htmlFor="c-aff">
          <Select id="c-aff" name="affiliation" defaultValue={p?.affiliation ?? ''}>
            <option value="">—</option>
            {AFFILIATIONS.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label="How they found us" htmlFor="c-ref">
          <Select id="c-ref" name="referrer" defaultValue={p?.referrer ?? ''}>
            <option value="">—</option>
            {REFERRERS.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Notes" htmlFor="c-notes">
        <textarea id="c-notes" name="notes" rows={2} defaultValue={c?.notes ?? ''} className={inputClass} />
      </Field>
      <Check name="smsMarketingOptIn" label="Customer asked for marketing texts (opt-in only; the date and source are recorded)" defaultChecked={p?.smsMarketingOptIn} />
    </div>
  );
}

export async function CustomerPage({ ctx, params, basePath }: PortalPageProps) {
  const value = await getCustomer(ctx, params.id ?? '');
  const { customer, profile, orders, items } = value;
  return (
    <div className="space-y-4" data-testid="customer-page">
      <PageHeader
        title={`${customer.firstName} ${customer.lastName}`.trim() || 'Customer'}
        description={[customer.email, formatPhone(customer.phone), profile?.netId].filter(Boolean).join(' · ')}
        actions={
          <>
            {can(ctx, P.ordersWrite) ? (
              <Link href={`${basePath}/orders/new?find=${encodeURIComponent(customer.email ?? customer.lastName)}&customerId=${customer.id}`} className="inline-flex h-11 items-center rounded-md bg-[#B31B1B] px-3 text-sm font-semibold text-on-accent sm:h-8">
                New order
              </Link>
            ) : null}
            {can(ctx, P.customersManage) ? (
              <DialogButton label="Edit" title="Edit customer" wide testId="edit-customer">
                <ActionForm action={updateCustomerAction.bind(null, ctx.business.slug, ctx.environment, customer.id)} submitLabel="Save" resetOnSuccess={false}>
                  <CustomerFields value={value} />
                </ActionForm>
              </DialogButton>
            ) : null}
          </>
        }
      />
      <Section title="Account" tone="sky">
        <Facts>
          <Fact label="Class year">{profile?.classYear}</Fact>
          <Fact label="Major">{profile?.major}</Fact>
          <Fact label="College">{profile?.college}</Fact>
          <Fact label="Affiliation">{profile?.affiliation}</Fact>
          <Fact label="How they found us">{profile?.referrer}</Fact>
          <Fact label="Marketing texts">{profile?.smsMarketingOptIn ? `Opted in${profile.smsConsentAt ? ` ${formatDateTime(profile.smsConsentAt)}` : ''}` : 'Not opted in'}</Fact>
          <Fact label="Customer since">{profile?.sfCreatedAt ? formatDay(profile.sfCreatedAt.toISOString().slice(0, 10)) : formatDay(customer.createdAt.toISOString().slice(0, 10))}</Fact>
          <Fact label="Salesforce user">{profile?.sfId}</Fact>
        </Facts>
        {customer.notes ? <p className="mt-3 rounded bg-zinc-50 p-2 text-sm whitespace-pre-line">{customer.notes}</p> : null}
      </Section>
      {can(ctx, P.paymentsRead) ? <SavedCardsSection ctx={ctx} customerId={customer.id} canManage={can(ctx, P.paymentsWrite)} /> : null}
      <Section title={`Orders (${orders.length})`} flush>
        {orders.length === 0 ? (
          <Empty compact title="No orders yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Order</Th>
                <Th>Type</Th>
                <Th>Status</Th>
                <Th>Placed</Th>
                <Th className="text-right">Total</Th>
                <Th className="text-right">Paid</Th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <RowLink key={o.id} href={`${basePath}/orders/${o.id}`}>
                  <Td>
                    <PageLink href={`${basePath}/orders/${o.id}`}>{o.orderNumber}</PageLink> {o.isTest ? <TestBadge /> : null}
                  </Td>
                  <Td>
                    <OrderTypes types={o.types} />
                  </Td>
                  <Td>
                    <OrderStatusBadge status={o.status} />
                  </Td>
                  <Td>{formatDay(o.orderDate)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(o.totalCents)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(o.paidCents)}</Td>
                </RowLink>
              ))}
            </tbody>
          </Table>
        )}
      </Section>
      <Section title={`Items (${items.length})`} flush>
        {items.length === 0 ? (
          <Empty compact title="No items" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>Type</Th>
                <Th>Status</Th>
                <Th>Location</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <RowLink key={a.id} href={`${basePath}/items/${a.id}`}>
                  <Td>
                    <PageLink href={`${basePath}/items/${a.id}`}>{a.articleNumber}</PageLink>
                  </Td>
                  <Td>{ARTICLE_TYPE_LABELS[a.type]}</Td>
                  <Td>
                    <ItemStatusBadge status={a.status} />
                  </Td>
                  <Td>{locationText(a) || '—'}</Td>
                </RowLink>
              ))}
            </tbody>
          </Table>
        )}
      </Section>
    </div>
  );
}

/** The customer's saved cards (Stripe test mode): add one on Stripe's page, or remove one. */
async function SavedCardsSection({ ctx, customerId, canManage }: { ctx: BusinessContext; customerId: string; canManage: boolean }) {
  const data = await customerCards(ctx, customerId);
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  return (
    <Section
      title="Saved cards"
      actions={
        canManage && data.available ? (
          <ActionForm action={saveCardAction.bind(null, slug, mode, customerId)} submitLabel="Save a card" submitVariant="secondary">
            <AttemptKey />
          </ActionForm>
        ) : null
      }
    >
      {!data.available ? (
        <CardsOff reason={data.reason ?? ''} />
      ) : data.cards.length === 0 ? (
        <Empty compact title="No saved card" />
      ) : (
        <ul className="divide-y divide-zinc-100" data-testid="saved-cards">
          {data.cards.map((card) => (
            <li key={card.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>
                {cardLabel(card)} <span className="text-xs text-zinc-500">· saved {formatDateTime(card.createdAt)}</span>
              </span>
              {canManage ? (
                <ConfirmButton action={removeCardAction.bind(null, slug, mode, card.id)} variant="ghost" size="sm" confirmTitle="Remove this card?" confirmBody="It is removed at Stripe too and can no longer be charged, for fees or anything else." confirmLabel="Remove">
                  Remove
                </ConfirmButton>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-zinc-500">Cards are typed by the customer on Stripe’s page; only the brand, last four digits and expiry are kept here.</p>
    </Section>
  );
}
