/**
 * Platform → Users and roles → By business: each business with a count of its people, so the
 * tech team can open one and manage who has access there (docs/DECISIONS.md PEOPLE-1). Read-only; the
 * changes themselves go through the membership services with that business's context.
 */
import { asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import {
  businessModules,
  businesses,
  membershipPermissions,
  memberships,
  users,
} from '../db/schema';
import { authorize } from '../rbac/permissions';
import type { PlatformContext } from '../tenancy/context';
import { fieldAppPermission, memberHolds } from './memberships';

export type BusinessPeopleSummary = {
  id: string;
  slug: string;
  code: string;
  name: string;
  admins: number;
  staff: number;
  /** Staff who can use the business's crew app; null when the business has no crew app. */
  crew: number | null;
  removed: number;
};

export async function peopleByBusiness(ctx: PlatformContext): Promise<BusinessPeopleSummary[]> {
  authorize(ctx, 'platform.users.read');
  const db = getDb();
  const all = await db
    .select({
      id: businesses.id,
      slug: businesses.slug,
      code: businesses.code,
      name: businesses.name,
      moduleKey: businessModules.moduleKey,
    })
    .from(businesses)
    .leftJoin(businessModules, eq(businessModules.businessId, businesses.id))
    .orderBy(asc(businesses.sortOrder));
  const rows = await db
    .select({
      membershipId: memberships.id,
      businessId: memberships.businessId,
      role: memberships.role,
      isActive: memberships.isActive,
      userActive: users.isActive,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId));
  const grants = await db
    .select({
      membershipId: membershipPermissions.membershipId,
      key: membershipPermissions.permissionKey,
    })
    .from(membershipPermissions);

  return all.map((b) => {
    const mine = rows.filter((r) => r.businessId === b.id);
    const active = mine.filter((r) => r.isActive);
    const crewPermission = fieldAppPermission(b.moduleKey);
    const staff = active.filter((r) => r.role === 'business_staff');
    return {
      id: b.id,
      slug: b.slug,
      code: b.code,
      name: b.name,
      admins: active.filter((r) => r.role === 'business_admin').length,
      staff: staff.length,
      crew: crewPermission
        ? staff.filter(
            (r) =>
              r.userActive &&
              memberHolds(
                {
                  role: r.role,
                  grants: grants.filter((g) => g.membershipId === r.membershipId).map((g) => g.key),
                },
                b.moduleKey,
                crewPermission,
              ),
          ).length
        : null,
      removed: mine.length - active.length,
    };
  });
}
