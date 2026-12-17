/**
 * UPDATE DATA: where a manager brings in the Dedication Orders sheet, the form's answers and (until
 * Shopify is connected) Shopify's orders. Three numbered cards, each with where to get the file.
 */
import type { ReactNode } from 'react';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import { importAction, syncShopifyAction } from '../actions';
import { P } from '../permissions';
import { latestImports, type FileKind } from '../services/imports';
import { isShopifyConnected } from '../services/shopify';
import { loadSettings } from '../settings';
import { shopifyHome } from '../shopify-links';
import type { ImportKind } from '../types';
import { OutsideLink, formatDay } from './parts';

const KIND_NAMES: Record<ImportKind, string> = { sheet: 'Dedication Orders sheet', form: 'Form answers', orders: 'Shopify orders file', shopify: 'Shopify (automatic)' };

function ImportCard({ kind, title, steps, link, bind }: { kind: FileKind; title: string; steps: ReactNode; link: ReactNode; bind: readonly [string, string] }) {
  return (
    <Card title={title} tone="sky">
      <div className="space-y-3 text-sm text-zinc-700">
        {steps}
        {link}
        <ActionForm action={importAction.bind(null, ...bind, kind)} submitLabel="Bring it in">
          <Field label="The file (.csv)" htmlFor={`file-${kind}`}><input id={`file-${kind}`} type="file" name="file" accept=".csv,text/csv,.tsv,text/plain" className={cn(inputClass, 'h-auto py-1.5 sm:h-auto')} /></Field>
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-zinc-800 sm:min-h-0">Or paste the rows</summary>
            <Field label="Copied from the spreadsheet, headings included" htmlFor={`paste-${kind}`} className="mt-2"><textarea id={`paste-${kind}`} name="pasted" rows={5} className={cn(inputClass, 'h-auto py-2 font-mono text-xs sm:h-auto')} /></Field>
          </details>
        </ActionForm>
      </div>
    </Card>
  );
}

export async function UpdateDataPage({ ctx }: PortalPageProps) {
  const settings = await loadSettings(ctx);
  const imports = await withScope(ctx, P.importsWrite, (s) => latestImports(s));
  const bind = [ctx.business.slug, ctx.environment] as const;
  const connected = isShopifyConnected();
  const sync = imports.find((i) => i.kind === 'shopify');
  const failure = sync?.problems[0]?.message;

  return (
    <div className="space-y-4">
      <PageHeader title="Update data" description="Bring in the latest orders and form answers. Do it as often as you like: nothing is added twice, and your statuses, notes and assignments stay as they are." />
      <Card title="Shopify" tone={connected ? (failure ? 'rose' : 'emerald') : 'amber'} actions={connected && ctx.environment === 'live' ? <ConfirmButton action={syncShopifyAction.bind(null, ...bind)} variant="primary">Check Shopify now</ConfirmButton> : null}>
        {connected ? (
          <p className="text-sm text-zinc-700">
            {failure ? <span role="status" className="font-medium text-red-800">{failure} </span> : null}
            {ctx.environment === 'live' ? `Connected. New orders are read every 15 minutes.${sync ? ` Last change read ${formatDateTime(sync.updatedAt)}.` : ''}` : 'Connected for Live. Test mode has made-up orders and never reads Shopify.'}
          </p>
        ) : (
          <p className="text-sm text-zinc-700" data-testid="shopify-not-connected">Not connected yet, so use the files below. Once the tech team connects it, orders arrive by themselves. The console only reads from Shopify; it never changes anything there.</p>
        )}
      </Card>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <ImportCard kind="sheet" title="1. Dedication Orders sheet" bind={bind} link={settings.sheetLink ? <OutsideLink href={settings.sheetLink}>Open the sheet</OutsideLink> : null} steps={<p>In the sheet: <strong>File › Download › Comma-separated values (.csv)</strong>. Then choose that file here.</p>} />
        <ImportCard kind="form" title="2. Form answers" bind={bind} link={settings.formLink ? <OutsideLink href={settings.formLink}>Open the form</OutsideLink> : null} steps={<p>In the form: <strong>Responses › ⋮ › Download responses (.csv)</strong>. Unzip it if your computer asks, then choose the file here.</p>} />
        <ImportCard kind="orders" title="3. Shopify orders" bind={bind} link={<OutsideLink href={shopifyHome}>Open orders in Shopify</OutsideLink>} steps={<p>For ads and sales (orders from before {formatDay(settings.seasonStart)} count in Sales only). In Shopify: <strong>Orders › Export › All orders › CSV</strong>.{connected ? ' Not needed while Shopify is connected.' : ''}</p>} />
      </div>
      <Card title="Last updates" flush>
        {imports.length === 0 ? <EmptyState title="Nothing brought in yet" /> : (
          <Table>
            <thead><tr><Th>When</Th><Th>From</Th><Th>By</Th><Th className="text-right">Rows</Th><Th className="text-right">New</Th><Th className="text-right">Changed</Th><Th>To check</Th></tr></thead>
            <tbody>
              {imports.map((i) => (
                <tr key={i.id} data-testid="import-row">
                  <Td className="whitespace-nowrap">{formatDateTime(i.updatedAt)}</Td>
                  <Td className="whitespace-nowrap">{KIND_NAMES[i.kind]}</Td>
                  <Td>{i.byName}</Td>
                  <Td className="text-right tabular-nums">{i.rowsRead}</Td>
                  <Td className="text-right tabular-nums">{i.created}</Td>
                  <Td className="text-right tabular-nums">{i.updated}</Td>
                  <Td>
                    {i.problems.length ? (
                      <details>
                        <summary className="flex min-h-11 cursor-pointer items-center sm:min-h-0"><Badge tone="amber">{`${i.problems.length} to check`}</Badge></summary>
                        <ul className="mt-1 space-y-1 text-xs text-zinc-700">{i.problems.map((p, n) => <li key={n}>{p.row ? `Row ${p.row}: ` : ''}{p.message}</li>)}</ul>
                      </details>
                    ) : <span className="text-zinc-600">Nothing</span>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
