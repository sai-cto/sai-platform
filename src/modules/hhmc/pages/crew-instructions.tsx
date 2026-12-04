'use client';

/**
 * Crew instructions (managers, Dec 2026): the draft message for the movers, made from the work
 * request. The manager edits it, saves it with the job, and copies it into a text to the crew.
 * Lines marked "[fill in]" are for the manager to complete or delete.
 */
import { useState } from 'react';
import { ActionForm, type ActionResult } from '@/ui/action-form';
import { Button } from '@/ui/button';
import { inputClass } from '@/ui/layout';
import { cn } from '@/ui/cn';

type Action = (previous: ActionResult | null, formData: FormData) => Promise<ActionResult>;

/** How long "Copied" shows on the button. */
const COPIED_MS = 2500;

export function CrewInstructionsEditor({ draft, saved, save, maxLength }: { draft: string; saved: string | null; save: Action | null; maxLength: number }) {
  const [text, setText] = useState(saved ?? draft);
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const unfilled = text.includes('[fill in]');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('ok');
    } catch {
      // No clipboard (an old browser or a blocked permission): the text can still be selected by hand.
      setCopied('failed');
    }
    window.setTimeout(() => setCopied(null), COPIED_MS);
  };

  const editor = (
    <>
      <p className="text-sm text-zinc-600">
        {saved ? 'Your saved instructions.' : 'A draft from this work request.'} Change anything, fill in the lines marked <strong>[fill in]</strong> (or delete them), then copy it into a text to the crew.
      </p>
      <textarea
        name="crewInstructions"
        aria-label="Crew instructions"
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={maxLength}
        rows={20}
        className={cn(inputClass, 'h-auto min-h-[26rem] text-base leading-relaxed')}
        data-testid="crew-instructions-text"
      />
      {unfilled ? <p className="text-xs text-amber-800">Some lines still say [fill in].</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="primary" onClick={copy} data-testid="crew-instructions-copy">
          {copied === 'ok' ? 'Copied ✓' : 'Copy'}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setText(draft)} data-testid="crew-instructions-reset">
          Start again from the template
        </Button>
        {copied === 'failed' ? <span role="alert" className="text-xs text-red-700">Could not copy here: select the text and copy it by hand.</span> : null}
      </div>
    </>
  );

  if (!save) return <div className="space-y-3">{editor}</div>;
  return (
    <ActionForm action={save} submitLabel="Save instructions" submitVariant="secondary" resetOnSuccess={false}>
      {editor}
    </ActionForm>
  );
}
