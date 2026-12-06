'use client';

/** The pilot bar for staff. Customers opening a link (/l/…) don't see it: it is about our setup. */
import { usePathname } from 'next/navigation';

export function PilotBanner({ text }: { text: string }) {
  const pathname = usePathname();
  if (pathname && /^\/(l|e|i)\//.test(pathname)) return null;
  return (
    <div
      role="note"
      data-testid="pilot-banner"
      className="sticky top-[var(--safe-top)] z-[60] bg-sky-700 px-3 py-1 text-center text-xs font-semibold tracking-wide text-white"
    >
      {text}
    </div>
  );
}
