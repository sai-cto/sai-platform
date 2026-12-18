/**
 * Where a manager sees that Shopify is up to date: the connection, "Check now", the side-by-side
 * totals, and (until it is connected) the two files to bring in by hand.
 */
import type { ReactNode } from 'react';
import { ActionForm, type ActionResult } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatMoney, formatNumber } from '@/ui/format';
import { Card, EmptyState, Field, Table, Td, Th, inputClass } from '@/ui/layout';
import type { ShopAdmin } from '../shop/admin-links';
import type { ShopSync } from '../shop/tables';
import { plural } from '../shop/text';
import type { ShopCheck, ShopTotals, SyncKind } from '../shop/types';
import { OutsideLink } from './kit';

type FormAction = (previous: ActionResult | null, form: FormData) => Promise<ActionResult>;

export type ShopPanelProps = {
  live: boolean;
  connected: boolean;
  sync: ShopSync | null;
  recent: ShopSync[];
  here: ShopTotals;
  admin: ShopAdmin;
  syncAction: () => Promise<ActionResult>;
  checkAction: () => Promise<ActionResult>;
  customersFileAction: FormAction;
  ordersFileAction: FormAction;
  /** What an orders file cannot bring (shown next to it). */
  ordersFileNote?: ReactNode;
};

const KIND_NAMES: Record<SyncKind, string> = { shopify: 'Shopify', orders_file: 'Orders file', customers_file: 'Customers file' };

function FileCard({ id, title, steps, link, action }: { id: string; title: string; steps: ReactNode; link: ReactNode; action: FormAction }) {
  return (
    <Card title={title} tone="sky">
      <div className="space-y-3 text-sm text-zinc-700">
        {steps}
        {link}
        <ActionForm action={action} submitLabel="Bring it in">
          <Field label="The file (.csv)" htmlFor={id}><input id={id} type="file" name="file" required accept=".csv,text/csv" className={cn(inputClass, 'h-auto py-1.5 sm:h-auto')} /></Field>
        </ActionForm>
      </div>
    </Card>
  );
}

function Totals({ check, here }: { check: ShopCheck | null; here: ShopTotals }) {
  const now = check?.console ?? here;
  const rows: { label: string; of: (t: ShopTotals) => number; money?: boolean }[] = [
    { label: 'Orders', of: (t) => t.orders },
    { label: 'Customers', of: (t) => t.customers },
    { label: 'Order total', of: (t) => t.totalCents, money: true },
    { label: 'Refunded', of: (t) => t.refundedCents, money: true },
    { label: 'Sales after refunds', of: (t) => t.totalCents - t.refundedCents, money: true },
  ];
  const show = (value: number, money?: boolean) => (money ? formatMoney(value) : formatNumber(value));
  return (
    <Table>
      <thead><tr><Th>All time</Th><Th className="text-right"><span className="max-sm:hidden">In the console</span><span className="sm:hidden">Here</span></Th><Th className="text-right"><span className="max-sm:hidden">In Shopify</span><span className="sm:hidden">Shopify</span></Th><Th>Same?</Th></tr></thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label} data-testid="totals-row">
            <Td className="font-medium text-zinc-900">{row.label}</Td>
            <Td className="text-right tabular-nums">{show(row.of(now), row.money)}</Td>
            <Td className="text-right tabular-nums">{check ? show(row.of(check.shopify), row.money) : '—'}</Td>
            <Td>{check ? row.of(now) === row.of(check.shopify) ? <Badge tone="green">Yes</Badge> : <Badge tone="amber">No</Badge> : '—'}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function ShopPanel(p: ShopPanelProps) {
  const failure = p.sync?.problems[0]?.message;
  const canRead = p.connected && p.live;
  const check = p.sync?.lastCheck ?? null;
  return (
    <div className="space-y-4">
      <Card title="Shopify" tone={p.connected ? (failure ? 'rose' : 'emerald') : 'amber'} actions={canRead ? <ConfirmButton action={p.syncAction} variant="primary">Check Shopify now</ConfirmButton> : null}>
        <div className="space-y-2 text-sm text-zinc-700">
          {failure ? <p role="status" className="font-medium text-red-800">{failure}</p> : null}
          {!p.connected ? <p data-testid="shopify-not-connected"><strong>Not connected yet.</strong> Use the two files below until the tech team connects it. After that, orders arrive by themselves.</p> : p.live ? <p><strong>Connected.</strong> New orders and changes arrive every 15 minutes.{p.sync ? ` Last change read ${formatDateTime(p.sync.updatedAt)}.` : ''}</p> : <p>Connected for Live. Test mode has made-up orders and never reads Shopify.</p>}
          <p>The console only reads Shopify. Refunds, cancellations and prices are changed in Shopify, and show up here.</p>
          <OutsideLink href={p.admin.orders}>Open orders in Shopify</OutsideLink>
        </div>
      </Card>

      <Card title="Does everything match?" flush actions={canRead && p.sync ? <ConfirmButton action={p.checkAction}>Compare with Shopify</ConfirmButton> : null}>
        <Totals check={check} here={p.here} />
        {check ? (
          <p className="px-4 py-3 text-sm text-zinc-600">
            Compared {formatDateTime(check.at)}. {check.differences.length ? `Different or missing: ${check.differences.slice(0, 30).map((n) => `#${n}`).join(', ')}${check.differences.length > 30 ? ` and ${check.differences.length - 30} more` : ''}.` : 'Every order is here with the same total and refund.'}
          </p>
        ) : null}
      </Card>

      {p.connected ? null : (
        <div className="grid items-start gap-4 md:grid-cols-2">
          <FileCard id="file-customers" title="1. Customers" action={p.customersFileAction} link={<OutsideLink href={p.admin.customers}>Open customers in Shopify</OutsideLink>} steps={<p>In Shopify: <strong>Customers › Export › All customers › Plain CSV file</strong>. Then choose that file here.</p>} />
          <FileCard id="file-orders" title="2. Orders" action={p.ordersFileAction} link={<OutsideLink href={p.admin.orders}>Open orders in Shopify</OutsideLink>} steps={<><p>In Shopify: <strong>Orders › Export › All orders › Plain CSV file</strong>. Bring in customers first.</p>{p.ordersFileNote}</>} />
        </div>
      )}

      <Card title="Last updates" flush>
        {p.recent.length === 0 ? <EmptyState title="Nothing brought in yet" /> : (
          <Table>
            <thead><tr><Th>When</Th><Th>From</Th><Th>By</Th><Th className="text-right">Read</Th><Th className="text-right">New</Th><Th className="text-right">Changed</Th><Th>To check</Th></tr></thead>
            <tbody>
              {p.recent.map((r) => (
                <tr key={r.id} data-testid="sync-row">
                  <Td className="whitespace-nowrap">{formatDateTime(r.updatedAt)}</Td>
                  <Td className="whitespace-nowrap">{KIND_NAMES[r.kind]}</Td>
                  <Td>{r.byName}</Td>
                  <Td className="text-right tabular-nums">{r.rowsRead}</Td>
                  <Td className="text-right tabular-nums">{r.created}</Td>
                  <Td className="text-right tabular-nums">{r.updated}</Td>
                  <Td>{r.problems.length ? <details><summary className="flex min-h-11 cursor-pointer items-center sm:min-h-0">{plural(r.problems.length, 'problem')}</summary><ul className="mt-1 space-y-1 text-xs text-zinc-700">{r.problems.map((x, n) => <li key={n}>{x.row ? `Row ${x.row}: ` : ''}{x.message}</li>)}</ul></details> : 'Nothing'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
