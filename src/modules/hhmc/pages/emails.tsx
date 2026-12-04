/**
 * Customer emails sent by a manager: the preview (email/:kind/:id), one sent email exactly as it
 * went out (emails/:id), and the history shown on every work request and contact.
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { NotFoundError } from '@/core/errors';
import { can } from '@/core/rbac/permissions';
import { customerName } from '@/core/records/core-entities';
import type { BusinessContext } from '@/core/tenancy/context';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { refreshEmailStatusesAction, sendCustomerEmailAction } from '../actions';
import { CORE, P } from '../permissions';
import type { hhmcCustomerEmails, CustomerEmailStatus } from '../schema';
import { customerEmailsFor, emailDraft, isEmailKind, loadCustomerEmail, type EmailKind } from '../services/email/compose';
import { mailFrom } from '../services/email/channel';
import { EmailComposer } from './email-composer';

type EmailRow = typeof hhmcCustomerEmails.$inferSelect;

const STATUS: Record<CustomerEmailStatus, { label: string; tone: 'green' | 'red' | 'amber' | 'neutral' | 'blue' }> = {
  sending: { label: 'Not confirmed', tone: 'amber' },
  sent: { label: 'Sent', tone: 'green' },
  delivered: { label: 'Delivered', tone: 'green' },
  bounced: { label: 'Bounced', tone: 'red' },
  failed: { label: 'Failed: not sent', tone: 'red' },
};

export function EmailStatusBadge({ status }: { status: CustomerEmailStatus }) {
  const s = STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

const kindOf = (value: string | undefined): EmailKind => {
  if (isEmailKind(value)) return value;
  throw new NotFoundError();
};
const KIND_LABEL: Record<string, string> = { estimate: 'estimate', invoice: 'invoice', booking: 'booking confirmation', calendar: 'calendar invite' };
const permissionOf = (kind: string) => (kind === 'estimate' ? P.estimatesWrite : kind === 'invoice' ? P.invoicesWrite : P.jobsWrite);
/** The record a sent email is about (what Resend reopens). */
const recordOf = (e: { kind: string; estimateId: string | null; invoiceId: string | null; jobId: string }) =>
  e.kind === 'booking' ? e.jobId : e.kind === 'invoice' ? e.invoiceId : e.kind === 'estimate' ? e.estimateId : null;

/** email/:kind/:id — the preview, with Send. ?resend=<email id> starts from that email. */
export async function EmailPreviewPage({ ctx, params, searchParams, basePath }: PortalPageProps) {
  const kind = kindOf(params.kind);
  const draft = await emailDraft(ctx, kind, params.id, { resendOf: searchParams.resend });
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canSend = can(ctx, CORE.notificationsWrite) && can(ctx, permissionOf(kind));
  const fileBase = `/console/${slug}/${mode}/app-file/email-preview/${kind}/${params.id}`;
  return (
    <>
      <PageHeader
        title={`${draft.resendOfId ? 'Resend' : 'Email'} ${KIND_LABEL[kind]} ${draft.title} to customer`}
        description={<Link href={`${basePath}/jobs/${draft.jobId}`} className="hover:underline">← Back to the work request</Link>}
      />
      <Card>
        <EmailComposer
          action={sendCustomerEmailAction.bind(null, slug, mode, kind, params.id)}
          initial={{ to: draft.to, cc: draft.cc, subject: draft.subject, body: draft.body }}
          attachments={draft.attachments.map((a) => ({ name: a.name, href: `${fileBase}/${a.which}.pdf` }))}
          link={draft.link}
          linkLabel={kind === 'invoice' ? "Customer's link (pay the invoice by card)" : kind === 'booking' ? "Customer's link (their signed estimate and deposit)" : "Customer's link (review, sign and pay the deposit)"}
          invites={draft.invites}
          testMode={draft.rule.mode === 'test'}
          blocked={!canSend ? 'You do not have permission to send customer emails.' : draft.rule.mode === 'blocked' ? draft.rule.reason : null}
          from={mailFrom()}
          kindLabel={KIND_LABEL[kind]}
          resendOfId={draft.resendOfId}
        />
      </Card>
    </>
  );
}

