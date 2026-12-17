/** RESIDENT PORTAL › Messages: the inbox, one conversation, and writing to a resident. */
import { after } from 'next/server';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime } from '@/ui/format';
import { Card, EmptyState, Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { RowLink } from '@/ui/row-link';
import { P } from '../permissions';
import { markReadByOffice, officeConversation, officeInbox, officeUnread, residentOptions } from '../portal/messages';
import { replyAsOfficeAction, setConversationStatusAction, writeToResidentAction } from '../portal/office-actions';
import { Chips, PageLink, Select } from './parts';
import { OfficeThread, PortalTabs } from './portal-parts';

const FILTERS = ['open', 'unread', 'closed'] as const;

export async function PortalMessagesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/portal`;
  const filter = FILTERS.find((f) => f === searchParams.show) ?? 'open';
  const canWrite = can(ctx, P.portalWrite);
  const { rows, unread, people } = await withScope(ctx, P.portalRead, async (s) => ({ rows: await officeInbox(s, filter), unread: await officeUnread(s), people: canWrite ? await residentOptions(s) : [] }));
  return (
    <div className="space-y-4">
      <PageHeader title="Resident portal" description="Messages from residents. They get a notification, and an email unless they switched it off." />
      <PortalTabs ctx={ctx} basePath={basePath} current="messages" />
      <Chips current={filter} items={[{ key: 'open', label: 'Open', href: here }, { key: 'unread', label: 'Unread', href: `${here}?show=unread`, count: unread }, { key: 'closed', label: 'Closed', href: `${here}?show=closed` }]} />
      <Card flush>
        {rows.length === 0 ? (
          <EmptyState title={filter === 'unread' ? 'Everything is read' : filter === 'closed' ? 'No closed conversations' : 'No open conversations'} />
        ) : (
          <Table>
            <thead><tr><Th>From</Th><Th>About</Th><Th>Last message</Th><Th>When</Th></tr></thead>
            <tbody>
              {rows.map(({ conversation: c, unread: isNew, lastBody, firstName, lastName }) => (
                <RowLink key={c.id} href={`${here}/messages/${c.id}`}>
                  <Td className="whitespace-nowrap"><PageLink href={`${here}/messages/${c.id}`}>{firstName} {lastName}</PageLink></Td>
                  <Td>{c.subject}{isNew ? <span className="ml-2"><Badge tone="blue">New</Badge></span> : null}</Td>
                  <Td className="max-w-sm"><span className="line-clamp-1 text-zinc-600">{lastBody}</span></Td>
                  <Td className="whitespace-nowrap">{formatDateTime(c.lastMessageAt)}</Td>
                </RowLink>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {canWrite ? (
        <Card title="Write to a resident">
          <ActionForm action={writeToResidentAction.bind(null, ctx.business.slug, ctx.environment)} submitLabel="Send" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="To" htmlFor="pm-person"><Select id="pm-person" name="personId" required defaultValue=""><option value="" disabled>Choose a resident</option>{people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
            <Field label="Subject" htmlFor="pm-subject"><input id="pm-subject" name="subject" required maxLength={120} className={inputClass} /></Field>
            <Field label="Message" htmlFor="pm-body" className="sm:col-span-2"><textarea id="pm-body" name="body" required rows={4} maxLength={4000} className={`${inputClass} h-auto`} /></Field>
          </ActionForm>
        </Card>
      ) : null}
    </div>
  );
}

export async function PortalConversationPage({ ctx, basePath, params }: PortalPageProps) {
  const { conversation: c, person, messages } = await withScope(ctx, P.portalRead, (s) => officeConversation(s, params.id));
  const canWrite = can(ctx, P.portalWrite);
  const unread = messages.some((m) => m.author === 'resident' && (!c.staffReadAt || m.createdAt > c.staffReadAt));
  if (unread && canWrite) after(() => markReadByOffice(ctx, c.id));
  const bind = [ctx.business.slug, ctx.environment, c.id] as const;
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader
        title={c.subject}
        description={<><PageLink href={`${basePath}/people/${person.id}`}>{person.firstName} {person.lastName}</PageLink>{c.workOrderId ? <> · <PageLink href={`${basePath}/maintenance/${c.workOrderId}`}>Work order</PageLink></> : null} · <PageLink href={`${basePath}/portal`}>All messages</PageLink></>}
        actions={canWrite ? <ConfirmButton action={setConversationStatusAction.bind(null, ...bind, c.status === 'open' ? 'closed' : 'open')}>{c.status === 'open' ? 'Close conversation' : 'Open again'}</ConfirmButton> : undefined}
      />
      <Card><OfficeThread messages={messages} /></Card>
      {canWrite ? (
        <Card title="Reply">
          <ActionForm action={replyAsOfficeAction.bind(null, ...bind)} submitLabel="Send">
            <textarea name="body" required rows={4} maxLength={4000} aria-label="Reply" className={`${inputClass} h-auto`} />
          </ActionForm>
        </Card>
      ) : null}
    </div>
  );
}
