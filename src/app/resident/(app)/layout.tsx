import { loadAccountPortal } from '@/core/accounts/account-portal';

export default async function ResidentAppLayout({ children }: { children: React.ReactNode }) {
  const { Shell } = await loadAccountPortal();
  return <Shell>{children}</Shell>;
}
