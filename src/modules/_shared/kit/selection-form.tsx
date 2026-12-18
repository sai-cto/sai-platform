'use client';

/**
 * A list where several rows can be ticked and worked on together. Each row holds a checkbox named
 * "ids"; once something is ticked, a bar at the bottom of the screen offers what can be done with
 * the selection. Only the checked rows of the page are ever sent.
 */
import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/ui/button';
import { cn } from '@/ui/cn';
import type { ActionResult } from '@/ui/action-form';

export type SelectionAction = {
  key: string;
  label: string;
  /** Extra fields to fill in first (a date, a person). Absent = one tap does it. */
  fields?: ReactNode;
  submitLabel?: string;
  action: (previous: ActionResult | null, form: FormData) => Promise<ActionResult>;
};

const boxesIn = (form: HTMLFormElement) => [...form.querySelectorAll<HTMLInputElement>('input[name="ids"]')];

/** `empty`: shown instead of the rows when there are none, so the message about the last ones done stays on screen. */
export function SelectionForm({ actions, one, many, empty, children }: { actions: SelectionAction[]; one: string; many: string; empty?: ReactNode; children: ReactNode }) {
  const [selected, setSelected] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const current = actions.find((a) => a.key === open);
  const [state, dispatch, pending] = useActionState(async (previous: ActionResult | null, { key, data }: { key: string; data: FormData }) => actions.find((a) => a.key === key)!.action(previous, data), null);
  const [, startTransition] = useTransition();

  const recount = () => setSelected(form.current ? boxesIn(form.current).filter((b) => b.checked).length : 0);
  const setAll = (checked: boolean) => {
    if (!form.current) return;
    for (const box of boxesIn(form.current)) box.checked = checked;
    recount();
  };

  // Rows may come ticked already (today's route): the bar shows from the start.
  useEffect(() => {
    setSelected(form.current ? boxesIn(form.current).filter((b) => b.checked).length : 0);
  }, []);

  useEffect(() => {
    if (!state?.ok || !form.current) return;
    for (const box of boxesIn(form.current)) box.checked = false;
    setSelected(0);
    setOpen(null);
  }, [state]);

  const send = (key: string) => {
    if (!form.current?.reportValidity()) return;
    const data = new FormData(form.current);
    startTransition(() => dispatch({ key, data }));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (open) send(open);
  };

  return (
    <form ref={form} onSubmit={submit} onChange={recount}>
      <div className="mb-2 flex min-h-8 flex-wrap items-center gap-2 text-sm text-zinc-600">
        {empty ? null : <Button size="sm" variant="ghost" onClick={() => setAll(true)}>Select all on this page</Button>}
        {selected ? <Button size="sm" variant="ghost" onClick={() => setAll(false)}>Clear</Button> : null}
        {state?.message && !selected ? <p role={state.ok ? 'status' : 'alert'} className={state.ok ? 'font-medium text-emerald-700' : 'font-medium text-red-700'}>{state.message}</p> : null}
      </div>
      {empty ?? children}
      {selected ? (
        <div data-testid="selection-bar" className="sticky bottom-0 z-20 -mx-1 mt-3 rounded-t-lg border border-zinc-300 bg-white p-3 shadow-[0_-4px_16px_rgb(0_0_0/0.12)]">
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-2 text-sm font-semibold text-zinc-900" aria-live="polite">{selected} {selected === 1 ? one : many} selected</p>
            {actions.map((a, at) => (
              <Button key={a.key} variant={open === a.key || (!open && at === 0) ? 'primary' : 'secondary'} disabled={pending} onClick={() => (a.fields ? setOpen(open === a.key ? null : a.key) : send(a.key))}>
                {a.label}
              </Button>
            ))}
          </div>
          {current?.fields ? (
            <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-zinc-200 pt-3">
              {current.fields}
              <Button type="submit" variant="primary" disabled={pending}>{pending ? 'Working…' : (current.submitLabel ?? 'Save')}</Button>
            </div>
          ) : null}
          {state && !state.ok ? <p role="alert" className={cn('mt-2 text-sm text-red-700')}>{state.message}</p> : null}
        </div>
      ) : null}
    </form>
  );
}

/** One row's checkbox: a finger-sized target around a normal box. */
export function SelectBox({ id, label, checked = false }: { id: string; label: string; checked?: boolean }) {
  return (
    <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center sm:size-8">
      <span className="sr-only">Select {label}</span>
      <input type="checkbox" name="ids" value={id} defaultChecked={checked} className="size-5 accent-zinc-900 sm:size-4" />
    </label>
  );
}
