/**
 * EMAILS (docs/brss/emails.md): every email the app sends or would send, and the texts it saves.
 * Managers see what went and what is waiting, and can skip, change or send a waiting email,
 * write a new one, or send one again. Where an email goes is decided on the server when it is
 * sent (services/outbox.ts recipientFor); this page only shows it.
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge, type BadgeTone } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime } from '@/ui/format';
import { Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { composeEmailAction, editEmailAction, sendAgainAction, sendEmailNowAction, skipEmailAction } from '../actions';
import { TIME_ZONE } from '../constants';
import { P } from '../permissions';
import type { OutboxStatus } from '../schema';
import { PAGE_SIZE, pageOf } from '../services/common';
import { composeDefaults, EMAIL_FILTERS, emailsOverview, getOutboxMessage, listOutbox, type EmailFilter } from '../services/outbox';
import { Empty, Fact, Facts, hrefWith, Loadable, Note, PageLink, Pills, Section } from './parts';

const STATUS: Record<OutboxStatus, { label: string; tone: BadgeTone }> = {
  scheduled: { label: 'Waiting to go', tone: 'blue' },
  sending: { label: 'Sending', tone: 'blue' },
  sent: { label: 'Sent', tone: 'green' },
  failed: { label: 'Failed', tone: 'red' },
  held: { label: 'Held', tone: 'amber' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  logged: { label: 'Saved, not sent', tone: 'neutral' },
};

const WAITING: OutboxStatus[] = ['scheduled', 'held', 'failed'];

function StatusBadge({ status, testCopy, channel }: { status: OutboxStatus; testCopy?: boolean; channel?: string }) {
  const s = STATUS[status] ?? STATUS.logged;
  // Texts are never sent; emails "saved, not sent" are from before emails were sent (or imported).
  if (status === 'logged') return <Badge tone="neutral">{channel === 'sms' ? 'Text: saved, not sent' : 'Saved earlier, not sent'}</Badge>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge tone={s.tone}>{s.label}</Badge>
      {testCopy && status === 'sent' ? <Badge tone="violet">To the test inbox</Badge> : null}
    </span>
  );
}

/** A moment as the value of a datetime-local input, on the New York clock. */
function localInput(at: Date | null): string {
  if (!at) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

/** Where emails go here, now. */
async function SendingBanner({ ctx, basePath }: Pick<PortalPageProps, 'ctx' | 'basePath'>) {
  const state = await emailsOverview(ctx);
  const settings = can(ctx, P.settingsManage) ? (
    <>
      {' '}
      <PageLink href={`${basePath}/settings`}>Settings › Emails</PageLink>
    </>
  ) : null;
  if (state.customers)
    return (
      <Note tone="green" title="Customers get these emails" testId="email-mode">
        Sent from {state.from || 'the BRSS mailbox'}. Automatic emails wait {state.delayMinutes} minutes before they go, so you can change or skip them here.
      </Note>
    );
  if (state.testInbox)
    return (
      <Note tone="blue" title={ctx.environment === 'sandbox' ? 'Test mode: no customer gets an email' : 'Customers are not emailed yet: no customer gets an email'} testId="email-mode">
        Every email goes to the test inbox, {state.testInbox}, marked [TEST], from {state.from || 'the BRSS mailbox'}{state.channel && state.from ? '' : ' (once email is set up on this server)'}. Automatic emails wait {state.delayMinutes} minutes first.{settings}
      </Note>
    );
  return (
    <Note tone="amber" title="Nothing is being sent" testId="email-mode">
      {state.reason} Emails are kept here until a test inbox is set.{settings}
    </Note>
  );
}

export function OutboxPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const page = pageOf(searchParams.page);
  const here = `${basePath}/outbox`;
  const filter: EmailFilter = searchParams.filter && searchParams.filter in EMAIL_FILTERS ? (searchParams.filter as EmailFilter) : 'all';
  const write = can(ctx, P.ordersWrite);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Emails"
        description="Every email to customers: sent, waiting to go, held or skipped. Texts are saved here, not sent."
        actions={
          write ? (
            <Link href={`${here}/new${searchParams.orderId ? `?orderId=${searchParams.orderId}` : ''}`} className={buttonClass({ variant: 'primary', size: 'sm' })} data-testid="compose-email">
              Write an email
            </Link>
          ) : null
        }
      />
      <SendingBanner ctx={ctx} basePath={basePath} />
      <Loadable load={() => listOutbox(ctx, { page, orderId: searchParams.orderId, filter })} what="the emails">
        {({ rows, total, counts }) => (
          <>
            <Pills
              label="Show"
              testIdPrefix="email-filter"
              items={Object.entries(EMAIL_FILTERS).map(([key, f]) => ({
                key,
                label: f.label,
                href: hrefWith(here, searchParams, { filter: key === 'all' ? '' : key, page: '' }),
                active: key === filter,
                count: key === 'all' ? undefined : counts[key as EmailFilter],
              }))}
            />
            <Section title={EMAIL_FILTERS[filter].label} flush>
              {rows.length === 0 ? (
                <Empty title="No emails here" />
              ) : (
                <>
                  <Table>
                    <thead>
                      <tr>
                        <Th className="max-sm:hidden">When</Th>
                        <Th className="max-sm:hidden">To</Th>
                        <Th>Subject</Th>
                        <Th>Status</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((m) => {
                        const when = m.sentAt ?? (m.status === 'scheduled' ? m.sendAt : null) ?? m.createdAt;
                        return (
                          <tr key={m.id} data-testid="outbox-row">
                            <Td className="whitespace-nowrap max-sm:hidden">{formatDateTime(when)}</Td>
                            <Td className="max-sm:hidden">{m.toAddress || '—'}</Td>
                            <Td>
                              <PageLink href={`${here}/${m.id}`}>{m.subject}</PageLink>
                              <span className="block text-xs text-zinc-500">
                                {[m.channel === 'sms' ? 'Text' : null, m.origin === 'custom' ? 'Written by a manager' : m.template, m.toAddress].filter(Boolean).join(' · ')}
                              </span>
                            </Td>
                            <Td>
                              <StatusBadge status={m.status} testCopy={m.testCopy} channel={m.channel} />
                              {m.status === 'scheduled' && m.sendAt ? <span className="block text-xs text-zinc-500">goes {formatDateTime(m.sendAt)}</span> : null}
                            </Td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                  <Pagination page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => hrefWith(here, searchParams, { page: String(p) })} />
                </>
              )}
            </Section>
          </>
        )}
      </Loadable>
    </div>
  );
}

const SENT_NOTE: Record<string, { tone: 'green' | 'amber' | 'red' | 'blue'; title: string }> = {
  sent: { tone: 'green', title: 'Sent.' },
  scheduled: { tone: 'blue', title: 'Saved. It goes at the time you chose.' },
  held: { tone: 'amber', title: 'Saved but not sent: see why below.' },
  failed: { tone: 'red', title: 'It could not be sent: see why below.' },
};

export async function OutboxMessagePage({ ctx, params, basePath, searchParams }: PortalPageProps) {
  const m = await getOutboxMessage(ctx, params.id ?? '');
  if (!m) return <Empty title="That email no longer exists" />;
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const write = can(ctx, P.ordersWrite) && m.channel === 'email';
  const waiting = WAITING.includes(m.status);
  const justSent = searchParams.sent ? SENT_NOTE[searchParams.sent] : null;
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader
        title={m.subject}
        description={`${m.channel === 'sms' ? 'Text' : 'Email'} to ${m.toAddress || '(no address)'}`}
        actions={
          write ? (
            <div className="flex flex-wrap gap-2">
              {waiting ? (
                <>
                  <ConfirmButton action={sendEmailNowAction.bind(null, slug, mode, m.id)} size="sm" confirmTitle="Send this email now?" confirmLabel="Send now">
                    Send now
                  </ConfirmButton>
                  <ConfirmButton action={skipEmailAction.bind(null, slug, mode, m.id)} size="sm" variant="secondary" confirmTitle="Skip this email?" confirmBody="It will not be sent." confirmLabel="Skip it">
                    Skip
                  </ConfirmButton>
                </>
              ) : null}
              {m.status === 'sent' || m.status === 'failed' || m.status === 'skipped' ? (
                <ConfirmButton action={sendAgainAction.bind(null, slug, mode, m.id)} size="sm" variant="secondary" confirmTitle="Send it again?" confirmBody="A new copy goes at once." confirmLabel="Send again">
                  Send again
                </ConfirmButton>
              ) : null}
            </div>
          ) : null
        }
      />
      {justSent ? <Note tone={justSent.tone} title={justSent.title} testId="email-result" /> : null}
      <Section title="Status">
        <Facts>
          <Fact label="Status">
            <StatusBadge status={m.status} testCopy={m.testCopy} channel={m.channel} />
          </Fact>
          <Fact label="Email">{m.origin === 'custom' ? 'Written by a manager' : m.template}</Fact>
          <Fact label="Created">{formatDateTime(m.createdAt)}</Fact>
          {m.status === 'scheduled' && m.sendAt ? <Fact label="Goes">{formatDateTime(m.sendAt)}</Fact> : null}
          {m.sentAt ? <Fact label="Sent">{formatDateTime(m.sentAt)}</Fact> : null}
          {m.sentTo ? <Fact label="Delivered to">{m.testCopy ? `${m.sentTo} (test inbox)` : m.sentTo}</Fact> : null}
          {m.orderId ? (
            <Fact label="Order">
              <PageLink href={`${basePath}/orders/${m.orderId}`}>Open the order</PageLink>
            </Fact>
          ) : null}
        </Facts>
        {m.note ? <p className="mt-3 text-sm text-zinc-700" data-testid="email-note">{m.note}</p> : null}
      </Section>
      {write && waiting ? (
        <Section title="Change it before it goes">
          <ActionForm action={editEmailAction.bind(null, slug, mode, m.id)} submitLabel="Save changes" resetOnSuccess={false}>
            <EmailFields to={m.toAddress} subject={m.subject} body={m.body} sendAt={m.status === 'scheduled' ? m.sendAt : null} showWhen={m.status === 'scheduled'} />
          </ActionForm>
        </Section>
      ) : (
        <Section title="What the customer gets">
          <div className="rounded-md border border-zinc-200 bg-white p-4" data-testid="outbox-preview">
            {/* eslint-disable-next-line @next/next/no-img-element -- a small static logo */}
            <img src="/brss/BRSS_ReceiptLogo.png" alt="" width={48} height={50} className="mb-3" />
            <p className="text-sm font-semibold">{m.subject}</p>
            <pre className="mt-2 font-sans text-sm whitespace-pre-wrap text-zinc-800">{m.body}</pre>
          </div>
        </Section>
      )}
    </div>
  );
}

