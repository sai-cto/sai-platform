import type { Metadata } from 'next';
import { loadAccountPortal } from '@/core/accounts/account-portal';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { SignIn } = await loadAccountPortal();
  const query = Object.fromEntries(Object.entries(await searchParams).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]));
  return <SignIn query={query} />;
}
