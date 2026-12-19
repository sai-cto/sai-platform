import type { Metadata } from 'next';
import { PageHeader } from '@/ui/layout';
import { requireBusinessContext } from '@/server/session';
import { BusinessPeople } from '../../_components/business-people';

export const metadata: Metadata = { title: 'People and access' };

export default async function PeoplePage({ params }: { params: Promise<{ business: string }> }) {
  const { business } = await params;
  const ctx = await requireBusinessContext(business);

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-5 lg:px-6">
      <PageHeader
        title="People and access"
        description={`Who can use ${ctx.business.name} and what they can do. People with a platform role (super admin, tech team, executive) have access to every business and are not listed here.`}
      />
      <BusinessPeople ctx={ctx} />
    </div>
  );
}
