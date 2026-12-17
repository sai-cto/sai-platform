/** Everything the portal told this person, newest first. Pressing one opens what it is about. */
import { CalendarClock, CreditCard, FileText, Megaphone, MessageSquare, Wrench, type LucideIcon } from 'lucide-react';
import { cn } from '@/ui/cn';
import { markNoticesReadAction, openNoticeAction } from '../actions';
import { listNotices } from '../notices';
import type { NoticeKind } from '../schema';
import { requireResident } from '../session';
import { ActionButton } from '../ui/forms';
import { Nothing, PageHead, when } from '../ui/kit';

const ICON: Record<NoticeKind, LucideIcon> = { rent: CalendarClock, payment: CreditCard, maintenance: Wrench, message: MessageSquare, announcement: Megaphone, document: FileText, lease: FileText };

export async function NoticesPage() {
  const { resident: r } = await requireResident();
  const { rows, unread } = await listNotices(r, 60);
  return (
    <div className="max-w-2xl">
      <PageHead title="Notifications">{unread ? <ActionButton action={markNoticesReadAction}>Mark all as read</ActionButton> : null}</PageHead>
      {rows.length ? (
        <ul className="divide-y divide-r-line border-y border-r-line">
          {rows.map((n) => {
            const Icon = ICON[n.kind];
            return (
              <li key={n.id}>
                <form action={openNoticeAction}>
                  <input type="hidden" name="id" value={n.id} />
                  <button type="submit" className="-mx-3 flex w-[calc(100%+1.5rem)] cursor-pointer gap-4 rounded-lg px-3 py-4 text-left transition-colors duration-150 hover:bg-r-wash focus-visible:outline-2 focus-visible:outline-r-ink">
                    <Icon className={cn('mt-0.5 size-5 shrink-0', n.readAt ? 'text-r-ink-3' : 'text-r-red-ink')} strokeWidth={1.6} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-[15px] break-words', n.readAt ? 'font-medium text-r-ink-2' : 'font-semibold text-r-ink')}>{n.readAt ? null : <span className="sr-only">Unread: </span>}{n.title}</span>
                      {n.body ? <span className="mt-0.5 line-clamp-2 block text-sm break-words text-r-ink-2">{n.body}</span> : null}
                      <span className="mt-1 block text-xs text-r-ink-3">{when(n.createdAt)}</span>
                    </span>
                    {n.readAt ? null : <span className="mt-2 size-2 shrink-0 rounded-full bg-r-red" aria-hidden="true" />}
                  </button>
                </form>
              </li>
            );
          })}
        </ul>
      ) : (
        <Nothing title="You’re all caught up">Payments, repairs, messages and building news will show up here.</Nothing>
      )}
    </div>
  );
}
