/** INVENTORY: how many beds of each size are owned, where they are, and how many can still be rented. */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDay, formatNumber, formatRelative } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import { Notice, PageLink } from '../../_shared/kit/kit';
import { plural } from '../../_shared/shop/text';
import { addItemAction, bedCountAction, itemCountAction, settleConditionAction } from '../actions';
import { P } from '../permissions';
import { conditionLabel, sizeShort } from '../rules';
import { loadBeds } from '../services/beds';
import { loadStock, type SizeStock, type StockItem } from '../services/stock';
import { FormDialog, bedName, type Bind } from './parts';

function CountForm({ id, label, title, owned, action }: { id: string; label: string; title: string; owned: number | null; action: React.ComponentProps<typeof FormDialog>['action'] }) {
  return (
    <FormDialog testId={`count-${id}`} label={label} title={title} description="Count everything you own, wherever it is: in storage, with students and out of use." submitLabel="Save the count" action={action}>
      <Field label="How many do you own in total?" htmlFor={`owned-${id}`}><input id={`owned-${id}`} name="owned" inputMode="numeric" required defaultValue={owned ?? ''} className={inputClass} /></Field>
      <Field label="Why does it change?" htmlFor={`reason-${id}`}><input id={`reason-${id}`} name="reason" required maxLength={200} defaultValue={owned === null ? 'First count' : ''} placeholder="Counted in storage, bought 10 more" className={inputClass} /></Field>
    </FormDialog>
  );
}

function SizeCard({ stock, base, bind, canWrite }: { stock: SizeStock; base: string; bind: Bind; canWrite: boolean }) {
  const row = (label: string, value: string, href?: string, strong = false) => (
    <li className="flex items-center justify-between gap-3 py-2 text-sm">
      <span className={strong ? 'font-semibold text-zinc-900' : 'text-zinc-700'}>{href ? <PageLink href={href} className="font-normal">{label}</PageLink> : label}</span>
      <span className={strong ? 'text-lg font-semibold tabular-nums' : 'tabular-nums'}>{value}</span>
    </li>
  );
  const n = (value: number) => formatNumber(value);
  return (
    <Card title={stock.label} tone={stock.free !== null && stock.free < 0 ? 'rose' : 'sky'} actions={canWrite ? <CountForm id={stock.size} label={stock.item ? 'Change the count' : 'Enter the count'} title={stock.label} owned={stock.item?.owned ?? null} action={bedCountAction.bind(null, ...bind, stock.size)} /> : null}>
      <ul className="divide-y divide-zinc-100" data-testid={`stock-${stock.size}`}>
        {row('Beds owned', stock.item ? n(stock.item.owned) : 'Not counted yet', undefined, true)}
        {row('With students', n(stock.withStudents), `${base}/rentals?show=with-student&size=${stock.size}`)}
        {row('Out of use', n(stock.outOfUse))}
        {row('In storage now', stock.onHand === null ? '—' : n(stock.onHand), undefined, true)}
        {row('Sold, not delivered yet', n(stock.toDeliver), `${base}/rentals?show=to-deliver&size=${stock.size}`)}
        {row('Free to rent', stock.free === null ? '—' : n(stock.free), undefined, true)}
      </ul>
      {stock.free !== null && stock.free < 0 ? <p className="mt-2 text-sm font-medium text-red-800">You have sold {plural(-stock.free, 'bed')} more than you own.</p> : null}
      {stock.item?.countedOn ? <p className="mt-2 text-xs text-zinc-600">Last counted {formatDay(stock.item.countedOn)}.</p> : null}
    </Card>
  );
}

