import type { Metadata } from 'next';
import { loadAccountPortal } from '@/core/accounts/account-portal';
import { fontClass } from './fonts';

// Every page belongs to one signed-in person: never shared, never in a search engine.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { title, owner, description } = await loadAccountPortal();
  return { title: { default: title, template: `%s · ${owner}` }, description, robots: { index: false, follow: false } };
}

export default function ResidentLayout({ children }: { children: React.ReactNode }) {
  return <div className={fontClass}>{children}</div>;
}
