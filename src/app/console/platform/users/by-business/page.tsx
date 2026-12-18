import type { Metadata } from 'next';
import Link from 'next/link';
import { peopleByBusiness } from '@/core/people/by-business';
import { Card, PageHeader, Table, Td, Th } from '@/ui/layout';
import { SectionAreasNav } from '@/ui/section-nav';
import { guarded, requirePlatformContext } from '@/server/session';
import { usersAreas } from '../areas';

export const metadata: Metadata = { title: 'People by business' };

export default async function PeopleByBusinessPage() {
  const ctx = await requirePlatformContext();
  const rows = await guarded(() => peopleByBusiness(ctx));

  return (
    <>
      <PageHeader
        title="Users and roles"
        description="Open a business to see its people, including crew, and to add or remove people or change their role."
      />
      <SectionAreasNav label="Users and roles" links={usersAreas('by-business')} />
      <Card flush>
        <Table>
          <thead>
            <tr>
              <Th className="w-full">Business</Th>
              <Th className="text-right">Admins</Th>
              <Th className="text-right">Staff</Th>
              <Th className="text-right">Crew</Th>
              <Th className="text-right">Removed</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id} className="hover:bg-zinc-50" data-testid="business-people-row">
                <Td>
                  <Link
                    href={`/console/platform/users/by-business/${b.slug}`}
                    className="font-medium text-zinc-900 hover:underline"
                  >
                    {b.name}
                  </Link>
                  <div className="text-xs text-zinc-500">{b.code}</div>
                </Td>
                <Td className="text-right tabular-nums">{b.admins}</Td>
                <Td className="text-right tabular-nums">{b.staff}</Td>
                <Td className="text-right tabular-nums">
                  {b.crew === null ? (
                    <span className="text-zinc-400" title="This business has no crew app">
                      —
                    </span>
                  ) : (
                    b.crew
                  )}
                </Td>
                <Td className="text-right text-zinc-500 tabular-nums">{b.removed}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <p className="mt-3 text-xs text-zinc-500">
        People with a platform role (super admin, tech team, executive) can open every business and
        are not counted here.
      </p>
    </>
  );
}
