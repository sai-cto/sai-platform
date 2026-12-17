import type { Metadata } from 'next';
import { loadAccountPortal } from '@/core/accounts/account-portal';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage() {
  const { SignIn } = await loadAccountPortal();
  return <SignIn />;
}
