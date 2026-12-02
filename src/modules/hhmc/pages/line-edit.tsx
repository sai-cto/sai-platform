'use client';

/**
 * "Edit" on one priced line (managers' feedback round 2: change a line in place instead of
 * removing it and adding it again). Opens a small dialog with the line's item, section,
 * quantity and rate; saving prices everything again on the server. Used for invoice lines and
 * quote lines.
 */
import { useRef } from 'react';
import { ActionForm, type ActionResult } from '@/ui/action-form';
import { Button } from '@/ui/button';
import { Field, inputClass } from '@/ui/layout';
import { SECTIONS, type SectionKey } from '../services/pricing';

type Action = (previous: ActionResult | null, formData: FormData) => Promise<ActionResult>;

export type EditableLine = {
  id: string;
  name: string;
  section: SectionKey;
  unit: string;
  /** "2.5" */
  qty: string;
  /** "195.00" */
  rate: string;
};

export function LineEditButton({
  line,
  action,
  idPrefix,
  /** Extra fields kept as they are (e.g. the quote line's catalog item and discount). */
  hidden = {},
  help,
}: {
  line: EditableLine;
  action: Action;
  idPrefix: string;
  hidden?: Record<string, string>;
  help?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = `${idPrefix}-${line.id}`;
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => dialog.current?.showModal()} title={`Edit ${line.name}`} data-testid="edit-line">
        Edit
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-title`}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-zinc-200 p-0 text-left shadow-xl backdrop:bg-zinc-900/40"
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
          <h2 id={`${id}-title`} className="text-base font-semibold text-zinc-900">{`Edit ${line.name}`}</h2>
          <button type="button" onClick={() => dialog.current?.close()} className="inline-flex size-11 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 sm:size-8" aria-label="Close">
            ×
          </button>
        </div>
        <div className="p-4">
          <ActionForm action={action} submitLabel="Save line" resetOnSuccess={false} onSuccess={() => dialog.current?.close()}>
            {Object.entries(hidden).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <input type="hidden" name="unit" value={line.unit} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Item" htmlFor={`${id}-name`} className="sm:col-span-2">
                <input id={`${id}-name`} name="name" required maxLength={200} defaultValue={line.name} className={inputClass} />
              </Field>
              <Field label="Section" htmlFor={`${id}-section`} className="sm:col-span-2">
                <select id={`${id}-section`} name="section" defaultValue={line.section} className={inputClass}>
                  {SECTIONS.map((sec) => <option key={sec.key} value={sec.key}>{sec.label}</option>)}
                </select>
              </Field>
              <Field label={`Qty (${line.unit})`} htmlFor={`${id}-qty`}>
                <input id={`${id}-qty`} name="qty" required inputMode="decimal" defaultValue={line.qty} className={inputClass} />
              </Field>
              <Field label="Rate ($)" htmlFor={`${id}-rate`}>
                <input id={`${id}-rate`} name="rate" required inputMode="decimal" defaultValue={line.rate} className={inputClass} />
              </Field>
            </div>
            {help ? <p className="text-xs text-zinc-600">{help}</p> : null}
          </ActionForm>
        </div>
      </dialog>
    </>
  );
}
