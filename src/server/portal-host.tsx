/**
 * Renders a page of a module's portal. All three portal types (staff, customer, field) go
 * through here, so they share one login, one context and one data layer.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import type { PortalDef, PortalPageProps } from '@/core/modules/contract';
import { matchRoute } from '@/core/modules/portal';
import type { BusinessContext } from '@/core/tenancy/context';
import { getModule } from '@/core/modules/registry';
import { AppSectionsNav } from '@/ui/section-nav';
import { staffSectionLinks, visibleNav } from './app-sections';
import { FeedbackButton } from '@/ui/feedback-button';
import { sendFeedbackAction } from './feedback-actions';
import { guarded } from './session';

export async function PortalHost({
  ctx,
  portal,
  segments,
  searchParams,
  basePath,
  linkToken,
}: {
  ctx: BusinessContext;
  portal: PortalDef;
  segments: string[];
  searchParams: Record<string, string | string[] | undefined>;
  basePath: string;
  linkToken?: string;
}) {
  const match = matchRoute(portal, segments);
  if (!match || !ctx.permissions.has(match.route.permission)) notFound();
  const Page = match.route.component;
  const flatSearch: PortalPageProps['searchParams'] = Object.fromEntries(
    Object.entries(searchParams).map(([key, value]) => [
      key,
      Array.isArray(value) ? value[0] : value,
    ]),
  );
  const current = segments.join('/');
  const nav = visibleNav(ctx, portal);
  // The staff app's bar also carries Data and Activity log for an adminInApp module.
  const isStaff = !ctx.link && ctx.business.moduleKey !== null && getModule(ctx.business.moduleKey)?.portals.staff === portal;

  // Module pages are async server components, i.e. plain async functions. Calling the page
  // here (instead of leaving it for React to render later) means a page that finds nothing,
  // or is refused by the core, becomes a normal "not found" instead of a server error.
  const props: PortalPageProps = { ctx, params: match.params, searchParams: flatSearch, basePath, linkToken };
  const content = await guarded(async () =>
    (Page as (p: PortalPageProps) => ReactNode | Promise<ReactNode>)(props),
  );

  // Which nav item is "here": the one whose path starts the current path. A page that belongs
  // to no item (for example a detail page) lights up the portal's home item.
  const matches = (item: { path: string }) =>
    item.path !== '' && (current === item.path || current.startsWith(`${item.path}/`));
  const activePath = nav.find(matches)?.path ?? '';
  const section = nav.find((item) => item.path === activePath);
  // Where you are, always: Business › Section › this page (the page only when it is deeper).
  const crumbs: { label: string; href?: string }[] = [
    { label: ctx.business.name, href: basePath },
    ...(section && section.path !== '' ? [{ label: section.label, href: `${basePath}/${section.path}` }] : []),
    ...(current !== activePath ? [{ label: match.route.title }] : []),
  ];

  return (
    // Room at the bottom for the floating "Send feedback" button, so it never covers a button.
    <div className="pb-20 print:pb-0">
      {crumbs.length > 1 ? (
        <nav aria-label="Breadcrumb" data-testid="breadcrumbs" className="mb-2 text-xs text-zinc-500 print:hidden">
          <ol className="flex flex-wrap items-center gap-1">
            {crumbs.map((c, i) => (
              // On a phone the business name is already in the top bar: the trail starts at the section.
              <li key={`${c.label}-${i}`} className={`items-center gap-1 ${i === 0 ? 'hidden sm:flex' : 'flex'}`}>
                {i > 0 ? <span aria-hidden="true" className={i === 1 ? 'hidden sm:inline' : undefined}>›</span> : null}
                {c.href && i < crumbs.length - 1 ? (
                  <Link href={c.href} className="inline-flex min-h-11 items-center hover:text-zinc-900 hover:underline sm:min-h-0">
                    {c.label}
                  </Link>
                ) : (
                  <span aria-current="page" className="text-zinc-700">
                    {c.label}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
      <AppSectionsNav
        links={
          isStaff
            ? staffSectionLinks(ctx, { path: activePath })
            : nav.map((item) => ({ label: item.label, href: item.path ? `${basePath}/${item.path}` : basePath, active: item.path === activePath }))
        }
      />
      {content}
      {ctx.permissions.has('business.feedback.send') && !ctx.link ? (
        <FeedbackButton action={sendFeedbackAction.bind(null, ctx.business.slug, ctx.environment)} />
      ) : null}
    </div>
  );
}