/** emails/:id — one email exactly as it was sent, with its attachments. */
export async function EmailViewPage({ ctx, params, basePath }: PortalPageProps) {
  const { email, customer, storedFileIds } = await loadCustomerEmail(ctx, params.id);
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const recordId = recordOf(email);
  const canResend = can(ctx, CORE.notificationsWrite) && can(ctx, permissionOf(email.kind));
  return (
    <>
      <PageHeader
        title={email.subject}
        description={
          <>
            <Link href={`${basePath}/jobs/${email.jobId}`} className="hover:underline">← Work request</Link>
            {' · '}
            <Link href={`${basePath}/contacts/${email.customerId}`} className="hover:underline">{customerName(customer)}</Link>
          </>
        }
        actions={
          <>
            <EmailStatusBadge status={email.status} />
            {canResend && recordId ? (
              <Link href={`${basePath}/email/${email.kind}/${recordId}?resend=${email.id}`} className="inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium hover:bg-zinc-50 sm:h-8" data-testid="resend-email">
                Resend…
              </Link>
            ) : null}
          </>
        }
      />
      <Card>
        {email.error && email.status === 'sent' ? (
          <p role="alert" className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{email.error}</p>
        ) : null}
        {email.status === 'failed' || email.status === 'bounced' ? (
          <p role="alert" className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="email-error">
            {email.status === 'failed' ? 'This email was NOT sent. ' : 'This email bounced: the customer did not get it. '}
            {email.error}
          </p>
        ) : null}
        {email.status === 'sending' ? (
          <p className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            The mail provider never confirmed this email. Check the Sent folder of {email.fromAddress} before sending it again.
          </p>
        ) : null}
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[7rem_1fr]">
          <dt className="text-zinc-500">Sent</dt>
          <dd>{`${formatDateTime(email.sentAt ?? email.createdAt)} (Eastern) by ${email.sentByName}`}</dd>
          <dt className="text-zinc-500">From</dt>
          <dd>{email.fromAddress}</dd>
          <dt className="text-zinc-500">To</dt>
          <dd data-testid="email-to">{email.toAddresses.join(', ')}</dd>
          {email.ccAddresses.length ? (
            <>
              <dt className="text-zinc-500">CC</dt>
              <dd>{email.ccAddresses.join(', ')}</dd>
            </>
          ) : null}
          {email.testMode ? (
            <>
              <dt className="text-zinc-500">Test mode</dt>
              <dd>
                {email.requestedTo.join(',') === email.toAddresses.join(',')
                  ? 'Yes: marked [TEST]'
                  : `Sent to the test inbox (before Dec 2026). Typed in To: ${email.requestedTo.join(', ')}${email.requestedCc.length ? `; CC: ${email.requestedCc.join(', ')}` : ''}`}
              </dd>
            </>
          ) : null}
          <dt className="text-zinc-500">Type</dt>
          <dd className="capitalize">{KIND_LABEL[email.kind] ?? email.kind}</dd>
          <dt className="text-zinc-500">Subject</dt>
          <dd>{email.subject}</dd>
          <dt className="text-zinc-500">Attachments</dt>
          <dd>
            <ul data-testid="sent-attachments">
              {email.attachments.map((a, i) => (
                <li key={`${a.fileId}-${i}`}>
                  {a.fileId && storedFileIds.has(a.fileId) && can(ctx, CORE.filesRead) ? (
                    <a href={`/console/${slug}/${mode}/files/${a.fileId}`} target="_blank" rel="noopener noreferrer" className="underline">
                      {a.filename}
                    </a>
                  ) : (
                    a.filename
                  )}
                  <span className="text-xs text-zinc-500">{` (${Math.max(1, Math.round(a.bytes / 1024))} KB)`}</span>
                </li>
              ))}
            </ul>
          </dd>
        </dl>
        <pre className="mt-4 rounded-md border border-zinc-200 bg-zinc-50 p-3 font-sans text-sm whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="email-body">
          {email.body}
        </pre>
      </Card>
    </>
  );
}

/** An automatic or older email from the send log: listed, but there is no copy to open. */
export type LoggedEmail = { id: string; createdAt: Date; recipient: string; subject: string; status: string; adapter: string; error: string | null };

/**
 * The work request's emails, for its side column: one short line each, newest first. Emails a
 * manager sent open their exact copy (with Resend and any error there); automatic ones are listed.
 */
