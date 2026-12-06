'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { applyTheme, readSaved } from '@/ui/theme-toggle';

/**
 * Keeps the light / dark choice on <html> after React redraws the whole page in the browser (a
 * "page not found" inside the console does, and it drops what public/theme-init.js set).
 */
export function ThemeSync() {
  const pathname = usePathname();
  useEffect(() => {
    applyTheme(readSaved());
  }, [pathname]);
  return null;
}
