'use client';

/**
 * "Preview on phone": shows the customer's estimate or invoice page the way it looks on a phone,
 * inside a phone-sized frame, for a manager on a computer. The page opens in preview mode
 * ("?preview=1", staff only): opening it does not count as the customer viewing it, and the
 * SIGN and PAY buttons are off.
 */
import { useEffect, useState, useTransition } from 'react';
import type { ActionResult } from '@/ui/action-form';
import { Button } from '@/ui/button';

/** An everyday phone screen (iPhone 15/16), in CSS pixels. */
const PHONE = { width: 390, height: 844 } as const;

export function PhonePreviewButton({ action, label = 'Preview on phone' }: { action: () => Promise<ActionResult>; label?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!src) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSrc(null);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [src]);

  const open = () =>
    start(async () => {
      const result = await action();
      if (!result.ok || !result.message) {
        setError(result.message ?? 'Could not open the preview.');
        return;
      }
      setError(null);
      setSrc(`${new URL(result.message).pathname}?preview=1`);
    });

  return (
    <>
      <Button size="sm" variant="secondary" disabled={pending} onClick={open} data-testid="phone-preview">
        {pending ? 'Opening…' : `📱 ${label}`}
      </Button>
      {error ? <span role="alert" className="text-xs text-red-700">{error}</span> : null}
      {src ? (
        <div role="dialog" aria-modal="true" aria-label="What the customer sees on a phone" className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/70 p-4" onClick={() => setSrc(null)}>
          <div className="flex max-h-full flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex w-full items-center justify-between gap-3 text-sm text-on-accent">
              <span>What the customer sees on a phone. Buttons are off; nothing is recorded.</span>
              <span className="flex shrink-0 gap-2">
                <a href={src} target="_blank" rel="noopener noreferrer" className="rounded border border-white/60 px-2 py-1 hover:bg-white/10">Open in a tab</a>
                <button type="button" onClick={() => setSrc(null)} className="rounded bg-white px-2 py-1 font-medium text-zinc-900" data-testid="phone-preview-close">
                  Close
                </button>
              </span>
            </div>
            {/* A phone body: the frame is the phone's own screen size, scaled down only if the window is too short. */}
            <div className="overflow-hidden rounded-[2.5rem] border-[12px] border-zinc-950 bg-white shadow-2xl" style={{ width: PHONE.width + 24, height: `min(${PHONE.height + 24}px, calc(100vh - 6rem))` }}>
              <iframe title="Customer page on a phone" src={src} className="block h-full border-0" style={{ width: PHONE.width }} data-testid="phone-preview-frame" />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
