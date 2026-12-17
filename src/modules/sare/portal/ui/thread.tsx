/** A conversation: theirs on the right, the office on the left, and the box to write in. */
import type { ActionResult } from '@/ui/action-form';
import { cn } from '@/ui/cn';
import type { Message } from '../messages';
import { PortalForm } from './forms';
import { inputClass, when } from './kit';

export function Thread({ messages }: { messages: Message[] }) {
  return (
    <ol className="space-y-5">
      {messages.map((m) => {
        const me = m.author === 'resident';
        return (
          <li key={m.id} className={cn('flex flex-col', me ? 'items-end' : 'items-start')}>
            <p className={cn('max-w-[85%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed break-words whitespace-pre-wrap sm:max-w-[75%]', me ? 'rounded-br-[6px] bg-r-ink text-r-paper' : 'rounded-bl-[6px] bg-r-wash text-r-ink')}>{m.body}</p>
            <p className="mt-1.5 px-1 text-xs text-r-ink-3">{me ? 'You' : `${m.authorName}, office`}, {when(m.createdAt)}</p>
          </li>
        );
      })}
    </ol>
  );
}

export function Composer({ action, label = 'Your message' }: { action: (previous: ActionResult | null, form: FormData) => Promise<ActionResult>; label?: string }) {
  return (
    <PortalForm action={action} submit="Send" size="sm" className="mt-8 space-y-3">
      <textarea name="body" required maxLength={4000} rows={3} aria-label={label} placeholder={label} className={`${inputClass} h-auto py-3 leading-relaxed`} />
    </PortalForm>
  );
}
