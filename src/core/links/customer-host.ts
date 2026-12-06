/**
 * THE CUSTOMER LINK ADDRESS (CUSTOMER_LINK_URL, e.g. "https://pay.example.com"): a separate,
 * branded address that serves customer links and nothing else. On that host:
 *   - the short link pages ("/e/…", "/i/…"), their files, and the assets those pages load are served;
 *   - the bare address ("/") redirects to the business's website (CUSTOMER_LINK_HOME_URL);
 *   - everything else (the console, sign-in, APIs, old long links) is "not found".
 * Any other host (the console's own address) is not affected.
 */
import { SHORT_LINK_KINDS } from './allowed';

export type HostDecision = { action: 'pass' } | { action: 'not-found' } | { action: 'redirect'; location: string };

const ASSETS = [/^\/_next\/static\//, /^\/_next\/image$/, /^\/favicon\.ico$/, /^\/icon\.svg$/];
const LINK_PAGE = new RegExp(`^/(${SHORT_LINK_KINDS.join('|')})/[^/]+(/.*)?$`);

/** The customer link host ("pay.example.com"), or null when CUSTOMER_LINK_URL is not set or not valid. */
export function customerLinkHost(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = env.CUSTOMER_LINK_URL;
  if (!url) return null;
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/** What to do with a request for `pathname` that arrived for `host`. */
export function customerHostDecision(host: string, pathname: string, env: NodeJS.ProcessEnv = process.env): HostDecision {
  const linkHost = customerLinkHost(env);
  if (!linkHost || host.toLowerCase() !== linkHost) return { action: 'pass' };
  if (pathname === '/' || pathname === '') {
    const home = env.CUSTOMER_LINK_HOME_URL;
    return home && /^https:\/\//.test(home) ? { action: 'redirect', location: home } : { action: 'not-found' };
  }
  if (LINK_PAGE.test(pathname) || ASSETS.some((pattern) => pattern.test(pathname))) return { action: 'pass' };
  return { action: 'not-found' };
}

/** robots.txt for the customer link host: nothing there is for search engines. */
export const CUSTOMER_HOST_ROBOTS = 'User-agent: *\nDisallow: /\n';
