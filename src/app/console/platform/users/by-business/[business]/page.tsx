import type { Metadata } from 'next';
import Link from 'next/link';
import { authorize } from '@/core/rbac/permissions';
import { PageHeader } from '@/ui/layout';
import { guarded, requireBusinessContext, requirePlatformContext } from '@/server/session';
import { BusinessPeople } from '../../../../_components/business-people';

export const metadata: Metadata = { title: 'People by business' };

export default async function BusinessPeoplePage({
  params,
}: {
  params: Promise<{ business: string }>;
}) {
  const { business } = await params;
  const platform = await requirePlatformContext();
  await guarded(async () => authorize(platform, 'platform.users.read'));
  // The same context the business's own People and access tab uses: its services decide what
  // this person may see and change there.
  const ctx = await requireBusinessContext(business);

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${ctx.business.name}: people`}
        description={
          <>
            <Link href="/console/platform/users/by-business" className="hover:underline">
              ← People by business
            </Link>{' '}
            · Who can use {ctx.business.name} and what they can do. Crew are staff who can use its
            crew app.
          </>
        }
      />
      <BusinessPeople ctx={ctx} />
    </div>
  );
}