function Others({ others, bind, canWrite }: { others: StockItem[]; bind: Bind; canWrite: boolean }) {
  return (
    <Card title="Everything else" tone="amber" flush={others.length > 0} actions={canWrite ? (
      <FormDialog testId="add-item" label="Add an item" title="Add something to count" submitLabel="Add it" action={addItemAction.bind(null, ...bind)}>
        <Field label="What is it?" htmlFor="item-name"><input id="item-name" name="name" required maxLength={80} placeholder="Sheet sets, straps, dollies" className={inputClass} /></Field>
        <Field label="How many?" htmlFor="item-owned"><input id="item-owned" name="owned" inputMode="numeric" required className={inputClass} /></Field>
      </FormDialog>
    ) : null}>
      {others.length === 0 ? <p className="text-sm text-zinc-600">Sheets, straps and tools can be counted here too.</p> : (
        <Table>
          <thead><tr><Th>Item</Th><Th className="text-right">Count</Th><Th>Counted</Th><Th /></tr></thead>
          <tbody>{others.map((i) => <tr key={i.id}><Td className="font-medium text-zinc-900">{i.name}</Td><Td className="text-right tabular-nums">{formatNumber(i.owned)}</Td><Td>{formatDay(i.countedOn)}</Td><Td className="text-right">{canWrite ? <CountForm id={i.id} label="Change" title={i.name} owned={i.owned} action={itemCountAction.bind(null, ...bind, i.id)} /> : null}</Td></tr>)}</tbody>
        </Table>
      )}
    </Card>
  );
}

export async function InventoryPage({ ctx, basePath }: PortalPageProps) {
  const bind = [ctx.business.slug, ctx.environment] as const;
  const canWrite = can(ctx, P.stockWrite);
  const { beds, stock } = await withScope(ctx, P.stockRead, async (s) => {
    const all = await loadBeds(s);
    return { beds: all, stock: await loadStock(s, all) };
  });
  const out = beds.filter((b) => b.outOfUse);
  const noSize = beds.filter((b) => !b.rental.size && (b.group === 'to_deliver' || b.group === 'with_student')).length;
  const unrecorded = beds.filter((b) => b.likelyDelivered).length;
  return (
    <div className="space-y-4">
      <PageHeader title="Inventory" description="You enter how many beds you own. Deliveries and pickups keep the rest up to date." />
      {unrecorded ? <Notice tone="sky" title={`${plural(unrecorded, 'older bed')} counted as with students`}>Their delivery was never recorded, but they are surely not in storage.</Notice> : null}
      {noSize ? <Notice tone="amber" title={`${plural(noSize, 'bed has', 'beds have')} no size on the order`}>They are not in the numbers below.</Notice> : null}
      <div className="grid items-start gap-4 md:grid-cols-2">{stock.sizes.map((x) => <SizeCard key={x.size} stock={x} base={basePath} bind={bind} canWrite={canWrite} />)}</div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Out of use" tone="rose" flush={out.length > 0}>
          {out.length === 0 ? <p className="text-sm text-zinc-600">No damaged, dirty or missing beds.</p> : (
            <ul className="divide-y divide-zinc-100">
              {out.map((b) => (
                <li key={b.rental.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <span><PageLink href={`${basePath}/rentals/${b.rental.id}`}>{sizeShort(b.rental.size)}, from {bedName(b)}</PageLink> <Badge tone="amber">{conditionLabel(b.rental.condition)}</Badge><span className="block text-xs text-zinc-600">{b.rental.returnedOn ? `Picked up ${formatDay(b.rental.returnedOn)}` : `Order #${b.rental.orderNumber}`}</span></span>
                  {canWrite ? <span className="flex gap-2"><ConfirmButton action={settleConditionAction.bind(null, ...bind, b.rental.id, 'back_in_use')}>{b.rental.condition === 'missing' ? 'It turned up' : 'Ready again'}</ConfirmButton><ConfirmButton variant="danger" action={settleConditionAction.bind(null, ...bind, b.rental.id, 'written_off')} confirmTitle="Write off this bed?" confirmBody="It is taken off the number of beds you own." confirmLabel="Write it off">Write off</ConfirmButton></span> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Others others={stock.others} bind={bind} canWrite={canWrite} />
      </div>
      <Card title="Count history" flush>
        {stock.changes.length === 0 ? <EmptyState title="No counts yet" /> : (
          <Table>
            <thead><tr><Th>When</Th><Th>Item</Th><Th className="text-right">From</Th><Th className="text-right">To</Th><Th>Why</Th><Th>By</Th></tr></thead>
            <tbody>{stock.changes.map(({ change: c, name }) => <tr key={c.id}><Td className="whitespace-nowrap">{formatRelative(c.createdAt)}</Td><Td>{name}</Td><Td className="text-right tabular-nums">{c.ownedBefore}</Td><Td className="text-right tabular-nums">{c.ownedAfter}</Td><Td>{c.reason}</Td><Td>{c.byName}</Td></tr>)}</tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
