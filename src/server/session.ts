/**
 * Glue between Next.js requests and the core. Every page and server action gets its
 * context from here; the context is rebuilt from the database on every request.
 */
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { findSessionPrincipal, type Principal } from '@/core/auth/acting-as';
import { SESSION_COOKIE } from '@/core/auth/session';
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '@/core/errors';
import { buildLinkContext } from '@/core/links/links';
import { isPortalAvailable } from '@/core/modules/config';
import { getModule } from '@/core/modules/registry';
import {
  buildBusinessContext,
  buildPlatformContext,
  type BusinessContext,
  type Environment,
  type PlatformContext,
} from '@/core/tenancy/context';

/** Who this request is for (a super admin may be acting as someone), or null when signed out. */
export async function currentPrincipal(): Promise<Principal | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return findSessionPrincipal(token);
}

/** The id of the person whose view this is (the acted-as person while a super admin acts). */
export async function currentUserId(): Promise<string | null> {
  return (await currentPrincipal())?.userId ?? null;
}

/** The signed-in principal, or a redirect to the login page. */
export async function requirePrincipal(): Promise<Principal> {
  const principal = await currentPrincipal();
  if (!principal) redirect('/login');
  return principal;
}

export async function requirePlatformContext(): Promise<PlatformContext> {
  const principal = await requirePrincipal();
  try {
    return await buildPlatformContext(principal);
  } catch (error) {
    if (error instanceof UnauthenticatedError) redirect('/login');
    throw error;
  }
}

export function parseMode(mode: string): Environment {
  if (mode !== 'live' && mode !== 'sandbox') notFound();
  return mode;
}

/**
 * The context for one business. A business the user cannot open — or cannot open in this
 * mode — is a plain "not found": the page gives no hint that it exists.
 */
export async function requireBusinessContext(
  slug: string,
  environment: Environment = 'live',
): Promise<BusinessContext> {
  const principal = await requirePrincipal();
  try {
    return await buildBusinessContext(principal, slug, environment);
  } catch (error) {
    if (error instanceof UnauthenticatedError) redirect('/login');
    if (error instanceof NotFoundError || error instanceof ForbiddenError) notFound();
    throw error;
  }
}

/**
 * The context for a server action of a module's STAFF PORTAL. It is requireBusinessContext()
 * plus the two checks the App tab makes before it shows a page: the person may open the staff
 * portal, and the portal is switched on for this business. So switching a portal off in
 * Settings stops its buttons and forms as well as hiding its screens.
 */
export async function requireStaffPortalContext(
  slug: string,
  environment: Environment = 'live',
): Promise<BusinessContext> {
  const ctx = await requireBusinessContext(slug, environment);
  if (!ctx.permissions.has('business.app.use')) notFound();
  if (!(await isPortalAvailable(ctx.business.id, 'staff'))) notFound();
  return ctx;
}

/**
 * The context for a page or server action of a module's FIELD (crew) portal, /field/<business>.
 * Signed out: to that portal's own sign-in page, which brings the person back. A business
 * without a field portal, or with it switched off in Settings, is a plain "not found". What the
 * person may see and do is then decided by the route's permission and the module's services.
 */
export async function requireFieldPortalContext(
  slug: string,
  environment: Environment = 'live',
): Promise<BusinessContext> {
  const principal = await currentPrincipal();
  if (!principal) redirect(`/field/${encodeURIComponent(slug)}/sign-in${environment === 'sandbox' ? '?mode=test' : ''}`);
  let ctx: BusinessContext;
  try {
    ctx = await buildBusinessContext(principal, slug, environment);
  } catch (error) {
    if (error instanceof UnauthenticatedError) redirect(`/field/${encodeURIComponent(slug)}/sign-in`);
    if (error instanceof NotFoundError || error instanceof ForbiddenError) notFound();
    throw error;
  }
  const mod = ctx.business.moduleKey ? getModule(ctx.business.moduleKey) : undefined;
  if (!mod?.portals.field || !(await isPortalAvailable(ctx.business.id, 'field'))) notFound();
  return ctx;
}

/**
 * The context for someone holding a customer link (src/core/links): no account, no cookie.
 * A tampered, expired or switched-off link is a plain "not found". Customer-link pages and
 * their server actions get their context ONLY from here, from the token in the URL.
 */
export async function requireLinkContext(token: string): Promise<BusinessContext> {
  try {
    return await buildLinkContext(token);
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) notFound();
    throw error;
  }
}

/** Runs page code and turns "not found" / "forbidden" from the core into a 404 page. */
/**
 * Staff preview of a customer link (the console's "Preview on phone"): true only when the person
 * opening the link is signed in to the console and may use the staff app of the link's business,
 * in the same mode. A customer adding "?preview=1" gets the normal page.
 */
export async function isStaffPreview(link: BusinessContext): Promise<boolean> {
  const principal = await currentPrincipal();
  if (!principal) return false;
  try {
    const staff = await buildBusinessContext(principal, link.business.slug, link.environment);
    return staff.permissions.has('business.app.use');
  } catch {
    return false;
  }
}

export async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) notFound();
    throw error;
  }
}

/** A query-string value as a single string. `?q=a&q=b` gives the first; a missing one gives ''. */
export function one(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/** A page number from the query string: a whole number from 1 to 100,000. */
export function pageNumber(value: string | string[] | undefined): number {
  const n = Number.parseInt(one(value), 10);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, 100_000) : 1;
}
