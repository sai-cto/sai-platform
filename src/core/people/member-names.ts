import { and, asc, eq, inArray } from 'drizzle-orm';
import { getDb } from '../db/client';
import { membershipPermissions, memberships, users } from '../db/schema';
import { resolveBusinessPermissions } from '../rbac/permissions';
import type { BusinessRole } from '../rbac/roles';
import type { BusinessContext } from '../tenancy/context';

/**
 * The names of the business's active people, for pickers such as "Sent by" / "Assigned to" on a
 * record (managers' feedback round 2). Its own file so modules can import it without the
 * membership services (which import the module registry). Names only (no emails, roles or access): any member of the
 * business may see who their coworkers are.
 */
export async function activeMemberNames(ctx: BusinessContext): Promise<string[]> {
  const rows = await getDb()
    .select({ name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.businessId, ctx.business.id), eq(memberships.isActive, true)))
    .orderBy(asc(users.name));
  return rows.map((r) => r.name);
}

/**
 * The business's active people with their account ids, for pickers that store who was chosen
 * (e.g. the crew sent on a visit). Names and ids only, like activeMemberNames. `only` narrows it
 * to a role and/or to people who hold a permission here (role defaults plus their grants).
 */
export async function activeMembers(
  ctx: BusinessContext,
  only: { role?: BusinessRole; permission?: string } = {},
): Promise<{ userId: string; name: string }[]> {
  const db = getDb();
  const rows = await db
    .select({ membershipId: memberships.id, role: memberships.role, userId: users.id, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.businessId, ctx.business.id), eq(memberships.isActive, true), eq(users.isActive, true), only.role ? eq(memberships.role, only.role) : undefined))
    .orderBy(asc(users.name));
  if (!only.permission || rows.length === 0) return rows.map(({ userId, name }) => ({ userId, name }));
  const grants = await db
    .select({ membershipId: membershipPermissions.membershipId, key: membershipPermissions.permissionKey })
    .from(membershipPermissions)
    .where(inArray(membershipPermissions.membershipId, rows.map((r) => r.membershipId)));
  const permission = only.permission;
  return rows
    .filter((r) =>
      resolveBusinessPermissions({
        platformRole: null,
        membershipRole: r.role,
        grants: grants.filter((g) => g.membershipId === r.membershipId).map((g) => g.key),
        moduleKey: ctx.business.moduleKey,
      })?.permissions.has(permission),
    )
    .map(({ userId, name }) => ({ userId, name }));
}
