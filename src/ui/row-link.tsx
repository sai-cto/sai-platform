'use client';

/**
 * A table row that opens its record when any part of it is clicked, not only the number link.
 * The number stays a real link (keyboard, screen readers, right-click "open in new tab"); this
 * only adds the click target. Clicks on links, buttons and form fields inside the row keep their
 * own behaviour, and selecting text does not navigate. Cmd/Ctrl-click or a middle click opens a
 * new tab, like a link.
 */
import { useRouter } from 'next/navigation';
import type { MouseEvent, ReactNode } from 'react';
import { cn } from './cn';

const INTERACTIVE = 'a, button, input, select, textarea, label, summary, [role="button"], [data-row-ignore]';
const MIDDLE_BUTTON = 1;

export function RowLink({ href, children, className, testId }: { href: string; children: ReactNode; className?: string; testId?: string }) {
  const router = useRouter();
  const open = (e: MouseEvent<HTMLTableRowElement>, newTab: boolean) => {
    // A dialog opened from this row sits elsewhere on the page, but React still sends its clicks here.
    if (!e.currentTarget.contains(e.target as Node)) return;
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
    if (window.getSelection()?.toString()) return;
    if (newTab) window.open(href, '_blank', 'noopener');
    else router.push(href);
  };
  return (
    <tr
      className={cn('cursor-pointer hover:bg-zinc-50', className)}
      data-href={href}
      data-testid={testId}
      onClick={(e) => open(e, e.metaKey || e.ctrlKey)}
      onAuxClick={(e) => {
        if (e.button === MIDDLE_BUTTON) open(e, true);
      }}
    >
      {children}
    </tr>
  );
}
