/** Messages with the office, and the building's news. */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NotFoundError } from '@/core/errors';
import { cn } from '@/ui/cn';
import { ANNOUNCEMENT_KINDS, newsFor } from '../announcements';
import { replyAction, startConversationAction } from '../actions';
import { listConversations, openConversation } from '../messages';
import { requireResident } from '../session';
import { PortalForm } from '../ui/forms';
import { Field, inputClass, LinkButton, Nothing, PageHead, RowLink, Rows, shortDay, when } from '../ui/kit';
import { Composer, Thread } from '../ui/thread';

const HOME = '/resident/messages';

function Tabs({ on }: { on: 'office' | 'news' }) {
  const tab = (href: string, label: string, active: boolean) => (
    <Link href={href} aria-current={active ? 'page' : undefined} className={cn('relative inline-flex h-11 items-center text-[15px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-r-ink', active ? 'text-r-ink after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-r-red' : 'text-r-ink-2 hover:text-r-ink')}>{label}</Link>
  );
  return <nav aria-label="Messages" className="mb-2 flex gap-8 border-b border-r-line">{tab(HOME, 'With the office', on === 'office')}{tab(`${HOME}/news`, 'Building news', on === 'news')}</nav>;
}

export async function MessagesPage() {
  const { resident: r } = await requireResident();
  const rows = await listConversations(r);
  return (
    <>
      <PageHead title="Messages"><LinkButton href={`${HOME}/new`}>New message</LinkButton></PageHead>
      <Tabs on="office" />
      {rows.length ? (
        <Rows>
          {rows.map(({ conversation: c, unread, lastBody }) => (
            <RowLink
              key={c.id} href={c.workOrderId ? `/resident/maintenance/${c.workOrderId}` : `${HOME}/${c.id}`} strong={unread}
              title={<span className="flex items-center gap-2.5">{unread ? <span className="size-2 shrink-0 rounded-full bg-r-red"><span className="sr-only">Unread: </span></span> : null}<span className="truncate">{c.subject}</span></span>}
              sub={lastBody} right={shortDay(c.lastMessageAt)}
            />
          ))}
        </Rows>
      ) : (
        <Nothing title="No messages yet">Questions about your lease, parking, keys or anything else go straight to the people in the office.</Nothing>
      )}
    </>
  );
}

export async function NewMessagePage() {
  await requireResident();
  return (
    <div className="max-w-xl">
      <PageHead title="Message the office" back={{ href: HOME, label: 'Messages' }} />
      <PortalForm action={startConversationAction} submit="Send message" keep after={<p className="text-sm text-r-ink-2">Something broken? <Link href="/resident/maintenance/new" className="font-medium text-r-ink underline underline-offset-4">Request a repair</Link> instead.</p>}>
        <Field label="Subject" htmlFor="subject"><input id="subject" name="subject" required minLength={2} maxLength={120} placeholder="Guest parking next weekend" className={inputClass} /></Field>
        <Field label="Message" htmlFor="body"><textarea id="body" name="body" required maxLength={4000} rows={7} className={`${inputClass} h-auto py-3 leading-relaxed`} /></Field>
      </PortalForm>
    </div>
  );
}

export async function ConversationPage({ id }: { id: string }) {
  const { resident: r } = await requireResident();
  const { conversation, messages } = await openConversation(r, id).catch((error) => (error instanceof NotFoundError ? notFound() : Promise.reject(error)));
  return (
    <div className="max-w-2xl">
      <PageHead title={conversation.subject} back={{ href: HOME, label: 'Messages' }} />
      <Thread messages={messages} />
      <Composer action={replyAction.bind(null, conversation.id)} label="Write a reply" />
    </div>
  );
}

const kindLabel = (kind: string) => ANNOUNCEMENT_KINDS.find((k) => k.key === kind)?.label ?? 'News';

export async function NewsPage() {
  const { resident: r } = await requireResident();
  const news = await newsFor(r);
  return (
    <>
      <PageHead title="Messages"><LinkButton href={`${HOME}/new`}>New message</LinkButton></PageHead>
      <Tabs on="news" />
      {news.length ? (
        <Rows>{news.map((n) => <RowLink key={n.id} href={`${HOME}/news/${n.id}`} title={n.title} sub={n.body} right={<span className="block"><span className={cn('block', n.kind === 'urgent' && 'font-semibold text-r-red-ink')}>{kindLabel(n.kind)}</span>{shortDay(n.publishedAt)}</span>} />)}</Rows>
      ) : (
        <Nothing title="No news yet">Building work, closures and events will be announced here.</Nothing>
      )}
    </>
  );
}

export async function NewsItemPage({ id }: { id: string }) {
  const { resident: r } = await requireResident();
  const item = (await newsFor(r)).find((n) => n.id === id);
  if (!item) notFound();
  return (
    <article className="max-w-2xl">
      <PageHead title={item.title} back={{ href: `${HOME}/news`, label: 'Building news' }} />
      <p className="-mt-5 mb-8 text-sm text-r-ink-2 sm:-mt-7">{kindLabel(item.kind)}, {when(item.publishedAt)}</p>
      <p className="text-[17px] leading-relaxed break-words whitespace-pre-wrap">{item.body}</p>
    </article>
  );
}
