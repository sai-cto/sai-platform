/**
 * SHOPS: a business's public website where customers order, served by this app at its own address
 * (shop-host.ts). The module declares ModuleManifest.shopSite; its pages are whole documents, with
 * none of the console's layout or styles.
 *
 * A visitor is nobody to the console: no user id, role "customer_link", and exactly the permissions
 * the module declared. The business is chosen by the address, never by the browser. Orders are saved
 * in TEST MODE only: the checkout takes no money yet, so it must never make live orders.
 */
import { eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { businessModules, businesses } from '../db/schema';
import { NotFoundError } from '../errors';
import type { ShopSiteApp } from '../modules/contract';
import { getModule } from '../modules/registry';
import type { BusinessContext, Environment } from '../tenancy/context';
import { shopOrigins } from './shop-host';

export const SHOP_ENVIRONMENT: Environment = 'sandbox';

async function openShop(slug: string): Promise<{ app: ShopSiteApp; ctx: BusinessContext; origin: string }> {
  const origin = shopOrigins().get(slug);
  if (!origin) throw new NotFoundError();
  const [row] = await getDb()
    .select({ id: businesses.id, slug: businesses.slug, code: businesses.code, name: businesses.name, timeZone: businesses.timeZone, accentColor: businesses.accentColor, description: businesses.description, moduleKey: businessModules.moduleKey, enabled: businessModules.enabled })
    .from(businesses)
    .innerJoin(businessModules, eq(businessModules.businessId, businesses.id))
    .where(eq(businesses.slug, slug))
    .limit(1);
  const site = row?.enabled ? getModule(row.moduleKey)?.shopSite : undefined;
  if (!row || !site) throw new NotFoundError();
  const { enabled: _enabled, ...business } = row;
  void _enabled;
  const ctx: BusinessContext = {
    kind: 'business',
    actor: { id: null, name: 'Website', email: '', platformRole: null },
    role: 'customer_link',
    business,
    environment: SHOP_ENVIRONMENT,
    permissions: new Set(site.permissions),
  };
  return { app: await site.load(), ctx, origin };
}

/** The shop's answer to one request. A shop that is not set up does not exist. */
export async function handleShopRequest(request: Request, slug: string, path: string[]): Promise<Response> {
  try {
    const { app, ctx, origin } = await openShop(slug);
    return await app.handle(request, path, { ctx, origin });
  } catch (error) {
    if (error instanceof NotFoundError) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    throw error;
  }
}
