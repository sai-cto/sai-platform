/**
 * THE SHOPS' ADDRESSES: public websites where customers order from a business (its module declares
 * ModuleManifest.shopSite). Each has an address of its own. On that address every path belongs to
 * the shop (/shop-site/<business>/… inside the app) and nothing of the console is there; on every
 * other address /shop-site/… is "not found".
 *
 *   SHOP_SITES   "one=https://one.example.com,two=https://two.example.com" (business slug = address). Empty = no shops.
 */
export type ShopDecision = { action: 'pass' } | { action: 'not-found' } | { action: 'rewrite'; pathname: string };

const INTERNAL = /^\/shop-site(\/.*)?$/;
/** A shop's own pictures, styles and scripts, in public/shop/<business>/. */
const ASSETS = /^\/shop\/[a-z]+\/[\w./-]+$/;

/** Business slug → the shop's origin ("https://host"). Entries that are not an address are left out. */
export function shopOrigins(env: NodeJS.ProcessEnv = process.env): Map<string, string> {
  const entries = (env.SHOP_SITES ?? '').split(',').map((entry) => entry.trim().split('='));
  return new Map(
    entries.flatMap(([slug, address]): [string, string][] => {
      if (!/^[a-z]+$/.test(slug) || !address) return [];
      try {
        return [[slug, new URL(address).origin.toLowerCase()]];
      } catch {
        return [];
      }
    }),
  );
}

export function shopHostDecision(host: string, pathname: string, env: NodeJS.ProcessEnv = process.env): ShopDecision {
  const asked = host.toLowerCase();
  const shop = [...shopOrigins(env)].find(([, origin]) => new URL(origin).host === asked)?.[0];
  if (!shop) return INTERNAL.test(pathname) ? { action: 'not-found' } : { action: 'pass' };
  if (ASSETS.test(pathname) && !pathname.includes('..')) return { action: 'pass' };
  return { action: 'rewrite', pathname: `/shop-site/${shop}${pathname === '/' ? '' : pathname}` };
}
