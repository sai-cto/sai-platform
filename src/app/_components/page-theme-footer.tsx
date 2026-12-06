'use client';

import { usePathname } from 'next/navigation';
import { ThemeToggle } from '@/ui/theme-toggle';

/**
 * The light / dark choice at the foot of every page outside the console: sign-in, customer links,
 * the portal and the crew pages. The console has it in its sidebar instead.
 */
export function PageThemeFooter() {
  const pathname = usePathname();
  if (pathname === '/console' || pathname.startsWith('/console/')) return null;
  return (
    <footer className="flex justify-center px-4 pt-6 pb-[calc(1.5rem+var(--safe-bottom))] print:hidden">
      <ThemeToggle />
    </footer>
  );
}
