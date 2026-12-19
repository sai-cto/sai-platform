import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { isPilotMode } from '@/core/demo/pilot';
import { fieldPortalBusiness } from '@/core/modules/config';
import { fieldBasePath } from '@/core/modules/portal';
import { currentUserId } from '@/server/session';
import { ClearAppCaches } from '../../../_components/pwa';
import { SignInOptions } from '../../../_components/sign-in-options';

export const metadata: Metadata = { title: 'Crew sign-in' };

/**
 * The crew's own sign-in page for a business's field portal. Each crew member signs in with
 * their own account (the same ways as the console; on the hosted site, SAI Microsoft 365) and
 * lands back in the crew app, not the console.
 */
export default async function FieldSignInPage({
  params,
  searchParams,
}: {
  params: Promise<{ business: string }>;
  searchParams: Promise<{ error?: string; mode?: string }>;
}) {
  const { business } = await params;
  const { error, mode } = await searchParams;
  const found = await fieldPortalBusiness(business);
  if (!found) notFound();
  const home = fieldBasePath(found.slug, mode === 'test' ? 'sandbox' : 'live');
  if (await currentUserId()) redirect(home);
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
      <ClearAppCaches />
      <div className="mb-6">
        <div className="text-xs font-semibold tracking-widest text-neutral-500 uppercase">{found.name}</div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Crew sign-in</h1>
        <p className="mt-1 text-sm text-neutral-600">Sign in with your own account to see the visits you are on.</p>
      </div>
      {error ? (
        <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          We could not sign you in. Ask a manager to check that you have an account.
        </p>
      ) : null}
      {isPilotMode() ? <p className="mb-3 text-sm text-neutral-600">Use your SAI Microsoft 365 account.</p> : null}
      <SignInOptions next={home} />
    </main>
  );
}
