/**
 * Settings, as a section of the app (adminInApp). Real Estate has no settings areas of its own
 * yet, so Settings opens the console's Business settings, shown inside the app with People and
 * access next to it.
 */
import { redirect } from 'next/navigation';
import type { PortalPageProps } from '@/core/modules/contract';
import { adminSettingsLinks } from '@/core/modules/portal';
import { PageHeader } from '@/ui/layout';

export async function SettingsPage({ ctx }: PortalPageProps) {
  const first = adminSettingsLinks(ctx)[0];
  if (first) redirect(first.href);
  return <PageHeader title="Settings" description="You have no settings to change here." />;
}
