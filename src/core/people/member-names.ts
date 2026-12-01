import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { memberships, users } from '../db/schema';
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
