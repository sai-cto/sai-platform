/**
 * Runs before every request. Its jobs:
 *   0. On an old console address (CONSOLE_REDIRECT_FROM, src/core/console-address.ts): people
 *      are sent to the same page on the console's address (APP_URL).
 *   1. On the customer link address (CUSTOMER_LINK_URL, src/core/links/customer-host.ts): only
 *      customer link pages and their assets; the bare address goes to the business's website;
 *      everything else is "not found". The resident portal's address (RESIDENT_PORTAL_URL,
 *      src/core/accounts/portal-host.ts) works the same way: the portal and nothing else.
 *      A shop's address (SHOP_SITES, src/core/sites/shop-host.ts) shows that shop and nothing else.
 *   2. On the hosted demo site, the shared access password (DEMO_ACCESS_PASSWORD) is required
 *      before anything else — pages, customer links, sign-in. Off everywhere else (local
 *      development, tests): accessGateEnabled() is false there.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { portalHostDecision } from '@/core/accounts/portal-host';
import { consoleAddressDecision } from '@/core/console-address';
import { requestHost } from '@/core/demo/pilot';
import { ACCESS_COOKIE, accessCookieValid, accessGateEnabled, bypassesAccessGate } from '@/core/demo/demo';
import { shopHostDecision } from '@/core/sites/shop-host';
import { siteHostDecision } from '@/core/sites/site-host';
import { CUSTOMER_HOST_ROBOTS, customerHostDecision, customerLinkHost } from '@/core/links/customer-host';

const notFound = () => new NextResponse('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });

export function proxy(request: NextRequest) {
  const host = requestHost(request);
  const pathname = request.nextUrl.pathname;
  const shop = shopHostDecision(host, pathname);
  if (shop.action === 'not-found') return notFound();
  if (shop.action === 'rewrite') {
    const target = request.nextUrl.clone();
    target.pathname = shop.pathname;
    return NextResponse.rewrite(target);
  }
  // The customer site's address (CUSTOMER_SITE_URL, src/core/sites/site-host.ts): the site and
  // nothing else, and the site nowhere else.
  const site = siteHostDecision(host, pathname, request.nextUrl.search);
  if (site.action === 'redirect') return NextResponse.redirect(site.location, 308);
  if (site.action === 'rewrite') return NextResponse.rewrite(new URL(`${site.pathname}${request.nextUrl.search}`, request.url));
  if (site.action === 'not-found') return notFound();
  const moved = consoleAddressDecision({ host, method: request.method, pathname, search: request.nextUrl.search });
  if (moved.action === 'redirect') return NextResponse.redirect(moved.location, 307);
  if (pathname === '/robots.txt' && host.toLowerCase() === customerLinkHost()) {
    return new NextResponse(CUSTOMER_HOST_ROBOTS, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const portal = portalHostDecision(host, pathname);
  if (portal.action === 'redirect') return NextResponse.redirect(portal.location, 307);
  const decision = portal.action === 'pass' ? customerHostDecision(host, pathname) : portal;
  if (decision.action === 'redirect') return NextResponse.redirect(decision.location, 301);
  if (decision.action === 'not-found') return notFound();

  if (!accessGateEnabled() || bypassesAccessGate(pathname)) return NextResponse.next();
  if (accessCookieValid(request.cookies.get(ACCESS_COOKIE)?.value)) return NextResponse.next();
  const target = new URL('/access', request.url);
  target.searchParams.set('next', pathname + request.nextUrl.search);
  // Server actions and other non-GET requests are refused outright rather than redirected.
  if (request.method !== 'GET' && request.method !== 'HEAD') return new NextResponse('Access password required.', { status: 401 });
  return NextResponse.redirect(target);
}

export const config = {
  // Everything except Next's own static files.
  matcher: ['/((?!_next/static|_next/image).*)'],
};
