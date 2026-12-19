/** Questions sent from the customer website's Contact page. Managers answer by email and note it here. */
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { formatDateTime } from '@/ui/format';
import { Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { updateMessageAction } from '../actions';
import { P } from '../permissions';
import { PAGE_SIZE, pageOf } from '../services/common';
import { MESSAGE_STATUSES, MESSAGE_STATUS_LABELS, getMessage, listMessages } from '../services/requests';
import { Empty, Fact, Facts, hrefWith, Loadable, PageLink, Pills, Section, Select } from './parts';

export function MessagesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const page = pageOf(searchParams.page);
  const here = `${basePath}/messages`;
  return (
    <div className="space-y-4">
      <PageHeader title="Messages" description="Questions sent from the Contact page of the customer website. Answer by email, then mark them answered." />
      <Pills label="Status" items={[undefined, ...MESSAGE_STATUSES].map((s) => ({ key: s ?? 'all', label: s ? MESSAGE_STATUS_LABELS[s] : 'All', href: hrefWith(here, {}, { status: s }), active: searchParams.status === s || (!s && !searchParams.status) }))} />
      <Section title="Messages" flush>
        <Loadable load={() => listMessages(ctx, { status: searchParams.status, page })} what="messages">
          {({ rows, total }) =>
            rows.length === 0 ? (
              <Empty title="No messages" />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>#</Th>
                      <Th>From</Th>
                      <Th>Subject</Th>
                      <Th>Sent</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((m) => (
                      <tr key={m.id} data-testid="message-row">
                        <Td>
                          <PageLink href={`${here}/${m.id}`}>{m.messageNumber}</PageLink>
                        </Td>
                        <Td>{m.name}</Td>
                        <Td>{m.subject}</Td>
                        <Td>{formatDateTime(m.createdAt)}</Td>
                        <Td>
                          <Badge tone={m.status === 'new' ? 'amber' : 'neutral'}>{MESSAGE_STATUS_LABELS[m.status]}</Badge>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
              </>
            )
          }
        </Loadable>
      </Section>
    </div>
  );
}

export async function MessagePage({ ctx, basePath, params }: PortalPageProps) {
  const m = await getMessage(ctx, params.id ?? '');
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title={m.subject} description={`Message ${m.messageNumber}, ${formatDateTime(m.createdAt)}`} />
      <Section title="Message">
        <Facts>
          <Fact label="From">{m.customerId ? <PageLink href={`${basePath}/customers/${m.customerId}`}>{m.name}</PageLink> : m.name}</Fact>
          <Fact label="Email">
            <a className="underline" href={`mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent(`Re: ${m.subject}`)}`}>
              {m.email}
            </a>
          </Fact>
        </Facts>
        <p className="mt-3 whitespace-pre-wrap break-words text-sm">{m.body}</p>
      </Section>
      {can(ctx, P.movesManage) ? (
        <Section title="What was done">
          <ActionForm action={updateMessageAction.bind(null, ctx.business.slug, ctx.environment, m.id)} submitLabel="Save" resetOnSuccess={false}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Status" htmlFor="w-status">
                <Select id="w-status" name="status" defaultValue={m.status}>
                  {MESSAGE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {MESSAGE_STATUS_LABELS[s]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Notes" htmlFor="w-notes" className="sm:col-span-2">
                <textarea id="w-notes" name="notes" rows={3} defaultValue={m.notes ?? ''} className={inputClass} />
              </Field>
            </div>
          </ActionForm>
        </Section>
      ) : null}
    </div>
  );
}
