/** SETTINGS, as a section of the app: each term's dates and the Shopify data, next to the console's Business settings and People and access. */
import { redirect } from 'next/navigation';
import type { PortalPageProps } from '@/core/modules/contract';
import { adminSettingsLinks } from '@/core/modules/portal';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Card, EmptyState, Field, PageHeader, inputClass } from '@/ui/layout';
import { SectionAreasNav } from '@/ui/section-nav';
import { ShopPanel } from '../../_shared/kit/shop-panel';
import { recentSyncs, syncStatus, totalsHere } from '../../_shared/shop/sync';
import { plural } from '../../_shared/shop/text';
import { checkTotalsAction, importFileAction, syncShopifyAction, termDatesAction } from '../actions';
import { P } from '../permissions';
import { listTerms } from '../services/rentals';
import { admin, shop } from '../services/shopify';

export const SETTINGS_AREAS = [{ key: 'terms', label: 'Terms and dates' }, { key: 'shopify', label: 'Shopify data' }];

async function Terms({ ctx }: PortalPageProps) {
  const rows = await withScope(ctx, P.rentalsRead, (s) => listTerms(s));
  const canWrite = can(ctx, P.rentalsWrite);
  if (!rows.length) return <Card><EmptyState title="No terms yet">Each term sold in Shopify shows up here with its first order.</EmptyState></Card>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-600">Pickups show up on Today three weeks before they start. A bed still out after the last pickup day is flagged.</p>
      {rows.map(({ term: t, beds }) => {
        const field = (name: 'deliverFrom' | 'deliverBy' | 'pickupFrom' | 'pickupBy', label: string) => <Field label={label} htmlFor={`${t.id}-${name}`}><input id={`${t.id}-${name}`} type="date" name={name} defaultValue={t[name] ?? ''} disabled={!canWrite} className={inputClass} /></Field>;
        const body = <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{field('deliverFrom', 'First delivery day')}{field('deliverBy', 'Last delivery day')}{field('pickupFrom', 'First pickup day')}{field('pickupBy', 'Last pickup day')}</div>;
        return <Card key={t.id} title={t.label} tone="sky" description={plural(beds, 'bed')}>{canWrite ? <ActionForm action={termDatesAction.bind(null, ctx.business.slug, ctx.environment, t.id)} submitLabel="Save dates">{body}</ActionForm> : body}</Card>;
      })}
    </div>
  );
}

async function ShopifyArea({ ctx }: PortalPageProps) {
  const data = await withScope(ctx, P.importsWrite, async (s) => ({ ...(await syncStatus(s, shop)), recent: await recentSyncs(s, shop), here: await totalsHere(s, shop) }));
  const bind = [ctx.business.slug, ctx.environment] as const;
  return <ShopPanel live={ctx.environment === 'live'} connected={data.connected} sync={data.live} recent={data.recent} here={data.here} admin={admin} syncAction={syncShopifyAction.bind(null, ...bind)} checkAction={checkTotalsAction.bind(null, ...bind)} customersFileAction={importFileAction.bind(null, ...bind, 'customers_file')} ordersFileAction={importFileAction.bind(null, ...bind, 'orders_file')} />;
}

export async function SettingsPage(props: PortalPageProps) {
  const { ctx, basePath, searchParams } = props;
  const areas = SETTINGS_AREAS.filter((a) => a.key !== 'shopify' || can(ctx, P.importsWrite));
  const area = searchParams.area ?? areas[0].key;
  if (!areas.some((a) => a.key === area)) redirect(`${basePath}/settings`);
  return (
    <>
      <PageHeader title="Settings" />
      <SectionAreasNav label="Settings areas" links={[...areas.map((a) => ({ label: a.label, href: `${basePath}/settings?area=${a.key}`, active: a.key === area })), ...adminSettingsLinks(ctx).map((l) => ({ label: l.label, href: l.href, active: false }))]} />
      {area === 'shopify' ? <ShopifyArea {...props} /> : <Terms {...props} />}
    </>
  );
}
