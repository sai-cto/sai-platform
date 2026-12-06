/**
 * The page behind a customer link, long ("/l/<token>") or short ("/e/1042-k7Qp9xRm2a"): the
 * module's customer portal for the one record the link names. Anything wrong with the link is
 * "not found" (the friendly link-not-found page).
 */
import { notFound } from 'next/navigation';
import { getModule } from '@/core/modules/registry';
import { PortalHost } from './portal-host';
import { isStaffPreview, requireLinkContext } from './session';

export async function CustomerLinkView({
  token,
  basePath,
  path,
  query,
}: {
  token: string;
  basePath: string;
  path: string[];
  query: Record<string, string | string[] | undefined>;
}) {
  const ctx = await requireLinkContext(token);
  const portal = ctx.business.moduleKey ? getModule(ctx.business.moduleKey)?.portals.customer : undefined;
  if (!portal) notFound();
  // "?preview=1" from the console: nothing is recorded and the buttons are off (staff only).
  const preview = query.preview === '1' && (await isStaffPreview(ctx));
  return (
    <main className="mx-auto max-w-3xl px-3 py-5 sm:px-4 sm:py-6">
      {preview ? (
        <p className="mb-4 rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-900" data-testid="staff-preview">
          Preview: this is what the customer sees. Nothing here is recorded and the buttons are off.
        </p>
      ) : null}
      {ctx.environment === 'sandbox' ? (
        <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Test link: this is fake data in test mode. Nothing here is real.
        </p>
      ) : null}
      <PortalHost
        ctx={ctx}
        portal={portal}
        segments={path}
        searchParams={{ ...query, preview: preview ? '1' : undefined }}
        basePath={basePath}
        linkToken={token}
      />
    </main>
  );
}

/** "?a=1&b=2" from a page's search params (for redirects that keep them). */
export function queryString(query: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, v);
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}
