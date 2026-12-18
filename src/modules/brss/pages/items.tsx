/**
 * ITEMS AND WAREHOUSE: every item with its location, the "missing a location" list, one
 * location for many items at once, one item, and the crew's "find an item by number".
 */
import { actionMode } from './action-mode';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { formatDay } from '@/ui/format';
import { Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { bulkLocationAction, updateItemAction } from '../actions';
import { ARTICLE_STATUSES, ARTICLE_STATUS_LABELS, ARTICLE_TYPES, ARTICLE_TYPE_LABELS, WAREHOUSES } from '../constants';
import { P } from '../permissions';
import { hasLocation, locationText } from '../rules';
import { PAGE_SIZE, pageOf } from '../services/common';
import { findItemsByNumber, getItem, listItems } from '../services/items';
import { activeFilters, Empty, ExportButton, FilterBar, FilterCheck, FilterField, Fact, Facts, hrefWith, ItemStatusBadge, Loadable, LocationFields, OrderStatusBadge, PageLink, Section, Select, BrssBanner } from './parts';

export function ItemsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const page = pageOf(searchParams.page);
  const here = `${basePath}/items`;
  const filters = { q: searchParams.q, status: searchParams.status, type: searchParams.type, warehouse: searchParams.warehouse, missing: searchParams.missing === '1', page };
  const canWrite = can(ctx, P.itemsWrite);
  return (
    <div className="space-y-4">
      <PageHeader title="Items and warehouse" description="Every stored item and where it is. Tick items to give them one location." actions={<ExportButton ctx={ctx} list="items" searchParams={searchParams} />} />
      <FilterBar
        action={here}
        active={activeFilters(searchParams, ['status', 'type', 'warehouse', 'missing'])}
        clearHref={here}
        search={<input name="q" type="search" defaultValue={searchParams.q ?? ''} placeholder="Item number, description, customer or order number" aria-label="Search items" className={inputClass} />}
      >
        <FilterField label="Status" htmlFor="if-status" className="w-[calc(50%-0.375rem)] sm:w-48">
          <Select id="if-status" name="status" defaultValue={searchParams.status ?? ''}>
            <option value="">Any status</option>
            {ARTICLE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {ARTICLE_STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Type" htmlFor="if-type" className="w-[calc(50%-0.375rem)] sm:w-40">
          <Select id="if-type" name="type" defaultValue={searchParams.type ?? ''}>
            <option value="">Any type</option>
            {ARTICLE_TYPES.map((t) => (
              <option key={t} value={t}>
                {ARTICLE_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Warehouse" htmlFor="if-wh" className="w-[calc(50%-0.375rem)] sm:w-40">
          <Select id="if-wh" name="warehouse" defaultValue={searchParams.warehouse ?? ''}>
            <option value="">Any warehouse</option>
            {WAREHOUSES.map((w) => (
              <option key={w}>{w}</option>
            ))}
          </Select>
        </FilterField>
        <FilterCheck name="missing" label="Missing a location" checked={filters.missing} testId="filter-missing" />
      </FilterBar>
      <Loadable load={() => listItems(ctx, filters)} what="items">
        {({ rows, total }) =>
          rows.length === 0 ? (
            <Section title="Items">
              <Empty title={filters.missing ? 'Every item has a location' : 'No items match'} />
            </Section>
          ) : (
            <ActionForm action={bulkLocationAction.bind(null, ctx.business.slug, ctx.environment)} submitLabel="Save location for ticked items" resetOnSuccess={false}>
              <Section title={`Items (${total})`} flush>
                <Table>
                  <thead>
                    <tr>
                      {canWrite ? <Th className="w-8" /> : null}
                      <Th>Item</Th>
                      <Th className="max-md:hidden">Type</Th>
                      <Th className="max-sm:hidden">Customer</Th>
                      <Th className="max-lg:hidden">Order</Th>
                      <Th>Status</Th>
                      <Th>Location</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ article, firstName, lastName, orderNumber, orderId }) => (
                      <tr key={article.id} data-testid="item-row">
                        {canWrite ? (
                          <Td>
                            <input type="checkbox" name="ids" value={article.id} aria-label={`Select ${article.articleNumber}`} className="size-4" />
                          </Td>
                        ) : null}
                        <Td>
                          <PageLink href={`${basePath}/items/${article.id}`}>{article.articleNumber}</PageLink>
                          {article.description ? <span className="block text-xs text-zinc-500">{article.description}</span> : null}
                        </Td>
                        <Td className="max-md:hidden">{ARTICLE_TYPE_LABELS[article.type]}</Td>
                        <Td className="max-sm:hidden">{`${firstName ?? ''} ${lastName ?? ''}`.trim() || '—'}</Td>
                        <Td className="max-lg:hidden">{orderId ? <PageLink href={`${basePath}/orders/${orderId}`}>{orderNumber}</PageLink> : '—'}</Td>
                        <Td>
                          <ItemStatusBadge status={article.status} />
                        </Td>
                        <Td>{hasLocation(article) ? locationText(article) : <Badge tone="amber">Missing</Badge>}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
              </Section>
              {canWrite ? (
                <Section title="Location for the ticked items">
                  <LocationFields idPrefix="bulk" />
                </Section>
              ) : null}
            </ActionForm>
          )
        }
      </Loadable>
    </div>
  );
}

export async function ItemPage({ ctx, params, basePath }: PortalPageProps) {
  const { article, orders, customer } = await getItem(ctx, params.id ?? '');
  return (
    <div className="space-y-4" data-testid="item-page">
      <PageHeader title={`Item ${article.articleNumber}`} description={<ItemStatusBadge status={article.status} />} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Item" tone="sky">
          <Facts>
            <Fact label="Type">{ARTICLE_TYPE_LABELS[article.type]}</Fact>
            <Fact label="Description">{article.description}</Fact>
            <Fact label="Customer">{customer ? <PageLink href={`${basePath}/customers/${customer.id}`}>{`${customer.firstName} ${customer.lastName}`}</PageLink> : null}</Fact>
            <Fact label="Weight">{article.weightLbs ? `${article.weightLbs} lb` : null}</Fact>
            <Fact label="Size">{article.lengthIn ? `${article.lengthIn} × ${article.widthIn} × ${article.heightIn} in` : null}</Fact>
            <Fact label="Billable weight">{article.billableWeight ? `${article.billableWeight} lb` : null}</Fact>
            <Fact label="Location">{hasLocation(article) ? locationText(article) : 'Missing'}</Fact>
            <Fact label="Salesforce">{article.sfId}</Fact>
          </Facts>
        </Section>
        <Section title="Set location and status">
          <ActionForm action={updateItemAction.bind(null, ctx.business.slug, ctx.environment, article.id)} submitLabel="Save item" resetOnSuccess={false}>
            <LocationFields value={article} idPrefix="item" />
            {can(ctx, P.ordersWrite) ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Status" htmlFor="i-status">
                  <Select id="i-status" name="status" defaultValue={article.status ?? ''}>
                    {ARTICLE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {ARTICLE_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Description" htmlFor="i-desc">
                  <input id="i-desc" name="description" defaultValue={article.description ?? ''} className={inputClass} />
                </Field>
              </div>
            ) : null}
          </ActionForm>
        </Section>
      </div>
      <Section title="Orders" flush>
        {orders.length === 0 ? (
          <Empty compact title="Not on any order" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Order</Th>
                <Th>Status</Th>
                <Th>Placed</Th>
                <Th>Order location</Th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <Td>{can(ctx, P.ordersRead) ? <PageLink href={`${basePath}/orders/${o.id}`}>{o.orderNumber}</PageLink> : o.orderNumber}</Td>
                  <Td>
                    <OrderStatusBadge status={o.status} />
                  </Td>
                  <Td>{formatDay(o.orderDate)}</Td>
                  <Td>{[o.warehouseNotes, o.orderLocation].filter(Boolean).join(' · ') || '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Section>
    </div>
  );
}

/** Crew: type an item number, set where it is. No customer details are shown. */
export async function FindItemPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const q = searchParams.q ?? '';
  const found = q ? await findItemsByNumber(ctx, q) : [];
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <BrssBanner title="Find an item" subtitle="Type at least 3 characters of the item number." />
      <form action={`${basePath}/find-item`} className="flex gap-2">
        <input name="q" defaultValue={q} inputMode="search" placeholder="Item number, e.g. A-0012" aria-label="Item number" className={`${inputClass} h-12 flex-1 text-base`} data-testid="find-item" />
        <button className="inline-flex h-12 items-center rounded-md bg-[#B31B1B] px-4 text-base font-semibold text-on-accent">Find</button>
      </form>
      {q && found.length === 0 ? <Empty title="No item with that number" /> : null}
      <ul className="space-y-3">
        {found.map((article) => (
          <li key={article.id} className="rounded-lg border border-zinc-200 bg-white p-4" data-testid="found-item">
            <p className="text-lg font-semibold">
              {article.articleNumber} <ItemStatusBadge status={article.status} />
            </p>
            <p className="text-sm text-zinc-600">
              {ARTICLE_TYPE_LABELS[article.type]}
              {article.description ? ` · ${article.description}` : ''} · now: {hasLocation(article) ? locationText(article) : 'no location'}
            </p>
            <ActionForm action={updateItemAction.bind(null, ctx.business.slug, actionMode(ctx, basePath), article.id)} submitLabel="Save location" resetOnSuccess={false}>
              <LocationFields value={article} idPrefix={`f-${article.id.slice(0, 6)}`} />
            </ActionForm>
          </li>
        ))}
      </ul>
    </div>
  );
}
