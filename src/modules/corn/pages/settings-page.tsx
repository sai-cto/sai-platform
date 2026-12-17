/**
 * SETTINGS, as a section of the app: its own area (where the data comes from), next to the
 * console's Business settings and People and access.
 */
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { PortalPageProps } from '@/core/modules/contract';
import { adminSettingsLinks } from '@/core/modules/portal';
import { can } from '@/core/rbac/permissions';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { Card, PageHeader } from '@/ui/layout';
import { SectionAreasNav } from '@/ui/section-nav';
import { P } from '../permissions';
import { isShopifyConnected } from '../services/shopify';
import { loadSettings } from '../settings';
import { shopifyHome } from '../shopify-links';
import { Fact, Facts, OutsideLink, formatDay } from './parts';

export const SETTINGS_AREAS = [{ key: 'connections', label: 'Where the data comes from' }];

export async function SettingsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  if (searchParams.area && searchParams.area !== 'connections') redirect(`${basePath}/settings`);
  const settings = await loadSettings(ctx);
  const connected = isShopifyConnected();
  const row = (label: string, href: string) => <Fact label={label}>{href ? <OutsideLink href={href}>Open</OutsideLink> : 'No link set'}</Fact>;
  return (
    <>
      <PageHeader title="Settings" />
      <SectionAreasNav label="Settings areas" links={[...SETTINGS_AREAS.map((a) => ({ label: a.label, href: `${basePath}/settings?area=${a.key}`, active: true })), ...adminSettingsLinks(ctx).map((l) => ({ label: l.label, href: l.href, active: false }))]} />
      <div className="space-y-4">
        <Card title="Shopify" tone={connected ? 'emerald' : 'amber'}>
          <div className="space-y-2 text-sm text-zinc-700">
            <p><Badge tone={connected ? 'green' : 'amber'}>{connected ? 'Connected, read only' : 'Not connected yet'}</Badge></p>
            <p>{connected ? 'New orders are read every 15 minutes. Nothing is ever changed in Shopify.' : 'The tech team connects it with an app’s client ID and secret. Until then, bring in files under Update data.'}</p>
            <OutsideLink href={shopifyHome}>Open Shopify</OutsideLink>
          </div>
        </Card>
        <Card title="Dedications" tone="violet" actions={can(ctx, P.importsWrite) ? <Link href={`${basePath}/dedications/update-data`} className={buttonClass({ variant: 'primary', size: 'sm' })}>Update data</Link> : null}>
          <Facts>
            {row('Dedication Orders sheet', settings.sheetLink)}
            {row('Dedication form', settings.formLink)}
            <Fact label="Last day for the form">{settings.formDeadline ? formatDay(settings.formDeadline) : 'Not set'}</Fact>
            <Fact label="An order is new for">{`${settings.newOrderDays} day${settings.newOrderDays === 1 ? '' : 's'}`}</Fact>
          </Facts>
          <p className="mt-4 text-sm text-zinc-600">Change these under Business settings. Buyers’ emails are sent by the sheet’s own automation, not by this app.</p>
        </Card>
      </div>
    </>
  );
}
