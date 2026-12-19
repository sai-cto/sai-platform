/** SETTINGS, as a section of the app: the Shopify data, next to the console's Business settings (cutoffs, prices, messages) and People and access. */
import { redirect } from 'next/navigation';
import type { PortalPageProps } from '@/core/modules/contract';
import { adminSettingsLinks } from '@/core/modules/portal';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { formatClock, formatMoney } from '@/ui/format';
import { Card, PageHeader } from '@/ui/layout';
import { SectionAreasNav } from '@/ui/section-nav';
import { Fact, Facts } from '../../_shared/kit/kit';
import { ShopPanel } from '../../_shared/kit/shop-panel';
import { recentSyncs, syncStatus, totalsHere } from '../../_shared/shop/sync';
import { checkTotalsAction, importFileAction, syncShopifyAction } from '../actions';
import { P } from '../permissions';
import { SIZES } from '../rules';
import { admin, shop } from '../services/shopify';
import { loadSettings, pricesOf } from '../settings';

export const SETTINGS_AREAS = [{ key: 'rules', label: 'Cutoffs and prices' }, { key: 'shopify', label: 'Shopify data' }];

async function Rules({ ctx }: PortalPageProps) {
  const s = await loadSettings(ctx);
  const prices = pricesOf(s);
  return (
    <Card title="The same-day promise" tone="sky" description="Change these under Business settings, above.">
      <Facts>
        <Fact label="Cutoff, Monday to Friday">{formatClock(s.cutoffWeekday)}</Fact>
        <Fact label="Cutoff, weekends">{formatClock(s.cutoffWeekend)}</Fact>
        {SIZES.map((x) => <Fact key={x.key} label={`${x.label}, ${x.help}`}>{formatMoney(prices[x.key])}</Fact>)}
      </Facts>
      <p className="mt-4 text-sm text-zinc-700">A package that is here and ordered before the cutoff is promised for the same day, otherwise for the next. The prices only work out what is owed when a package is bigger than the size paid for; Shopify holds the real ones.</p>
    </Card>
  );
}

async function ShopifyArea({ ctx }: PortalPageProps) {
  const data = await withScope(ctx, P.importsWrite, async (s) => ({ ...(await syncStatus(s, shop)), recent: await recentSyncs(s, shop), here: await totalsHere(s, shop) }));
  const bind = [ctx.business.slug, ctx.environment] as const;
  return <ShopPanel live={ctx.environment === 'live'} connected={data.connected} sync={data.live} recent={data.recent} here={data.here} admin={admin} syncAction={syncShopifyAction.bind(null, ...bind)} checkAction={checkTotalsAction.bind(null, ...bind)} customersFileAction={importFileAction.bind(null, ...bind, 'customers_file')} ordersFileAction={importFileAction.bind(null, ...bind, 'orders_file')} ordersFileNote="Shopify leaves the dorm, room and tracking number out of this file. Only the live connection brings those in." />;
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
      {area === 'shopify' ? <ShopifyArea {...props} /> : <Rules {...props} />}
    </>
  );
}
