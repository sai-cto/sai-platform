'use client';

/**
 * The email preview a manager sends from: To (editable), CC, subject and body (editable), the
 * attachments (each opens as a PDF) and the customer's link. Send asks for a confirmation that
 * names the real recipients; nothing goes out before that second click.
 */
import { AlertDialog } from 'radix-ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Button } from '@/ui/button';
import { inputClass } from '@/ui/layout';
import type { ActionResult } from '@/ui/action-form';

type Props = {
  action: (form: FormData) => Promise<ActionResult & { href?: string }>;
  initial: { to: string; cc: string; subject: string; body: string };
  attachments: { name: string; href: string }[];
  link: string | null;
  linkLabel: string;
  testRedirect: string | null;
  blocked: string | null;
  from: string;
  kindLabel: string;
  resendOfId: string | null;
  /** Booking: the calendar invites that go out with the email (one per move day). */
  invites?: { label: string; location: string }[];
};

export function EmailComposer({ action, initial, attachments, link, linkLabel, testRedirect, blocked, from, kindLabel, resendOfId, invites = [] }: Props) {
  const router = useRouter();
  const [to, setTo] = useState(initial.to);
  const [cc, setCc] = useState(initial.cc);
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);
  // One key per Send: a double click or a retried request sends once (never rendered).
  const [attemptKey, setAttemptKey] = useState(() => crypto.randomUUID());
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const send = () =>
    startTransition(async () => {
      const form = new FormData();
      form.set('to', to);
      form.set('cc', cc);
      form.set('subject', subject);
      form.set('body', body);
      form.set('attemptKey', attemptKey);
      form.set('confirmed', 'yes');
      if (resendOfId) form.set('resendOf', resendOfId);
      const result = await action(form);
      if (result.ok) {
        setOpen(false);
        if (result.href) router.push(result.href);
        return;
      }
      setError(result.message ?? 'Not sent.');
      // A refused send is final for this key: a new try is a new attempt.
      setAttemptKey(crypto.randomUUID());
    });

  const label = 'mb-1 block text-xs font-medium text-zinc-600';
  return (
    <div className="space-y-4" data-testid="email-composer">
      {testRedirect ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="test-mode-note">
          <strong>Test mode:</strong> this email goes ONLY to {testRedirect}, labelled [TEST], whatever is in To and CC.
        </p>
      ) : null}
      {blocked ? (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="send-blocked">
          {blocked}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-[6rem_1fr] sm:items-center">
        <span className="text-xs font-medium text-zinc-600">From</span>
        <span className="text-sm text-zinc-800">{from}</span>
        <label htmlFor="email-to" className="text-xs font-medium text-zinc-600">To</label>
        <input id="email-to" name="to" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} autoComplete="off" />
        <label htmlFor="email-cc" className="text-xs font-medium text-zinc-600">CC (optional)</label>
        <input id="email-cc" name="cc" className={inputClass} value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Separate addresses with commas" autoComplete="off" />
        <label htmlFor="email-subject" className="text-xs font-medium text-zinc-600">Subject</label>
        <input id="email-subject" name="subject" className={inputClass} value={subject} onChange={(e) => setSubject(e.target.value)} />
      </div>
      <div>
        <label htmlFor="email-body" className={label}>Message</label>
        <textarea
          id="email-body"
          name="body"
          rows={14}
          className="w-full rounded-md border border-zinc-300 bg-white p-2.5 font-sans text-base text-zinc-900 focus-visible:border-zinc-900 focus-visible:ring-1 focus-visible:ring-zinc-900 focus-visible:outline-none sm:text-sm"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      <div>
        <span className={label}>Attachments</span>
        <ul className="space-y-1 text-sm" data-testid="email-attachments">
          {attachments.map((a) => (
            <li key={a.href} className="flex items-center gap-2">
              <span aria-hidden>📎</span>
              <a href={a.href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline sm:min-h-0">
                {a.name}
              </a>
              <span className="text-xs text-zinc-500">(opens the PDF)</span>
            </li>
          ))}
        </ul>
      </div>
      {invites.length ? (
        <div>
          <span className={label}>Calendar invites (from {from}, to the same people as the email)</span>
          <ul className="space-y-1 text-sm" data-testid="email-invites">
            {invites.map((i) => (
              <li key={i.label}>
                <span aria-hidden>📅</span> {i.label}
                <span className="block pl-6 text-xs text-zinc-500">{i.location}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-zinc-500">Already invited? The invite is updated, not sent twice.</p>
        </div>
      ) : null}
      <div>
        <span className={label}>{linkLabel}</span>
        {link ? (
          <p className="text-sm break-all" data-testid="customer-link">
            <a href={link} target="_blank" rel="noopener noreferrer" className="underline">{link}</a>
            {!body.includes(link) ? <span className="mt-1 block text-xs text-amber-800">The message does not contain this link. Add it back, or the customer can only use the PDF.</span> : null}
          </p>
        ) : (
          <p className="text-sm text-zinc-500">No link: nothing is left to pay.</p>
        )}
      </div>

      <AlertDialog.Root open={open} onOpenChange={(next) => { setOpen(next); if (!next) setError(null); }}>
        <AlertDialog.Trigger asChild>
          <Button variant="primary" disabled={Boolean(blocked)} data-testid="send-email">
            Send…
          </Button>
        </AlertDialog.Trigger>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-50 bg-zinc-950/40" />
          <AlertDialog.Content className="fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border border-zinc-200 bg-white p-5 shadow-xl focus:outline-none">
            <AlertDialog.Title className="text-base font-semibold text-zinc-900">{`Send this ${kindLabel} email?`}</AlertDialog.Title>
            <AlertDialog.Description asChild>
              <div className="mt-2 space-y-1 text-sm text-zinc-700">
                {testRedirect ? (
                  <p><strong>{`Test mode: to ${testRedirect} only`}</strong>{`, with "[TEST]" in the subject. (In Live it would go to ${to || '—'}${cc ? `, CC ${cc}` : ''}.)`}</p>
                ) : (
                  <p>To <strong>{to || '—'}</strong>{cc ? <> · CC <strong>{cc}</strong></> : null}</p>
                )}
                <p>{`From ${from}, with ${attachments.length} attachment${attachments.length === 1 ? '' : 's'}${invites.length ? ` and ${invites.length} calendar invite${invites.length === 1 ? '' : 's'}` : ''}.`}</p>
                <p className="text-zinc-500">{subject}</p>
              </div>
            </AlertDialog.Description>
            {error ? (
              <p role="alert" className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="send-error">
                {error}
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-2">
              <AlertDialog.Cancel asChild>
                <Button variant="secondary">Cancel</Button>
              </AlertDialog.Cancel>
              <Button variant="primary" disabled={pending} onClick={send} data-testid="confirm-send">
                {pending ? 'Sending…' : 'Send now'}
              </Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}
