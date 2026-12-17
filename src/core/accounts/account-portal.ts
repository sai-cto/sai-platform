/**
 * ACCOUNT PORTALS: pages for a business's own customers who sign in with an account the MODULE keeps
 * (residents of Real Estate), not with a console account. See docs/real-estate/TENANT_PORTAL.md.
 *
 * The person behind the request is nobody to the console: no user id, role "customer_link" (the
 * platform's "someone without a console account" role), and exactly the permissions the module
 * declared (ModuleManifest.accountPortal). Which records they may open is the module's job: its
 * portal code must narrow every query to the signed-in account.
 *
 * The business (the one running the module) and the environment are chosen by the server, never by
 * the browser.
 */
import { asc, eq } from 'drizzle-orm';
import { logActivity } from '../audit/log';
import { getDb } from '../db/client';
import { businessModules, businesses } from '../db/schema';
import { txOf, type Scope } from '../db/scope';
import { NotFoundError } from '../errors';
import type { AccountPortalApp } from '../modules/contract';
import { getModule, getModules } from '../modules/registry';
import type { BusinessContext, Environment } from '../tenancy/context';

/** The portal's pages (one module runs one). */
export async function loadAccountPortal(): Promise<AccountPortalApp> {
  const portal = getModules().find((m) => m.accountPortal)?.accountPortal;
  if (!portal) throw new NotFoundError();
  return portal.load();
}

export async function accountPortalContext(moduleKey: string, environment: Environment, actorName: string): Promise<BusinessContext> {
  const [row] = await getDb()
    .select({
      id: businesses.id,
      slug: businesses.slug,
      code: businesses.code,
      name: businesses.name,
      timeZone: businesses.timeZone,
      accentColor: businesses.accentColor,
      description: businesses.description,
      moduleKey: businessModules.moduleKey,
      enabled: businessModules.enabled,
    })
    .from(businesses)
    .innerJoin(businessModules, eq(businessModules.businessId, businesses.id))
    .where(eq(businessModules.moduleKey, moduleKey))
    .orderBy(asc(businesses.createdAt))
    .limit(1);
  const portal = row?.enabled ? getModule(row.moduleKey)?.accountPortal : undefined;
  if (!row || !portal) throw new NotFoundError();
  return {
    kind: 'business',
    actor: { id: null, name: actorName, email: '', platformRole: null },
    role: 'customer_link',
    business: {
      id: row.id,
      slug: row.slug,
      code: row.code,
      name: row.name,
      timeZone: row.timeZone,
      accentColor: row.accentColor,
      description: row.description,
      moduleKey: row.moduleKey,
    },
    environment,
    permissions: new Set(portal.permissions),
  };
}

/** The same context under the name of the person who signed in (shown in the activity log). */
export function asPortalPerson(ctx: BusinessContext, name: string): BusinessContext {
  return { ...ctx, actor: { ...ctx.actor, name } };
}

/** Logs a portal sign-in, a refused one, or a sign-out, in the business's own activity log. */
export async function logPortalSignIn(
  s: Scope,
  entry: { action: 'login' | 'login_failed' | 'logout'; accountId: string | null; summary: string },
): Promise<void> {
  await logActivity(txOf(s), s.ctx, { action: entry.action, entityType: 'portal_account', entityId: entry.accountId, summary: entry.summary });
}