function EmailFields({ to, subject, body, sendAt, showWhen }: { to: string; subject: string; body: string; sendAt: Date | null; showWhen: boolean }) {
  return (
    <div className="space-y-3">
      <Field label="To" htmlFor="em-to">
        <input id="em-to" name="to" type="email" required defaultValue={to} className={inputClass} data-testid="email-to" />
      </Field>
      <Field label="Subject" htmlFor="em-subject">
        <input id="em-subject" name="subject" required maxLength={300} defaultValue={subject} className={inputClass} data-testid="email-subject" />
      </Field>
      <Field label="Email" htmlFor="em-body" help="Plain text. Web addresses become links.">
        <textarea id="em-body" name="body" required rows={12} defaultValue={body} className={inputClass} data-testid="email-body" />
      </Field>
      {showWhen ? (
        <Field label="When it goes (New York time)" htmlFor="em-when" help="Leave blank to send it now.">
          <input id="em-when" name="sendAt" type="datetime-local" defaultValue={localInput(sendAt)} className={`${inputClass} sm:w-64`} />
        </Field>
      ) : null}
    </div>
  );
}

export async function OutboxComposePage({ ctx, basePath, searchParams }: PortalPageProps) {
  const start = await composeDefaults(ctx, searchParams.orderId || null);
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="Write an email" description={start.orderNumber ? `To the customer on order ${start.orderNumber}.` : 'To a customer.'} />
      <SendingBanner ctx={ctx} basePath={basePath} />
      <Section title="Email">
        <ActionForm action={composeEmailAction.bind(null, ctx.business.slug, ctx.environment, start.orderId)} submitLabel="Send" resetOnSuccess={false}>
          <EmailFields to={start.to} subject={start.orderNumber ? `Your BRSS order ${start.orderNumber}` : ''} body={start.body} sendAt={null} showWhen />
        </ActionForm>
      </Section>
    </div>
  );
}
