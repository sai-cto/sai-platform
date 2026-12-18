/** MESSAGES: what people wrote on the business's website, and who asked for its emails. */
import type { ActionResult } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime } from '@/ui/format';
import { Card, EmptyState, PageHeader } from '@/ui/layout';
import { MESSAGE_FILTERS, type MessageFilter } from '../storefront/messages';
import type { WebsiteMessage } from '../storefront/tables';
import { BackLink, Chips, ContactButtons, EmailLink, hrefWith } from './kit';

type Props = { basePath: string; filter: MessageFilter; rows: WebsiteMessage[]; canWrite: boolean; answer: (id: string) => () => Promise<ActionResult> };

const EMPTY: Record<MessageFilter, string> = { open: 'Every question has been answered.', all: 'Questions from the website’s contact form show up here.', subscribers: 'People who sign up for emails on the website show up here.' };

export function MessagesView({ basePath, filter, rows, canWrite, answer }: Props) {
  const path = `${basePath}/messages`;
  return (
    <div className="space-y-4">
      <BackLink href={`${basePath}/customers`}>Customers</BackLink>
      <PageHeader title="Website messages" description="Reply from your own mail or phone, then mark it answered." />
      <Chips current={filter} label="Show messages" items={MESSAGE_FILTERS.map((f) => ({ key: f.key, label: f.label, href: hrefWith(path, { show: f.key }) }))} />
      <Card flush>
        {rows.length === 0 ? <EmptyState title="Nothing here">{EMPTY[filter]}</EmptyState> : (
          <ul className="divide-y divide-zinc-100">
            {rows.map((m) => (
              <li key={m.id} data-testid="message-row" className="space-y-2 p-4">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-zinc-900">{m.name ?? <EmailLink email={m.email} />} {m.answeredAt ? <Badge tone="green">Answered by {m.answeredBy}</Badge> : null}<span className="text-xs font-normal text-zinc-600">{formatDateTime(m.createdAt)}</span></p>
                {m.body ? <p className="text-sm break-words whitespace-pre-wrap text-zinc-800">{m.body}</p> : null}
                {m.kind === 'question' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <ContactButtons phone={m.phone} email={m.email} subject="Your question" />
                    {canWrite && !m.answeredAt ? <ConfirmButton variant="primary" action={answer(m.id)}>Mark as answered</ConfirmButton> : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
