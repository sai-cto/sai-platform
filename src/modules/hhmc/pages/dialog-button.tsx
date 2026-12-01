'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Button, type ButtonProps } from '@/ui/button';

/**
 * A button that opens a dialog holding a form (managers' feedback round 2: "Edit" inside the
 * Quote section, and "Make estimate" with who is sending it). The form inside shows its own
 * "Saved" message; saving closes the dialog, and so do Close and Esc.
 */
export function DialogButton({
  label,
  title,
  description,
  variant = 'secondary',
  testId,
  wide = false,
  children,
}: {
  label: string;
  title: string;
  description?: string;
  variant?: ButtonProps['variant'];
  testId?: string;
  /** For long forms (all the move details). */
  wide?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // A form inside that saved successfully closes the dialog; its message shows on the page.
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const close = () => element.close();
    element.addEventListener('action-form:success', close);
    return () => element.removeEventListener('action-form:success', close);
  }, []);
  const titleId = `${testId ?? label.replace(/\W+/g, '-').toLowerCase()}-title`;
  return (
    <>
      <Button type="button" variant={variant} onClick={() => dialog.current?.showModal()} data-testid={testId}>
        {label}
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className={`m-auto max-h-[calc(100dvh-2rem)] rounded-lg border border-zinc-200 p-0 text-left shadow-xl backdrop:bg-zinc-900/40 ${wide ? 'w-[min(56rem,calc(100vw-2rem))]' : 'w-[min(32rem,calc(100vw-2rem))]'}`}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-zinc-200 bg-white px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-zinc-900">{title}</h2>
            {description ? <p className="mt-0.5 text-sm text-zinc-600">{description}</p> : null}
          </div>
          <button type="button" onClick={() => dialog.current?.close()} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-xl text-zinc-500 hover:bg-zinc-100 sm:size-8" aria-label="Close">
            ×
          </button>
        </div>
        <div className="p-4">{children}</div>
      </dialog>
    </>
  );
}