export async function JobEmailList({ ctx, basePath, jobId, logged }: { ctx: BusinessContext; basePath: string; jobId: string; logged: LoggedEmail[] | null }) {
  const sent = (await customerEmailsFor(ctx, { jobId })) ?? [];
  const items = [
    ...sent.map((r) => ({ key: r.id, at: r.sentAt ?? r.createdAt, subject: r.subject, to: r.toAddresses.join(', '), href: `${basePath}/emails/${r.id}`, status: <EmailStatusBadge status={r.status} /> })),
    ...(logged ?? []).map((m) => ({
      key: m.id,
      at: m.createdAt,
      subject: m.subject,
      to: m.recipient,
      href: null,
      status: m.status === 'failed' ? <Badge tone="red">Not sent</Badge> : m.adapter === 'console-email' ? <Badge tone="neutral">Held (test)</Badge> : <Badge tone="green">Sent</Badge>,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  if (items.length === 0) return <p className="text-sm text-zinc-500">None yet.</p>;
  const canCheck = can(ctx, P.jobsWrite) && sent.some((r) => r.status === 'sent' || r.status === 'sending');
  return (
    <>
      <ul className="divide-y divide-zinc-100 text-sm" data-testid="job-emails">
        {items.map((i) => (
          <li key={i.key} className="py-1.5">
            <div className="flex items-start justify-between gap-2">
              {i.href ? (
                <Link href={i.href} className="min-w-0 font-medium underline-offset-2 hover:underline">{i.subject}</Link>
              ) : (
                <span className="min-w-0">{i.subject}</span>
              )}
              <span className="shrink-0">{i.status}</span>
            </div>
            <span className="block truncate text-xs text-zinc-500">{`${formatDateTime(i.at)} · ${i.to}`}</span>
          </li>
        ))}
      </ul>
      {canCheck ? (
        <div className="mt-2">
          <ConfirmButton action={refreshEmailStatusesAction.bind(null, ctx.business.slug, ctx.environment, jobId, null)}>Check status</ConfirmButton>
        </div>
      ) : null}
    </>
  );
}

/** The history card on a work request (jobId) or a contact (customerId). */
export async function EmailHistory({ ctx, basePath, jobId, customerId }: { ctx: BusinessContext; basePath: string; jobId?: string; customerId?: string }) {
  const rows = await customerEmailsFor(ctx, { jobId, customerId });
  if (rows === null) return null;
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canCheck = can(ctx, P.jobsWrite) && rows.some((r) => r.status === 'sent' || r.status === 'sending');
  return (
    <Card
      title="Email history"
      description="Estimate and invoice emails sent by a manager. Times are Eastern."
      actions={canCheck ? <ConfirmButton action={refreshEmailStatusesAction.bind(null, slug, mode, jobId ?? null, customerId ?? null)}>Check status</ConfirmButton> : null}
      flush
    >
      {rows.length === 0 ? (
        <EmptyState title="No emails sent yet." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Date and time</Th>
              <Th>By</Th>
              <Th>To</Th>
              <Th>Subject</Th>
              <Th>Type</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody data-testid="email-history">
            {rows.map((r: EmailRow) => (
              <tr key={r.id}>
                <Td className="whitespace-nowrap">{formatDateTime(r.sentAt ?? r.createdAt)}</Td>
                <Td>{r.sentByName}</Td>
                <Td className="max-w-48 break-words">
                  {r.toAddresses.join(', ')}
                  {r.ccAddresses.length ? <span className="block text-xs text-zinc-500">{`CC ${r.ccAddresses.join(', ')}`}</span> : null}
                </Td>
                <Td className="max-w-64">{r.subject}</Td>
                <Td className="capitalize">{KIND_LABEL[r.kind] ?? r.kind}</Td>
                <Td>
                  <EmailStatusBadge status={r.status} />
                  {r.error ? <span className="mt-1 block max-w-56 text-xs text-red-700">{r.error}</span> : null}
                </Td>
                <Td className="whitespace-nowrap">
                  <Link href={`${basePath}/emails/${r.id}`} className="inline-flex min-h-11 items-center underline sm:min-h-0">View email</Link>
                  {recordOf(r) ? (
                    <>
                      {' · '}
                      <Link href={`${basePath}/email/${r.kind}/${recordOf(r)}?resend=${r.id}`} className="inline-flex min-h-11 items-center underline sm:min-h-0">Resend</Link>
                    </>
                  ) : null}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
