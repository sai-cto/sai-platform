/** MAINTENANCE: the work order queue, one work order, a new work order, and the vendors. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { formatDateTime, formatMoney, formatNumber, formatPhone } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { RowLink } from '@/ui/row-link';
import { createWorkOrderAction, updateWorkOrderAction } from '../actions';
import { P } from '../permissions';
import { photosOf } from '../portal/maintenance';
import { orderThread } from '../portal/messages';
import { PAGE_SIZE, pageOf } from '../services/leases';
import { WORK_ORDER_PRIORITIES, WORK_ORDER_STATUSES, WORK_ORDER_TYPES, getWorkOrder, listVendors, listWorkOrders, unitOptions, vendorUse } from '../services/maintenance';
import { personNames } from '../services/portfolio';
import { ResidentRequestCard } from './portal-cards';
import { Chips, Fact, Facts, PRIORITY_LABELS, PageLink, PriorityBadge, SearchBox, Select, WORK_ORDER_STATUS_LABELS, WORK_ORDER_TYPE_LABELS, WorkOrderStatusBadge, formatDay, hrefWith } from './parts';

export async function WorkOrdersPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/maintenance`;
  const page = pageOf(searchParams.page);
  const status = searchParams.status ?? 'open';
  const { rows, total, byStatus, openCount, allCount } = await withScope(ctx, P.maintenanceRead, (s) => listWorkOrders(s, { status, unit: searchParams.unit, q: searchParams.q, page }));
  const chip = (key: string, label: string, count: number | undefined) => ({ key, label, count: count ?? 0, href: hrefWith(here, searchParams, { status: key === 'open' ? undefined : key, page: undefined }) });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Maintenance"
        description="Work orders: open ones first, urgent at the top."
        actions={
          <>
            <Link href={`${here}/vendors`} className={buttonClass({ variant: 'secondary', size: 'md' })}>Vendors</Link>
            {can(ctx, P.maintenanceWrite) ? <Link href={`${here}/new`} className={buttonClass({ variant: 'primary', size: 'md' })} data-testid="new-work-order">New work order</Link> : null}
          </>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Chips current={status} items={[chip('open', 'Open', openCount), ...WORK_ORDER_STATUSES.filter((s) => byStatus[s]).map((s) => chip(s, WORK_ORDER_STATUS_LABELS[s], byStatus[s])), chip('all', 'All', allCount)]} />
        <SearchBox action={here} q={searchParams.q} placeholder="Search work orders" hidden={{ status: status === 'open' ? undefined : status, unit: searchParams.unit }} />
      </div>
      <Card flush>
        {rows.length === 0 ? (
          <EmptyState title={status === 'open' ? 'No open work orders' : 'No work orders match'} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>#</Th>
                  <Th>Unit</Th>
                  <Th>What</Th>
                  <Th>Type</Th>
                  <Th>Status</Th>
                  <Th>With</Th>
                  <Th>Opened</Th>
                  <Th>Completed</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ order, unitName, vendor }) => (
                  <RowLink key={order.id} href={`${here}/${order.id}`} testId="work-order-row">
                    <Td><PageLink href={`${here}/${order.id}`}>{order.number ?? '—'}</PageLink></Td>
                    <Td className="whitespace-nowrap">{unitName ?? 'Building'}</Td>
                    <Td><span className="line-clamp-1 max-w-md">{order.description}</span>{order.priority !== 'normal' ? <PriorityBadge priority={order.priority} /> : null}</Td>
                    <Td className="whitespace-nowrap">{WORK_ORDER_TYPE_LABELS[order.type]}</Td>
                    <Td><WorkOrderStatusBadge status={order.status} /></Td>
                    <Td>{vendor ?? order.assignee ?? <span className="text-zinc-500">Nobody yet</span>}</Td>
                    <Td className="whitespace-nowrap">{order.requestedAt ? formatDay(order.requestedAt.toISOString().slice(0, 10)) : '—'}</Td>
                    <Td className="whitespace-nowrap">{order.completedOn ? formatDay(order.completedOn) : '—'}</Td>
                  </RowLink>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
          </>
        )}
      </Card>
    </div>
  );
}

export async function WorkOrderPage({ ctx, basePath, params }: PortalPageProps) {
  const canWrite = can(ctx, P.maintenanceWrite);
  const { row, vendors } = await withScope(ctx, P.maintenanceRead, async (s) => ({ row: await getWorkOrder(s, params.id), vendors: await listVendors(s) }));
  const { order, unitName, property } = row;
  const [photos, resident, thread] = order.residentId
    ? await Promise.all([
        withScope(ctx, P.maintenanceRead, (s) => photosOf(s, order.id)),
        withScope(ctx, P.maintenanceRead, (s) => personNames(s, [order.residentId!])).then((names) => ({ id: order.residentId!, name: names.get(order.residentId!) ?? '' })),
        can(ctx, P.portalWrite) ? orderThread(ctx, order) : null,
      ])
    : [[], null, null];
  const vendor = vendors.find((v) => v.id === order.vendorId);

  return (
    <div className="space-y-4">
      <PageHeader title={`Work order ${order.number ?? ''}`} description={<>{order.unitId ? <PageLink href={`${basePath}/units/${order.unitId}`}>{unitName}</PageLink> : 'Whole building'} · {property ?? '—'}</>} actions={<WorkOrderStatusBadge status={order.status} />} />
      <Card title="What needs doing">
        <p className="text-sm whitespace-pre-wrap text-zinc-900">{order.description}</p>
        <div className="mt-4">
          <Facts>
            <Fact label="Type">{WORK_ORDER_TYPE_LABELS[order.type]}</Fact>
            <Fact label="Priority"><PriorityBadge priority={order.priority} /></Fact>
            <Fact label="Asked by">{order.requestedBy ?? '—'}</Fact>
            <Fact label="Opened">{order.requestedAt ? formatDateTime(order.requestedAt) : '—'}</Fact>
            <Fact label="Scheduled">{order.scheduledOn ? formatDay(order.scheduledOn) : '—'}</Fact>
            <Fact label="Completed">{order.completedOn ? formatDay(order.completedOn) : '—'}</Fact>
            <Fact label="Vendor">{vendor?.company ?? '—'}</Fact>
            <Fact label="Cost">{order.amountCents ? formatMoney(order.amountCents) : '—'}</Fact>
          </Facts>
        </div>
      </Card>

      <ResidentRequestCard ctx={ctx} basePath={basePath} order={order} resident={resident} photos={photos} thread={thread} />

      {canWrite ? (
        <Card title="Update" description="Who has it and where it stands.">
          <ActionForm action={updateWorkOrderAction.bind(null, ctx.business.slug, ctx.environment, order.id)} submitLabel="Save" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Status" htmlFor="wo-status">
              <Select id="wo-status" name="status" defaultValue={order.status}>
                {WORK_ORDER_STATUSES.map((s) => <option key={s} value={s}>{WORK_ORDER_STATUS_LABELS[s]}</option>)}
              </Select>
            </Field>
            <Field label="Assigned to (staff)" htmlFor="wo-assignee">
              <input id="wo-assignee" name="assignee" defaultValue={order.assignee ?? ''} maxLength={200} className={inputClass} />
            </Field>
            <Field label="Vendor" htmlFor="wo-vendor">
              <Select id="wo-vendor" name="vendorId" defaultValue={order.vendorId ?? ''}>
                <option value="">No vendor (done in-house)</option>
                {vendors.filter((v) => !v.doNotUse || v.id === order.vendorId).map((v) => <option key={v.id} value={v.id}>{v.company}{v.trade ? ` · ${v.trade}` : ''}</option>)}
              </Select>
            </Field>
            <Field label="Scheduled for" htmlFor="wo-scheduled">
              <input id="wo-scheduled" type="date" name="scheduledOn" defaultValue={order.scheduledOn ?? ''} className={inputClass} />
            </Field>
            <Field label="Notes" htmlFor="wo-notes" className="sm:col-span-2">
              <textarea id="wo-notes" name="statusNotes" defaultValue={order.statusNotes ?? ''} rows={3} maxLength={2000} className={`${inputClass} h-auto`} />
            </Field>
          </ActionForm>
        </Card>
      ) : order.statusNotes ? (
        <Card title="Notes"><p className="text-sm whitespace-pre-wrap">{order.statusNotes}</p></Card>
      ) : null}
    </div>
  );
}

export async function NewWorkOrderPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const units = await withScope(ctx, P.maintenanceWrite, (s) => unitOptions(s));
  const sorted = [...units].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title="New work order" description="For a resident's request or something staff noticed." />
      <Card>
        <ActionForm action={createWorkOrderAction.bind(null, ctx.business.slug, ctx.environment)} submitLabel="Create work order" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Unit" htmlFor="new-wo-unit">
            <Select id="new-wo-unit" name="unitId" defaultValue={searchParams.unit ?? ''} required>
              <option value="" disabled>Choose a unit</option>
              {sorted.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
          <Field label="Asked by" htmlFor="new-wo-by">
            <input id="new-wo-by" name="requestedBy" maxLength={200} placeholder="Resident's name, or staff" className={inputClass} />
          </Field>
          <Field label="Type" htmlFor="new-wo-type">
            <Select id="new-wo-type" name="type" defaultValue="resident">
              {WORK_ORDER_TYPES.map((t) => <option key={t} value={t}>{WORK_ORDER_TYPE_LABELS[t]}</option>)}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="new-wo-priority">
            <Select id="new-wo-priority" name="priority" defaultValue="normal">
              {WORK_ORDER_PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
            </Select>
          </Field>
          <Field label="What needs doing" htmlFor="new-wo-description" className="sm:col-span-2">
            <textarea id="new-wo-description" name="description" required rows={4} maxLength={4000} className={`${inputClass} h-auto`} />
          </Field>
        </ActionForm>
      </Card>
      <Link href={`${basePath}/maintenance`} className="text-sm text-zinc-600 underline-offset-4 hover:underline">Back to maintenance</Link>
    </div>
  );
}

export async function VendorsPage({ ctx, basePath }: PortalPageProps) {
  const { vendors, use } = await withScope(ctx, P.maintenanceRead, async (s) => ({ vendors: await listVendors(s), use: await vendorUse(s) }));
  return (
    <div className="space-y-4">
      <PageHeader title="Vendors" description={`${formatNumber(vendors.length)} vendors. Most work orders are done in-house.`} actions={<Link href={`${basePath}/maintenance`} className={buttonClass({ variant: 'secondary', size: 'md' })}>Work orders</Link>} />
      <Card flush>
        {vendors.length === 0 ? (
          <EmptyState title="No vendors yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Company</Th>
                <Th>Trade</Th>
                <Th>Phone</Th>
                <Th>Email</Th>
                <Th>Insurance expires</Th>
                <Th className="text-right">Work orders</Th>
              </tr>
            </thead>
            <tbody>
              {vendors.map((v) => (
                <tr key={v.id}>
                  <Td>{v.company}{v.doNotUse ? <span className="ml-2"><Badge tone="red">Do not use</Badge></span> : null}</Td>
                  <Td>{v.trade ?? '—'}</Td>
                  <Td className="whitespace-nowrap">{formatPhone(v.phone) || '—'}</Td>
                  <Td>{v.email ?? '—'}</Td>
                  <Td className="whitespace-nowrap">{v.insuranceExpires ? formatDay(v.insuranceExpires) : '—'}</Td>
                  <Td className="text-right tabular-nums">{use.get(v.id) ?? 0}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
