'use client';

import { AlertDialog } from 'radix-ui';
import { LoaderCircle } from 'lucide-react';
import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import type { ActionResult } from '@/ui/action-form';
import { cn } from '@/ui/cn';
import { btn, type BtnLook } from './kit';

type Action = (previous: ActionResult | null, form: FormData) => Promise<ActionResult>;

export function Working() {
  return <LoaderCircle className="size-4 motion-safe:animate-spin" strokeWidth={2} aria-hidden="true" />;
}

export function Answer({ result }: { result: ActionResult | null }) {
  if (!result?.message) return null;
  return (
    <p role={result.ok ? 'status' : 'alert'} className={cn('text-[15px]', result.ok ? 'text-r-ok' : 'text-r-red-ink')}>
      {result.message}
    </p>
  );
}

/**
 * A form that sends to a server action. What was typed stays after a mistake and is cleared after a
 * success unless `keep`. The button cannot be pressed twice while it works.
 */
export function PortalForm({ action, submit, look, size, keep, className, children, after, prepare }: { action: Action; submit: string; keep?: boolean; className?: string; children: ReactNode; after?: ReactNode; /** Changes what is sent, e.g. makes photos smaller; text instead says why it cannot be sent. */ prepare?: (form: FormData) => Promise<FormData | string> } & BtnLook) {
  const [state, send, sending] = useActionState(action, null);
  const [preparing, setPreparing] = useState(false);
  const [refusal, setRefusal] = useState<ActionResult | null>(null);
  const [, start] = useTransition();
  const ref = useRef<HTMLFormElement>(null);
  const pending = sending || preparing;
  useEffect(() => {
    if (state?.ok && !keep) ref.current?.reset();
  }, [state, keep]);

  // Sent from here, not the form's "action", because React empties a form even after a refusal.
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const raw = new FormData(event.currentTarget);
    let form = raw;
    if (prepare) {
      setPreparing(true);
      try {
        const ready = await prepare(raw);
        setRefusal(typeof ready === 'string' ? { ok: false, message: ready } : null);
        if (typeof ready === 'string') return;
        form = ready;
      } finally {
        setPreparing(false);
      }
    }
    start(() => send(form));
  }

  return (
    <form ref={ref} onSubmit={onSubmit} className={cn('space-y-6', className)}>
      {children}
      <Answer result={refusal ?? state} />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <button type="submit" disabled={pending} className={btn({ look, size })}>
          {pending ? <Working /> : null}
          {submit}
        </button>
        {after}
      </div>
    </form>
  );
}

/** A button that runs an action, after "are you sure?" when `ask` is given. */
export function ActionButton({ action, children, ask, look = 'quiet', size = 'text', className }: { action: () => Promise<ActionResult>; children: ReactNode; ask?: { title: string; body: ReactNode; yes: string; no?: string }; className?: string } & BtnLook) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, start] = useTransition();
  const run = () =>
    start(async () => {
      const done = await action();
      setResult(done);
      if (done.ok) setOpen(false);
    });
  if (!ask) {
    return (
      <span className="inline-flex flex-wrap items-center gap-3">
        <button type="button" disabled={pending} onClick={run} className={cn(btn({ look, size }), className)}>
          {pending ? <Working /> : null}
          {children}
        </button>
        <Answer result={result} />
      </span>
    );
  }
  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => { setOpen(next); setResult(null); }}>
      <AlertDialog.Trigger className={cn(btn({ look, size }), className)}>{children}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-[rgb(28_26_25/0.45)]" />
        <AlertDialog.Content className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-r-paper p-6 font-r-body text-r-ink shadow-[0_16px_48px_rgb(0_0_0/0.18)]">
          <AlertDialog.Title className="font-r-head text-lg font-semibold">{ask.title}</AlertDialog.Title>
          <AlertDialog.Description asChild>
            <div className="mt-2 text-[15px] text-r-ink-2">{ask.body}</div>
          </AlertDialog.Description>
          <div className="mt-4"><Answer result={result} /></div>
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <AlertDialog.Cancel className={btn({ look: 'line', size: 'sm' })}>{ask.no ?? 'Keep it'}</AlertDialog.Cancel>
            <button type="button" disabled={pending} onClick={run} className={btn({ look: 'main', size: 'sm' })}>
              {pending ? <Working /> : null}
              {ask.yes}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
