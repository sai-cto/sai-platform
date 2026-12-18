/**
 * ORDERS: the list (search, filters, CSV), a new order, and the order page: what it is, its
 * visits as a timeline, its items with locations, the price with tax, payments, and every
 * change ever made to it.
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatDay, formatMoney, formatPhone } from '@/ui/format';
import { Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { RowLink } from '@/ui/row-link';
import {
  addOrderLineAction,
  createAppointmentAction,
  createOrderAction,
  discardedAction,
  orderItemsStatusAction,
  orderStatusAction,
  recalculateOrderAction,
  cancelCardAction,
  cardPaymentAction,
  recordPaymentAction,
  refundAction,
  removeOrderLineAction,
  updateOrderAction,
} from '../actions';
import { ARTICLE_STATUSES, ARTICLE_STATUS_LABELS, ARTICLE_TYPE_LABELS, ORDER_STATUSES, ORDER_STATUS_LABELS, ORDER_TYPES, ORDER_TYPE_LABELS, ORDER_WAREHOUSES, PAYMENT_METHODS, PAYMENT_METHOD_LABELS, REFERRERS } from '../constants';
import { P } from '../permissions';
import { amountDescription, computeAmounts, hasLocation, locationText, suggestedTipCents } from '../rules';
import { PAGE_SIZE, pageOf } from '../services/common';
import { searchCustomers } from '../services/customers';
import { getCatalog } from '../services/catalog';
import { getOrderDetail, listOrders, manualProducts } from '../services/orders';
import { cardOptions } from '../services/payments';
import { orderHistory } from '../services/search';
import { getSettings } from '../services/settings';
import { AppointmentFields } from './appointment-fields';
import { AttemptKey } from './attempt-key';
import { CardAttemptNotes, CardPayForm, CardsOff, TipDiscountFields } from './card-pay';
import { DialogButton } from './dialog-button';
import { activeFilters, AppointmentStatusBadge, Check, Empty, ExportButton, Fact, Facts, FilterBar, FilterCheck, FilterField, hrefWith, ItemStatusBadge, Loadable, Note, OrderStatusBadge, OrderTypes, PageLink, RowAction, Section, Select, TestBadge, TypeDot } from './parts';

// ---- list ------------------------------------------------------------------------------------

export function OrdersPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const page = pageOf(searchParams.page);
  const filters = { q: searchParams.q, status: searchParams.status, type: searchParams.type, unpaid: searchParams.unpaid === '1', tests: searchParams.tests === '1', stored: searchParams.stored === '1', from: searchParams.from, to: searchParams.to, page };
  const here = `${basePath}/orders`;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Orders"
        description="Search by name, email, phone, order number, NetID or dorm."
        actions={
          <>
            <ExportButton ctx={ctx} list="orders" searchParams={searchParams} />
            {can(ctx, P.ordersWrite) ? (
              <Link href={`${basePath}/orders/new`} className="inline-flex h-11 items-center rounded-md bg-[#B31B1B] px-3 text-sm font-semibold text-on-accent hover:bg-[#8F1515] sm:h-8" data-testid="new-order">
                New order
              </Link>
            ) : null}
          </>
        }
      />
      <FilterBar
        action={here}
        active={activeFilters(searchParams, ['status', 'type', 'from', 'to', 'unpaid', 'stored', 'tests'])}
        clearHref={here}
        search={<input name="q" type="search" defaultValue={searchParams.q ?? ''} placeholder="Search orders" aria-label="Search orders" className={inputClass} data-testid="orders-search" />}
      >
        <FilterField label="Status" htmlFor="of-status" className="w-[calc(50%-0.375rem)] sm:w-36">
          <Select id="of-status" name="status" defaultValue={searchParams.status ?? ''}>
            <option value="">Any status</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {ORDER_STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Type" htmlFor="of-type" className="w-[calc(50%-0.375rem)] sm:w-40">
          <Select id="of-type" name="type" defaultValue={searchParams.type ?? ''}>
            <option value="">Any type</option>
            {ORDER_TYPES.map((t) => (
              <option key={t} value={t}>
                {ORDER_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Placed from" htmlFor="of-from" className="w-[calc(50%-0.375rem)] sm:w-40">
          <input id="of-from" type="date" name="from" defaultValue={searchParams.from ?? ''} className={inputClass} data-testid="orders-from" />
        </FilterField>
        <FilterField label="Placed to" htmlFor="of-to" className="w-[calc(50%-0.375rem)] sm:w-40">
          <input id="of-to" type="date" name="to" defaultValue={searchParams.to ?? ''} className={inputClass} data-testid="orders-to" />
        </FilterField>
        <FilterCheck name="unpaid" label="Unpaid" checked={filters.unpaid} />
        <FilterCheck name="stored" label="In storage" checked={filters.stored} />
        <FilterCheck name="tests" label="Include test orders" checked={filters.tests} />
      </FilterBar>
      <Section title="Orders" flush>
        <Loadable load={() => listOrders(ctx, filters)} what="orders">
          {({ rows, total }) =>
            rows.length === 0 ? (
              <Empty title="No orders match">Try another search, or clear the filters.</Empty>
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Order</Th>
                      <Th>Customer</Th>
                      <Th className="max-md:hidden">Type</Th>
                      <Th className="max-sm:hidden">Status</Th>
                      <Th className="max-sm:hidden">Placed</Th>
                      <Th className="text-right max-sm:hidden">Total</Th>
                      <Th className="text-right max-sm:hidden">Paid</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ order, firstName, lastName, email }) => (
                      <RowLink key={order.id} href={`${basePath}/orders/${order.id}`} testId="order-row">
                        <Td>
                          <PageLink href={`${basePath}/orders/${order.id}`}>{order.orderNumber}</PageLink> {order.isTest ? <TestBadge /> : null}
                          <span className="block text-xs whitespace-nowrap text-zinc-500 sm:hidden">{formatDay(order.orderDate)}</span>
                          <span className="mt-1 flex flex-wrap gap-1 sm:hidden">
                            <OrderStatusBadge status={order.status} /> {order.unpaidItems > 0 ? <Badge tone="amber">Unpaid</Badge> : null}
                          </span>
                        </Td>
                        <Td className="max-w-40 sm:max-w-56">
                          <span className="block truncate">{`${firstName ?? ''} ${lastName ?? ''}`.trim() || '—'}</span>
                          <span className="block truncate text-xs text-zinc-500">{email}</span>
                          <span className="block text-xs text-zinc-500 md:hidden">
                            <OrderTypes types={order.types} />
                          </span>
                          <span className="block text-xs text-zinc-600 tabular-nums sm:hidden">
                            {formatMoney(order.paidCents)} paid of {formatMoney(order.totalCents)}
                          </span>
                        </Td>
                        <Td className="max-md:hidden">
                          <OrderTypes types={order.types} />
                        </Td>
                        <Td className="max-sm:hidden">
                          <span className="flex flex-wrap gap-1">
                            <OrderStatusBadge status={order.status} /> {order.unpaidItems > 0 ? <Badge tone="amber">Unpaid</Badge> : null}
                          </span>
                        </Td>
                        <Td className="whitespace-nowrap max-sm:hidden">{formatDay(order.orderDate)}</Td>
                        <Td className="text-right tabular-nums max-sm:hidden">{formatMoney(order.totalCents)}</Td>
                        <Td className="text-right tabular-nums max-sm:hidden">{formatMoney(order.paidCents)}</Td>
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

// ---- new order -------------------------------------------------------------------------------

export async function NewOrderPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const slug = ctx.business.slug;
  const [catalog, settings, matches] = await Promise.all([getCatalog(ctx), getSettings(ctx), searchParams.find ? searchCustomers(ctx, searchParams.find) : Promise.resolve([])]);
  const chosen = searchParams.customerId ? matches.find((m) => m.customer.id === searchParams.customerId) : undefined;
  const supplies = catalog.products.filter((p) => p.family === 'Supplies' && p.isActive && p.role !== 'supplies_delivery');
  const terms = [...new Set(catalog.termProducts.map((t) => t.termMonths))].sort((a, b) => a - b);
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="New order" description="Choose the customer, what the order is for, and its storage term. Book the pickup from the order page." />
      <Section title="1. Customer">
        <form action={`${basePath}/orders/new`} className="flex flex-wrap gap-2">
          <input name="find" defaultValue={searchParams.find ?? ''} placeholder="Find a customer: name, email, phone, NetID" aria-label="Find a customer" className={`${inputClass} w-80`} data-testid="find-customer" />
          <button className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm sm:h-9">Find</button>
        </form>
        {searchParams.find ? (
          matches.length === 0 ? (
            <p className="mt-2 text-sm text-zinc-600">No customer found. Enter a new customer below.</p>
          ) : (
            <ul className="mt-2 divide-y divide-zinc-100 rounded-md border border-zinc-200" data-testid="customer-matches">
              {matches.map(({ customer, profile }) => (
                <li key={customer.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span>
                    {customer.firstName} {customer.lastName}
                    <span className="block text-xs text-zinc-500">{[customer.email, formatPhone(customer.phone), profile?.netId].filter(Boolean).join(' · ')}</span>
                  </span>
                  <Link className="text-[#B31B1B] underline" href={hrefWith(`${basePath}/orders/new`, searchParams, { customerId: customer.id })} data-testid="choose-customer">
                    {chosen?.customer.id === customer.id ? 'Chosen' : 'Choose'}
                  </Link>
                </li>
              ))}
            </ul>
          )
        ) : null}
      </Section>
      <Section title="2. The order">
        <ActionForm action={createOrderAction.bind(null, slug, ctx.environment)} submitLabel="Create order" resetOnSuccess={false}>
          {chosen ? (
            <Note tone="green" title={`For ${chosen.customer.firstName} ${chosen.customer.lastName}`}>
              <input type="hidden" name="customerId" value={chosen.customer.id} />
              {chosen.customer.email}
            </Note>
          ) : (
            <fieldset className="grid gap-3 sm:grid-cols-2" data-testid="new-customer">
              <legend className="mb-1 text-sm font-medium">New customer</legend>
              <Field label="First name" htmlFor="o-first">
                <input id="o-first" name="firstName" className={inputClass} />
              </Field>
              <Field label="Last name" htmlFor="o-last">
                <input id="o-last" name="lastName" className={inputClass} />
              </Field>
              <Field label="Email" htmlFor="o-email">
                <input id="o-email" name="email" type="email" className={inputClass} />
              </Field>
              <Field label="Phone" htmlFor="o-phone">
                <input id="o-phone" name="phone" className={inputClass} />
              </Field>
              <Field label="NetID" htmlFor="o-netid">
                <input id="o-netid" name="netId" className={inputClass} />
              </Field>
              <Field label="Class year" htmlFor="o-year">
                <input id="o-year" name="classYear" className={inputClass} placeholder="2028 or N/A" />
              </Field>
              <Field label="How did they find us?" htmlFor="o-ref">
                <Select id="o-ref" name="referrer" defaultValue="">
                  <option value="">—</option>
                  {REFERRERS.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </Select>
              </Field>
            </fieldset>
          )}
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">What is it for?</legend>
            <div className="flex flex-wrap gap-x-4">
              {ORDER_TYPES.map((t) => (
                <Check key={t} name="types" value={t} label={ORDER_TYPE_LABELS[t]} testId={`type-${t}`} />
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Storage term (months)" htmlFor="o-term" help="Storage orders only. Storage starts at the first completed pickup.">
              <Select id="o-term" name="storageTermMonths" defaultValue="" data-testid="storage-term">
                <option value="">—</option>
                {terms.map((t) => (
                  <option key={t} value={t}>
                    {t} month{t === 1 ? '' : 's'}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Extra insurance per item ($)" htmlFor="o-ins" help={`$${settings.insuranceBaseCoverCents / 100} per item is included. Extra in $${settings.insuranceStepCents / 100} steps at $${settings.insurancePricePerStepCents / 100} each, up to $${settings.insuranceMaxCoverCents / 100} per item; charged once per order.`}>
              <input id="o-ins" name="insuranceExtra" inputMode="decimal" className={inputClass} placeholder="0" />
            </Field>
          </div>
          <details className="rounded-md border border-zinc-200 p-3" open={false}>
            <summary className="cursor-pointer text-sm font-medium">Ship to Home address</summary>
            <ShipHomeFields />
          </details>
          <details className="rounded-md border border-zinc-200 p-3">
            <summary className="cursor-pointer text-sm font-medium">Supplies (supplies orders only)</summary>
            <p className="my-2 text-xs text-zinc-600">The delivery fee is added once; the order must reach the {formatMoney(settings.suppliesMinimumCents)} minimum (fee included).</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {supplies.map((p) => (
                <Field key={p.id} label={`${p.name} (${formatMoney(p.priceCents)})`} htmlFor={`sup-${p.id}`}>
                  <input id={`sup-${p.id}`} name={`supply:${p.id}`} inputMode="numeric" className={inputClass} placeholder="0" data-testid="supply-qty" />
                </Field>
              ))}
            </div>
          </details>
          <Field label="Notes" htmlFor="o-notes">
            <textarea id="o-notes" name="notes" rows={2} className={inputClass} />
          </Field>
          <div className="flex flex-wrap gap-4">
            <Check name="counter" label="Counter order (walk-in)" />
            <Check name="isTest" label="Test order (left out of reports)" />
          </div>
        </ActionForm>
      </Section>
    </div>
  );
}

function ShipHomeFields({ value }: { value?: { shipHomeName?: string | null; shipHomeAddress1?: string | null; shipHomeAddress2?: string | null; shipHomeCity?: string | null; shipHomeState?: string | null; shipHomeZip?: string | null; shipHomePhone?: string | null; shipHomeZone?: number | null } }) {
  return (
    <div className="mt-2 grid gap-3 sm:grid-cols-2">
      <Field label="Ship to (name)" htmlFor="sh-name">
        <input id="sh-name" name="shipHomeName" defaultValue={value?.shipHomeName ?? ''} className={inputClass} />
      </Field>
      <Field label="Phone" htmlFor="sh-phone">
        <input id="sh-phone" name="shipHomePhone" defaultValue={value?.shipHomePhone ?? ''} className={inputClass} />
      </Field>
      <Field label="Address" htmlFor="sh-a1">
        <input id="sh-a1" name="shipHomeAddress1" defaultValue={value?.shipHomeAddress1 ?? ''} className={inputClass} />
      </Field>
      <Field label="Address line 2" htmlFor="sh-a2">
        <input id="sh-a2" name="shipHomeAddress2" defaultValue={value?.shipHomeAddress2 ?? ''} className={inputClass} />
      </Field>
      <Field label="City" htmlFor="sh-city">
        <input id="sh-city" name="shipHomeCity" defaultValue={value?.shipHomeCity ?? ''} className={inputClass} />
      </Field>
      <Field label="State" htmlFor="sh-state">
        <input id="sh-state" name="shipHomeState" defaultValue={value?.shipHomeState ?? ''} className={inputClass} />
      </Field>
      <Field label="Zip" htmlFor="sh-zip" help="The FedEx zone comes from the zip (5-digit, then 3-digit; ZIP+4 accepted).">
        <input id="sh-zip" name="shipHomeZip" defaultValue={value?.shipHomeZip ?? ''} className={inputClass} data-testid="ship-zip" />
      </Field>
      {value ? (
        <Field label="Zone (leave blank to use the zip)" htmlFor="sh-zone">
          <input id="sh-zone" name="shipHomeZone" defaultValue="" placeholder={value.shipHomeZone ? String(value.shipHomeZone) : ''} className={inputClass} />
        </Field>
      ) : null}
    </div>
  );
}

// ---- the order page --------------------------------------------------------------------------

export async function OrderPage({ ctx, params, basePath }: PortalPageProps) {
  const d = await getOrderDetail(ctx, params.id ?? '');
  const { order, customer, profile, lines, articles, appointments, payments, settings, catalog, due } = d;
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canWrite = can(ctx, P.ordersWrite);
  const canPay = can(ctx, P.paymentsWrite);
  const canBook = can(ctx, P.appointmentsManage);
  const cards = canPay && can(ctx, P.paymentsRead) ? await cardOptions(ctx, order.id) : null;
  const totals = computeAmounts({ subtotalCents: order.subtotalCents, discountCents: order.discountCents, taxPercent: settings.taxPercent, tipCents: order.tipCents });
  const balance = Math.max(order.totalCents - order.paidCents, 0);
  const isOpen = order.status === 'open' || order.status === 'activated';
  const extraFees = manualProducts(catalog);
  const terms = [...new Set(catalog.termProducts.map((t) => t.termMonths))].sort((a, b) => a - b);

  return (
    <div className="space-y-4" data-testid="order-page">
      <PageHeader
        title={`Order ${order.orderNumber}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={order.status} />
            <OrderTypes types={order.types} />
            {order.isTest ? <TestBadge /> : null}
            {order.placedOnline ? <Badge tone="blue">Placed online</Badge> : null}
            {order.unpaidItems > 0 ? <Badge tone="amber">{order.unpaidItems} unpaid</Badge> : null}
            {order.sfId ? <span className="text-xs text-zinc-500">from Salesforce {order.sfId}</span> : null}
          </span>
        }
        actions={
          canWrite ? (
            <>
              <DialogButton label="Edit order" title={`Edit order ${order.orderNumber}`} wide testId="edit-order">
                <ActionForm action={updateOrderAction.bind(null, slug, mode, order.id)} submitLabel="Save order" resetOnSuccess={false}>
                  <input type="hidden" name="customerId" value={order.customerId ?? ''} />
                  <fieldset className="flex flex-wrap gap-x-4">
                    <legend className="text-sm font-medium">Types</legend>
                    {ORDER_TYPES.map((t) => (
                      <Check key={t} name="types" value={t} label={ORDER_TYPE_LABELS[t]} defaultChecked={order.types.includes(t)} />
                    ))}
                  </fieldset>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Storage term (months)" htmlFor="e-term">
                      <Select id="e-term" name="storageTermMonths" defaultValue={order.storageTermMonths ?? ''}>
                        <option value="">—</option>
                        {terms.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Storage starts (effective date)" htmlFor="e-eff" help="Set by the first completed pickup.">
                      <input id="e-eff" type="date" name="storageEffectiveDate" defaultValue={order.storageEffectiveDate ?? ''} className={inputClass} />
                    </Field>
                    <Field label="Extra insurance per item ($)" htmlFor="e-ins">
                      <input id="e-ins" name="insuranceExtra" defaultValue={order.insuranceExtraCoverCents / 100} className={inputClass} />
                    </Field>
                    <Field label="Order warehouse" htmlFor="e-wn">
                      <Select id="e-wn" name="warehouseNotes" defaultValue={order.warehouseNotes ?? ''}>
                        <option value="">—</option>
                        {ORDER_WAREHOUSES.map((w) => (
                          <option key={w}>{w}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Order location" htmlFor="e-ol">
                      <input id="e-ol" name="orderLocation" defaultValue={order.orderLocation ?? ''} className={inputClass} />
                    </Field>
                    <Field label="Large items" htmlFor="e-large">
                      <input id="e-large" name="largeItems" defaultValue={order.largeItems ?? ''} className={inputClass} />
                    </Field>
                    <Field label="Delivered on" htmlFor="e-deliv">
                      <input id="e-deliv" type="date" name="deliveredOn" defaultValue={order.deliveredOn ?? ''} className={inputClass} />
                    </Field>
                    <Field label="Items discarded on" htmlFor="e-disc">
                      <input id="e-disc" type="date" name="itemsDiscardedOn" defaultValue={order.itemsDiscardedOn ?? ''} className={inputClass} />
                    </Field>
                    <Field label="NetID" htmlFor="e-netid">
                      <input id="e-netid" name="netId" defaultValue={order.netId ?? ''} className={inputClass} />
                    </Field>
                    <Field label="Current building (housing)" htmlFor="e-cb">
                      <input id="e-cb" name="currentBuilding" defaultValue={order.currentBuilding ?? ''} className={inputClass} />
                    </Field>
                    <Field label="Current room" htmlFor="e-cr">
                      <input id="e-cr" name="currentRoom" defaultValue={order.currentRoom ?? ''} className={inputClass} />
                    </Field>
                  </div>
                  <details className="rounded-md border border-zinc-200 p-3">
                    <summary className="cursor-pointer text-sm font-medium">Ship to Home</summary>
                    <ShipHomeFields value={order} />
                  </details>
                  <Field label="Notes" htmlFor="e-notes">
                    <textarea id="e-notes" name="notes" rows={3} defaultValue={order.notes ?? ''} className={inputClass} />
                  </Field>
                  <div className="flex flex-wrap gap-4">
                    <Check name="prearrival" label="Pre-arrival" defaultChecked={order.prearrival} />
                    <Check name="counter" label="Counter order" defaultChecked={order.counter} />
                    <Check name="isTest" label="Test order" defaultChecked={order.isTest} />
                  </div>
                </ActionForm>
              </DialogButton>
              {isOpen ? (
                <ConfirmButton action={orderStatusAction.bind(null, slug, mode, order.id, 'closed')} confirmTitle="Close this order?" confirmBody="Every item still with us is marked Delivered." confirmLabel="Close order">
                  Close
                </ConfirmButton>
              ) : (
                <ConfirmButton action={orderStatusAction.bind(null, slug, mode, order.id, 'open')}>Reopen</ConfirmButton>
              )}
              {isOpen ? (
                <ConfirmButton action={orderStatusAction.bind(null, slug, mode, order.id, 'cancelled')} variant="danger" confirmTitle="Cancel this order?" confirmBody="Its open appointments are cancelled with no fee. Unpaid charges stay on record." confirmLabel="Cancel order">
                  Cancel order
                </ConfirmButton>
              ) : null}
            </>
          ) : null
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Customer" tone="sky">
          {customer ? (
            <Facts>
              <Fact label="Name">
                <PageLink href={`${basePath}/customers/${customer.id}`}>{`${customer.firstName} ${customer.lastName}`.trim() || 'Customer'}</PageLink>
              </Fact>
              <Fact label="Phone">{formatPhone(customer.phone)}</Fact>
              <Fact label="Email" wide>
                {customer.email ? (
                  <a href={`mailto:${customer.email}`} className="hover:underline">
                    {customer.email}
                  </a>
                ) : null}
              </Fact>
              <Fact label="NetID">{order.netId ?? profile?.netId}</Fact>
              <Fact label="Class year">{profile?.classYear}</Fact>
              <Fact label="Found us">{profile?.referrer}</Fact>
            </Facts>
          ) : (
            <p className="text-sm text-zinc-600">No customer.</p>
          )}
        </Section>
        <Section title={order.types.includes('storage') || order.types.includes('ship_to_home') || order.types.includes('ship_to_cornell') ? 'Storage and shipping' : 'Order details'} tone="violet">
          <Facts>
            <Fact label="Placed">{formatDay(order.orderDate)}</Fact>
            {/* Storage dates only for storage orders; the optional notes only when they are filled in. */}
            {order.types.includes('storage') ? (
              <>
                <Fact label="Term">{order.storageTermMonths ? `${order.storageTermMonths} months` : null}</Fact>
                <Fact label="Storage starts">{order.storageEffectiveDate ? formatDay(order.storageEffectiveDate) : 'At the first pickup'}</Fact>
                <Fact label="Storage ends">{order.storageExpirationDate ? formatDay(order.storageExpirationDate) : null}</Fact>
              </>
            ) : null}
            {order.deliveredOn ? <Fact label="Delivered">{formatDay(order.deliveredOn)}</Fact> : null}
            {order.itemsDiscardedOn ? <Fact label="Items discarded">{formatDay(order.itemsDiscardedOn)}</Fact> : null}
            {order.warehouseNotes ? <Fact label="Warehouse">{order.warehouseNotes}</Fact> : null}
            {order.orderLocation ? <Fact label="Order location">{order.orderLocation}</Fact> : null}
            {order.largeItems ? <Fact label="Large items">{order.largeItems}</Fact> : null}
            {order.types.includes('ship_to_home') ? (
              <>
                <Fact label="Ships to">{[order.shipHomeCity, order.shipHomeState, order.shipHomeZip].filter(Boolean).join(', ')}</Fact>
                <Fact label="FedEx zone">{order.shipHomeZone ?? <Badge tone="red">No zone</Badge>}</Fact>
              </>
            ) : null}
            {order.currentBuilding || order.currentRoom ? <Fact label="Housing now">{[order.currentBuilding, order.currentRoom].filter(Boolean).join(' ')}</Fact> : null}
          </Facts>
          {canWrite && isOpen && order.types.includes('storage') && !order.itemsDiscardedOn ? (
            <div className="mt-3">
              <ConfirmButton action={discardedAction.bind(null, slug, mode, order.id)} variant="ghost" size="sm" confirmTitle="Customer asked us to discard the items?" confirmBody="Storage-end notices stop for this order." confirmLabel="Mark discarded">
                Items discarded
              </ConfirmButton>
            </div>
          ) : null}
        </Section>
        <Section title="Money" tone="emerald">
          <dl className="divide-y divide-zinc-100 text-sm tabular-nums">
            <div className="flex justify-between py-1.5">
              <dt className="text-zinc-600">Total</dt>
              <dd>{formatMoney(order.totalCents)}</dd>
            </div>
            <div className="flex justify-between py-1.5">
              <dt className="text-zinc-600">Paid</dt>
              <dd>{formatMoney(order.paidCents)}</dd>
            </div>
            <div className="flex justify-between py-1.5">
              <dt className="font-medium text-zinc-900">Balance</dt>
              <dd className={balance > 0 ? 'font-semibold text-[#B31B1B]' : 'font-semibold text-emerald-700'} data-testid="order-balance">
                {formatMoney(balance)}
              </dd>
            </div>
            <div className="flex justify-between py-1.5">
              <dt className="text-zinc-600">
                Due now <span className="block text-xs text-zinc-500">unpaid charges with tax</span>
              </dt>
              <dd data-testid="order-due">{formatMoney(due.totalCents)}</dd>
            </div>
          </dl>
          {order.notes ? <p className="mt-3 rounded bg-zinc-50 p-2 text-sm whitespace-pre-line">{order.notes}</p> : null}
        </Section>
      </div>

      <Section
        title="Visits"
        actions={
          canBook && isOpen ? (
            <DialogButton label="Book appointment" title="Book an appointment" wide testId="book-appointment">
              <ActionForm action={createAppointmentAction.bind(null, slug, mode, order.id)} submitLabel="Book">
                <AppointmentFields orderTypes={order.types} contact={{ name: customer ? `${customer.firstName} ${customer.lastName}` : '', email: customer?.email ?? '', phone: customer?.phone ?? '' }} manager />
              </ActionForm>
            </DialogButton>
          ) : null
        }
        flush
      >
        {appointments.length === 0 ? (
          <Empty compact title="No visits yet">Book the pickup (or the supplies drop-off) from here.</Empty>
        ) : (
          <ol className="divide-y divide-zinc-100" data-testid="order-timeline">
            {appointments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0 text-sm">
                  <span className="font-medium">
                    <TypeDot type={a.type} /> · {a.day ? formatDay(a.day) : 'No date'} · {a.timeWindow ?? '—'}
                  </span>
                  <span className="block text-xs text-zinc-500">{[a.appointmentNumber, a.building, a.room].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="flex items-center gap-2">
                  <AppointmentStatusBadge status={a.status} />
                  <RowAction href={`${basePath}/appointments/${a.id}`}>Open</RowAction>
                  <RowAction href={`${basePath}/visits/${a.id}`}>Crew view</RowAction>
                </span>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section
        title={`Items (${articles.length})`}
        flush
        actions={
          canWrite && articles.length > 0 ? (
            <DialogButton label="Set status on all items" title="One status for every item on this order">
              <ActionForm action={orderItemsStatusAction.bind(null, slug, mode, order.id)} submitLabel="Set status">
                <Select name="status" defaultValue="stored">
                  {ARTICLE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {ARTICLE_STATUS_LABELS[s]}
                    </option>
                  ))}
                </Select>
              </ActionForm>
            </DialogButton>
          ) : null
        }
      >
        {articles.length === 0 ? (
          <Empty compact title="No items yet">The crew adds items at pickup.</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>Type</Th>
                <Th>Weight</Th>
                <Th>Status</Th>
                <Th>Location</Th>
              </tr>
            </thead>
            <tbody>
              {articles.map(({ article }) => (
                <tr key={article.id}>
                  <Td>
                    <PageLink href={`${basePath}/items/${article.id}`}>{article.articleNumber}</PageLink>
                    {article.description ? <span className="block text-xs text-zinc-500">{article.description}</span> : null}
                  </Td>
                  <Td>{ARTICLE_TYPE_LABELS[article.type]}</Td>
                  <Td>{article.billableWeight ? `${article.billableWeight} lb` : '—'}</Td>
                  <Td>
                    <ItemStatusBadge status={article.status} />
                  </Td>
                  <Td>{hasLocation(article) ? locationText(article) : article.status === 'delivered' || article.status === 'shipped' ? '—' : <Badge tone="amber">Missing</Badge>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Section>

      <Section
        title="Charges"
        flush
        actions={
          canWrite && isOpen ? (
            <>
              <ConfirmButton action={recalculateOrderAction.bind(null, slug, mode, order.id)} size="sm">
                Recalculate charges
              </ConfirmButton>
              <DialogButton label="Add charge" title="Add a charge or fee" testId="add-charge">
                <ActionForm action={addOrderLineAction.bind(null, slug, mode, order.id)} submitLabel="Add">
                  <Field label="Product or fee" htmlFor="l-product">
                    <Select id="l-product" name="productId" defaultValue="">
                      <option value="">—</option>
                      {extraFees.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatMoney(p.priceCents)})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Price each ($, blank = list price)" htmlFor="l-price">
                      <input id="l-price" name="price" inputMode="decimal" className={inputClass} />
                    </Field>
                    <Field label="Quantity" htmlFor="l-qty">
                      <input id="l-qty" name="quantity" defaultValue="1" inputMode="decimal" className={inputClass} />
                    </Field>
                  </div>
                  <Field label="Description (optional)" htmlFor="l-desc">
                    <input id="l-desc" name="description" className={inputClass} />
                  </Field>
                </ActionForm>
              </DialogButton>
            </>
          ) : null
        }
      >
        {lines.length === 0 ? (
          <Empty compact title="No charges yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Charge</Th>
                <Th className="text-right">Each</Th>
                <Th className="text-right">Qty</Th>
                <Th className="text-right">Total</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody data-testid="order-lines">
              {lines.map((line) => (
                <tr key={line.id}>
                  <Td>
                    {line.description}
                    {line.serviceDate ? <span className="block text-xs text-zinc-500">{formatDay(line.serviceDate)}</span> : null}
                  </Td>
                  <Td className="text-right tabular-nums">{formatMoney(line.unitPriceCents)}</Td>
                  <Td className="text-right tabular-nums">{line.quantityHundredths / 100}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(line.totalCents)}</Td>
                  <Td>{line.status === 'paid' ? <Badge tone="green">Paid</Badge> : <Badge tone="amber">Unpaid</Badge>}</Td>
                  <Td className="text-right">
                    {canWrite && line.status !== 'paid' && isOpen ? (
                      <ConfirmButton action={removeOrderLineAction.bind(null, slug, mode, order.id, line.id)} variant="ghost" size="sm" confirmTitle="Remove this charge?" confirmBody={line.kind === 'peak_fee' ? 'Only a manager can remove the peak fee; it will not be added again.' : undefined} confirmLabel="Remove">
                        Remove
                      </ConfirmButton>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-zinc-300 text-sm">
              <PriceRow label="Subtotal" cents={totals.subtotalCents} />
              {totals.discountCents ? <PriceRow label="Discount" cents={-totals.discountCents} /> : null}
              <PriceRow label={`Tax (${settings.taxPercent}%)`} cents={totals.taxCents} />
              {order.tipCents ? <PriceRow label="Tip (not taxed)" cents={order.tipCents} /> : null}
              <PriceRow label="Total" cents={order.totalCents} strong testId="order-total" />
            </tfoot>
          </Table>
        )}
      </Section>

      <Section
        title="Payments"
        flush
        actions={
          canPay && isOpen && due.unpaidLines > 0 ? (
            <>
              {cards?.available && !cards.open ? (
                <DialogButton label="Charge card" title="Charge a card" variant="primary" testId="charge-card">
                  <div className="space-y-3">
                    <p className="text-sm">
                      Due now: <strong>{formatMoney(due.totalCents)}</strong> ({due.unpaidLines} unpaid line{due.unpaidLines === 1 ? '' : 's'} + tax). Suggested tip {formatMoney(suggestedTipCents(due.subtotalCents, settings.minTipPercent))}.
                    </p>
                    <CardPayForm action={cardPaymentAction.bind(null, slug, mode, order.id)} options={cards} dueCents={due.totalCents} submitLabel="Charge card" extra={<TipDiscountFields idPrefix="c" />} />
                  </div>
                </DialogButton>
              ) : null}
              <DialogButton label="Record payment" title="Record a payment taken another way" testId="record-payment">
                <div className="space-y-3">
                  {cards && !cards.available ? <CardsOff reason={cards.reason} /> : <p className="text-sm text-zinc-600">Cash, a check, or a card run outside this app. To charge a card here, use Charge card.</p>}
                  <p className="text-sm">
                    Due now: <strong>{formatMoney(due.totalCents)}</strong> ({due.unpaidLines} unpaid line{due.unpaidLines === 1 ? '' : 's'} + tax). Suggested tip {formatMoney(suggestedTipCents(due.subtotalCents, settings.minTipPercent))}.
                  </p>
                  <ActionForm action={recordPaymentAction.bind(null, slug, mode, order.id)} submitLabel="Record payment">
                    <AttemptKey />
                    <Field label="Method" htmlFor="p-method">
                      <Select id="p-method" name="method" defaultValue={cards?.available ? 'cash' : 'card'}>
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {PAYMENT_METHOD_LABELS[m]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Card last 4" htmlFor="p-last4">
                        <input id="p-last4" name="cardLast4" maxLength={4} inputMode="numeric" className={inputClass} />
                      </Field>
                      <Field label="Reference" htmlFor="p-ref">
                        <input id="p-ref" name="reference" className={inputClass} />
                      </Field>
                      <Field label="Discount ($)" htmlFor="p-disc">
                        <input id="p-disc" name="discount" inputMode="decimal" className={inputClass} />
                      </Field>
                      <Field label="Tip ($)" htmlFor="p-tip">
                        <input id="p-tip" name="tip" inputMode="decimal" className={inputClass} />
                      </Field>
                    </div>
                  </ActionForm>
                </div>
              </DialogButton>
            </>
          ) : null
        }
      >
        {cards ? (
          <div className="space-y-2 px-4 pb-1 pt-3 empty:hidden">
            <CardAttemptNotes options={cards} cancelAction={cancelCardAction.bind(null, slug, mode, order.id)} />
          </div>
        ) : null}
        {payments.length === 0 ? (
          <Empty compact title="No payments recorded" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>How</Th>
                <Th>Breakdown</Th>
                <Th className="text-right">Amount</Th>
                <Th className="text-right">Refunded</Th>
                <Th />
              </tr>
            </thead>
            <tbody data-testid="order-payments">
              {payments.map((p) => (
                <tr key={p.id}>
                  <Td>{formatDateTime(p.paidAt)}</Td>
                  <Td>
                    {p.kind === 'authorize' ? 'Card authorization ($1 hold)' : p.method ? PAYMENT_METHOD_LABELS[p.method] : '—'}
                    {p.cardLast4 ? ` · ${p.cardBrand ?? 'card'} ••${p.cardLast4}` : ''}
                    {p.reference ? <span className="block text-xs text-zinc-500">{p.reference}</span> : null}
                    {p.provider ? <span className="block text-xs text-zinc-500">{p.provider === 'stripe' ? `Charged through Stripe${mode === 'live' ? '' : ' (test mode)'}` : 'Charged through the simulator (pretend money)'}</span> : null}
                  </Td>
                  <Td className="text-xs text-zinc-600">{p.amountDescription ?? amountDescription({ subtotalCents: p.subtotalCents ?? 0, discountCents: p.discountCents ?? 0, taxCents: p.taxCents ?? 0, tipCents: p.tipCents ?? 0, totalCents: p.amountCents })}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(p.amountCents)}</Td>
                  <Td className="text-right tabular-nums">{p.refundedCents ? formatMoney(p.refundedCents) : '—'}</Td>
                  <Td className="text-right">
                    {canPay && p.kind === 'charge' && p.amountCents > p.refundedCents ? (
                      <DialogButton label="Refund" title={p.provider ? 'Refund to the card' : 'Record a refund'} testId={`refund-${p.id}`}>
                        <div className="space-y-3">
                          {p.provider ? (
                            <Note tone="blue" title={p.provider === 'stripe' ? 'Refunded to the card through Stripe' : 'Refunded to the card through the simulator'}>
                              Up to {formatMoney(p.amountCents - p.refundedCents)}. The money goes back to the card it was charged on{p.provider === 'stripe' ? (mode === 'live' ? '' : ' (Stripe test mode: no real money)') : ' (simulator: pretend money)'}.
                            </Note>
                          ) : (
                            <Note tone="blue" title="Records a refund made outside this app">
                              This payment was {p.sfId ? 'taken in Salesforce' : 'recorded by hand'}, so no money is moved here: refund it {p.sfId ? 'at Stripe' : 'the way it was paid'}, then record it.
                            </Note>
                          )}
                          <ActionForm action={refundAction.bind(null, slug, mode, order.id, p.id)} submitLabel={p.provider ? 'Refund to card' : 'Record refund'}>
                            <Field label={p.provider ? 'Amount to refund ($)' : 'Amount refunded ($)'} htmlFor={`r-${p.id}`}>
                              <input id={`r-${p.id}`} name="amount" inputMode="decimal" className={inputClass} />
                            </Field>
                            <Field label="Why" htmlFor={`rn-${p.id}`}>
                              <input id={`rn-${p.id}`} name="notes" className={inputClass} />
                            </Field>
                          </ActionForm>
                        </div>
                      </DialogButton>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Section>

      <Section title="History" flush>
        <Loadable load={() => orderHistory(ctx, [order.id, ...appointments.map((a) => a.id), ...lines.map((l) => l.id), ...payments.map((p) => p.id), ...articles.map((a) => a.article.id)])} what="the history">
          {(rows) =>
            rows.length === 0 ? (
              <Empty compact title="No changes recorded yet">Imported records start their history at the import.</Empty>
            ) : (
              <ol className="divide-y divide-zinc-100 text-sm" data-testid="order-history">
                {rows.map((row) => (
                  <li key={row.id} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                    <span>{row.summary}</span>
                    <span className="text-xs text-zinc-500">
                      {row.actorName} · {formatDateTime(row.occurredAt)}
                    </span>
                  </li>
                ))}
              </ol>
            )
          }
        </Loadable>
        <p className="flex flex-wrap gap-x-4 border-t border-zinc-100 px-4 py-2 text-xs">
          <PageLink href={`${basePath}/outbox?orderId=${order.id}`}>Emails and texts for this order</PageLink>
          {can(ctx, P.ordersWrite) ? (
            <PageLink href={`${basePath}/outbox/new?orderId=${order.id}`} testId="email-customer">
              Email the customer
            </PageLink>
          ) : null}
        </p>
      </Section>
    </div>
  );
}

function PriceRow({ label, cents, strong, testId }: { label: string; cents: number; strong?: boolean; testId?: string }) {
  return (
    <tr className={strong ? 'font-semibold' : undefined}>
      <td className="px-3 py-1 text-zinc-600" colSpan={3}>
        {label}
      </td>
      <td className="px-3 py-1 text-right tabular-nums" data-testid={testId}>
        {formatMoney(cents)}
      </td>
      <td colSpan={2} />
    </tr>
  );
}
