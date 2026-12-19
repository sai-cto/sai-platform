/**
 * THE CUSTOMER SITE'S ADDRESS. On that host every path belongs to the site (/site/… inside the app)
 * and nothing of the console is there; on every other host /site/… is "not found", so customers'
 * sessions never share an address with staff's.
 *
 *   CUSTOMER_SITE_URL    the site's address, e.g. "https://www.example.com". Empty = no site.
 *   CUSTOMER_SITE_ALSO   other addresses that send people there, comma-separated hosts (the bare
 *                        domain, an earlier address)
 */
export type SiteDecision = { action: 'pass' } | { action: 'not-found' } | { action: 'redirect'; location: string } | { action: 'rewrite'; pathname: string };

const INTERNAL = /^\/site(\/.*)?$/;

export function siteHost(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    return env.CUSTOMER_SITE_URL ? new URL(env.CUSTOMER_SITE_URL).host.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Everything under this folder of public/ is the site's own images, styles and scripts. */
const ASSETS = /^\/[a-z]+\/site\/[\w./-]+$/;

export function siteHostDecision(host: string, pathname: string, search: string, env: NodeJS.ProcessEnv = process.env): SiteDecision {
  const site = siteHost(env);
  const asked = host.toLowerCase();
  if (!site) return INTERNAL.test(pathname) ? { action: 'not-found' } : { action: 'pass' };
  if (asked === site) {
    if (ASSETS.test(pathname) && !pathname.includes('..')) return { action: 'pass' };
    return { action: 'rewrite', pathname: `/site${pathname === '/' ? '' : pathname}` };
  }
  const also = (env.CUSTOMER_SITE_ALSO ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (also.includes(asked)) return { action: 'redirect', location: `${env.CUSTOMER_SITE_URL!.replace(/\/$/, '')}${pathname}${search}` };
  return INTERNAL.test(pathname) ? { action: 'not-found' } : { action: 'pass' };
}
