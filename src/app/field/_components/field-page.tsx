import Link from 'next/link';
import { fieldBasePath } from '@/core/modules/portal';
import { getModule } from '@/core/modules/registry';
import type { Environment } from '@/core/tenancy/context';
import { fieldLogoutAction } from '@/server/auth-actions';
import { PortalHost } from '@/server/portal-host';
import { ActingAsBar } from '../../_components/acting-as-bar';
import { requireFieldPortalContext } from '@/server/session';

/**
 * A page of a business's field (crew) portal: a phone-first frame of its own (no console
 * sidebar), with who is signed in, test mode when it is on, and Sign out. While a super admin acts as
 * someone, the acting bar is on top, with Stop.
 */
export async function FieldPage({
  slug,
  environment,
  path,
  searchParams,
}: {
  slug: string;
  environment: Environment;
  path: string[];
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const ctx = await requireFieldPortalContext(slug, environment);
  const portal = getModule(ctx.business.moduleKey ?? '')!.portals.field!;
  const test = ctx.environment === 'sandbox';
  const acting = ctx.actor.actingBy;
  return (
    <div className="min-h-screen bg-zinc-50">
      {acting ? <ActingAsBar by={acting.name} as={ctx.actor.name} role="crew" /> : null}
      <header className="border-b border-zinc-200 bg-white" data-testid="field-header">
        {test ? (
          <div
            className="bg-amber-100 px-4 py-1 text-center text-xs font-semibold text-amber-900"
            data-testid="field-test-mode"
          >
            Test mode: practice data, nothing here is real
          </div>
        ) : null}
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-2">
          <Link href={fieldBasePath(ctx.business.slug, ctx.environment)} className="min-w-0">
            <span className="block truncate text-sm font-semibold text-zinc-900">
              {ctx.business.name}
            </span>
            <span className="block truncate text-xs text-zinc-500">Crew · {ctx.actor.name}</span>
          </Link>
          <form action={fieldLogoutAction.bind(null, ctx.business.slug)}>
            <button
              type="submit"
              className="inline-flex min-h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium hover:bg-zinc-50"
              data-testid="field-sign-out"
            >
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-4">
        <PortalHost
          ctx={ctx}
          portal={portal}
          segments={path}
          searchParams={searchParams}
          basePath={fieldBasePath(ctx.business.slug, ctx.environment)}
        />
        {test || ctx.permissions.has('business.sandbox.use') ? (
          <p className="mt-6 text-center text-xs text-zinc-500">
            <Link
              href={fieldBasePath(ctx.business.slug, test ? 'live' : 'sandbox')}
              className="inline-flex min-h-11 items-center underline"
              data-testid="field-switch-mode"
            >
              {test ? 'Back to real work' : 'Try it in test mode'}
            </Link>
          </p>
        ) : null}
      </main>
    </div>
  );
}
