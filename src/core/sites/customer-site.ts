/**
 * CUSTOMER SITES: a business's own public website, with its customers' accounts, served by this
 * app at its own address (CUSTOMER_SITE_URL) and nowhere else. The module that runs it declares
 * ModuleManifest.customerSite; its pages write whole documents (no console layout or styles).
 *
 * The visitor is nobody to the console: no user id, role "customer_link", and exactly the
 * permissions the module declared. Which records a signed-in customer may open is the module's job:
 * every query must be narrowed to that customer. The business and the environment are chosen by the
 * server, never by the browser.
 */
import { asc, eq } from 'drizzle-orm';
import { logActivity } from '../audit/log';
import { getDb } from '../db/client';
import { businessModules, businesses } from '../db/schema';
import { txOf, type Scope } from '../db/scope';
import { NotFoundError } from '../errors';
import type { CustomerSiteApp } from '../modules/contract';
import { getModule, getModules } from '../modules/registry';
import type { BusinessContext, Environment } from '../tenancy/context';

/** The site's request handler (one module runs one). */
export async function loadCustomerSite(): Promise<CustomerSiteApp> {
  const site = getModules().find((m) => m.customerSite)?.customerSite;
  if (!site) throw new NotFoundError();
  return site.load();
}

export async function customerSiteContext(moduleKey: string, environment: Environment, actorName: string): Promise<BusinessContext> {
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
  const site = row?.enabled ? getModule(row.moduleKey)?.customerSite : undefined;
  if (!row || !site) throw new NotFoundError();
  const { id, slug, code, name, timeZone, accentColor, description } = row;
  return {
    kind: 'business',
    actor: { id: null, name: actorName, email: '', platformRole: null },
    role: 'customer_link',
    business: { id, slug, code, name, timeZone, accentColor, description, moduleKey: row.moduleKey },
    environment,
    permissions: new Set(site.permissions),
  };
}

/** The same context under the signed-in customer's name (shown in the activity log). */
export function asSiteCustomer(ctx: BusinessContext, name: string): BusinessContext {
  return { ...ctx, actor: { ...ctx.actor, name } };
}

/** Logs a customer's sign-in, a refused one, or a sign-out, in the business's own activity log. */
export async function logSiteSignIn(s: Scope, entry: { action: 'login' | 'login_failed' | 'logout'; accountId: string | null; summary: string }): Promise<void> {
  await logActivity(txOf(s), s.ctx, { action: entry.action, entityType: 'site_account', entityId: entry.accountId, summary: entry.summary });
}
