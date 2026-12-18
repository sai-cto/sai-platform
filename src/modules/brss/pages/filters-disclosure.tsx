'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * The fold-away part of a list's filters. It is open when the page arrives (so a wide screen
 * always shows the filters) and folds itself on a phone when no filter is set, so the list
 * starts near the top. The person can open or close it at any time.
 */
export function FiltersDisclosure({ active, children }: { active: number; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (ref.current && active === 0 && window.matchMedia('(max-width: 639px)').matches) ref.current.open = false;
  }, [active]);
  return (
    <details ref={ref} open className="group mt-2 sm:mt-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-medium text-zinc-700 sm:hidden">
        <span className="transition-transform group-open:rotate-90" aria-hidden>
          ›
        </span>{' '}
        Filters{active > 0 ? ` (${active})` : ''}
      </summary>
      {children}
    </details>
  );
}
