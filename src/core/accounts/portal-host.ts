/**
 * THE RESIDENT PORTAL'S ADDRESS (RESIDENT_PORTAL_URL, e.g. "https://portal.example.com"): its own
 * address that serves the portal and nothing else. On that host the bare address opens the portal,
 * and the console, staff sign-in and APIs are "not found". The console's own address sends the
 * portal's pages there, so what residents upload never shares an address with staff's sessions.
 */
import type { HostDecision } from '@/core/links/customer-host';

const PORTAL = '/resident';
const PORTAL_PAGE = /^\/resident(\/.*)?$/;
const PAGES = [PORTAL_PAGE, /^\/_next\/static\//, /^\/_next\/image$/, /^\/favicon\.ico$/, /^\/icon\.svg$/];

export function portalHost(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    return env.RESIDENT_PORTAL_URL ? new URL(env.RESIDENT_PORTAL_URL).host.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** What to do with a request for `pathname` that arrived for `host`. */
export function portalHostDecision(host: string, pathname: string, env: NodeJS.ProcessEnv = process.env): HostDecision {
  const portal = portalHost(env);
  // The same host as the console (local development): nothing to separate.
  const console = hostOf(env.APP_URL);
  if (!portal || portal === console) return { action: 'pass' };
  if (host.toLowerCase() === console && PORTAL_PAGE.test(pathname)) return { action: 'redirect', location: `${env.RESIDENT_PORTAL_URL!.replace(/\/$/, '')}${pathname}` };
  if (host.toLowerCase() !== portal) return { action: 'pass' };
  if (pathname === '/' || pathname === '') return { action: 'redirect', location: `${env.RESIDENT_PORTAL_URL!.replace(/\/$/, '')}${PORTAL}` };
  return PAGES.some((page) => page.test(pathname)) ? { action: 'pass' } : { action: 'not-found' };
}

function hostOf(url: string | undefined): string | null {
  try {
    return url ? new URL(url).host.toLowerCase() : null;
  } catch {
    return null;
  }
}
