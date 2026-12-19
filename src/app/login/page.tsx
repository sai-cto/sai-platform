import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { isDemoMode } from '@/core/demo/demo';
import { isPilotMode } from '@/core/demo/pilot';
import { currentUserId } from '@/server/session';
import { ClearAppCaches } from '../_components/pwa';
import { SignInOptions } from '../_components/sign-in-options';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (await currentUserId()) redirect('/console');
  const { error } = await searchParams;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
      {/* Whoever used this device before is signed out: the app's caches go too (docs/pwa.md). */}
      <ClearAppCaches />
      <div className="mb-6">
        <div className="text-xs font-semibold tracking-widest text-neutral-500 uppercase">
          Student Agencies Inc.
        </div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">SAI Console</h1>
      </div>

      {error ? (
        <p
          role="alert"
          className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {isDemoMode()
            ? 'Wrong email or password.'
            : 'We could not sign you in. Ask the tech team to check that you have an account.'}
        </p>
      ) : null}

      {isPilotMode() ? (
        <p className="mb-3 text-sm text-neutral-600">Sign in with your SAI Microsoft 365 account. Ask your manager or the tech team if you don&apos;t have access yet.</p>
      ) : null}
      <SignInOptions />
    </main>
  );
}
