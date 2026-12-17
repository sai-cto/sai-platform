/** RESIDENT PORTAL › Announcements, Documents, and Who can sign in. */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime } from '@/ui/format';
import { Card, EmptyState, Field, inputClass, PageHeader, Table, Td, Th } from '@/ui/layout';
import { P } from '../permissions';
import { ANNOUNCEMENT_KINDS, listAnnouncements } from '../portal/announcements';
import { DOCUMENT_KINDS, kindLabel, listSharedDocuments } from '../portal/documents';
import { FAILED_DAYS, failedEmails, mailSteps, residentMailbox } from '../portal/mail';
import { ACCESS_FILTERS, filterAccess, portalAccess, type AccessFilter } from '../portal/office-accounts';
import { fillTestModeAction, publishAnnouncementAction, sendTestEmailAction, setPortalAccessAction, shareDocumentAction, withdrawAnnouncementAction, withdrawDocumentAction } from '../portal/office-actions';
import { leaseChoices, propertyChoices } from '../portal/office-lists';
import { OpenPortalButton } from './open-portal-button';
import { Chips, formatDay, PageLink, ROLE_LABELS, Select } from './parts';
import { PortalTabs } from './portal-parts';

export async function PortalAnnouncementsPage({ ctx, basePath }: PortalPageProps) {
  const canWrite = can(ctx, P.portalWrite);
  const { rows, properties } = await withScope(ctx, P.portalRead, async (s) => ({ rows: await listAnnouncements(s), properties: await propertyChoices(s) }));
  const slug = ctx.business.slug;
  return (
    <div className="space-y-4">
      <PageHeader title="Resident portal" description="News for everyone living in a building. It shows in the portal right away." />
      <PortalTabs ctx={ctx} basePath={basePath} current="announcements" />
      {canWrite ? (
        <Card title="New announcement">
          <ActionForm action={publishAnnouncementAction.bind(null, slug, ctx.environment)} submitLabel="Publish" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Title" htmlFor="an-title" className="sm:col-span-3"><input id="an-title" name="title" required maxLength={120} placeholder="Water off on Tuesday, 9 to 11 AM" className={inputClass} /></Field>
            <Field label="What residents should know" htmlFor="an-body" className="sm:col-span-3"><textarea id="an-body" name="body" required rows={4} maxLength={5000} className={`${inputClass} h-auto`} /></Field>
            <Field label="Kind" htmlFor="an-kind"><Select id="an-kind" name="kind" defaultValue="general">{ANNOUNCEMENT_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select></Field>
            <Field label="Who sees it" htmlFor="an-property"><Select id="an-property" name="propertyId" defaultValue=""><option value="">All buildings</option>{properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
            <Field label="On the home page until (optional)" htmlFor="an-until"><input id="an-until" name="showUntil" type="date" className={inputClass} /></Field>
            <label htmlFor="an-email" className="flex min-h-9 items-center gap-2 text-sm sm:col-span-3"><input id="an-email" name="email" type="checkbox" className="size-4" /> Also send it by email</label>
          </ActionForm>
        </Card>
      ) : null}
      <Card title="Published" flush>
        {rows.length === 0 ? <EmptyState title="Nothing published yet" /> : (
          <Table>
            <thead><tr><Th>Announcement</Th><Th>Kind</Th><Th>Who sees it</Th><Th>Published</Th><Th>Home page until</Th>{canWrite ? <Th><span className="sr-only">Take down</span></Th> : null}</tr></thead>
            <tbody>
              {rows.map(({ announcement: a, property }) => (
                <tr key={a.id}>
                  <Td className="max-w-md"><span className="font-medium">{a.title}</span><span className="line-clamp-2 text-zinc-500">{a.body}</span></Td>
                  <Td><Badge tone={a.kind === 'urgent' ? 'red' : 'neutral'}>{ANNOUNCEMENT_KINDS.find((k) => k.key === a.kind)?.label ?? a.kind}</Badge></Td>
                  <Td>{property ?? 'All buildings'}</Td>
                  <Td className="whitespace-nowrap">{formatDateTime(a.publishedAt)}</Td>
                  <Td className="whitespace-nowrap">{a.showUntil ? formatDay(a.showUntil) : 'Not set'}</Td>
                  {canWrite ? <Td className="text-right"><ConfirmButton action={withdrawAnnouncementAction.bind(null, slug, ctx.environment, a.id)} confirmTitle="Take this announcement down?" confirmBody="Residents no longer see it. Emails already sent stay sent." confirmLabel="Take down" variant="ghost">Take down</ConfirmButton></Td> : null}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

export async function PortalDocumentsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const canWrite = can(ctx, P.portalWrite);
  const { rows, properties, leases } = await withScope(ctx, P.portalRead, async (s) => ({ rows: await listSharedDocuments(s), properties: await propertyChoices(s), leases: canWrite ? await leaseChoices(s) : [] }));
  const slug = ctx.business.slug;
  const filesBase = basePath.replace(/\/app$/, '/files');
  return (
    <div className="space-y-4">
      <PageHeader title="Resident portal" description="Files residents can open. A lease is only ever shown to the people on it." />
      <PortalTabs ctx={ctx} basePath={basePath} current="documents" />
      {canWrite ? (
        <Card title="Share a document">
          <ActionForm action={shareDocumentAction.bind(null, slug, ctx.environment)} submitLabel="Share" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Title" htmlFor="doc-title"><input id="doc-title" name="title" required maxLength={150} placeholder="Signed lease 2026–27" className={inputClass} /></Field>
            <Field label="Kind" htmlFor="doc-kind"><Select id="doc-kind" name="kind" defaultValue="lease">{DOCUMENT_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select></Field>
            <Field label="Who can open it" htmlFor="doc-audience">
              <Select id="doc-audience" name="audience" required defaultValue={leases.some((l) => l.id === searchParams.lease) ? `lease:${searchParams.lease}` : ''}>
                <option value="" disabled>Choose</option>
                <optgroup label="One lease">{leases.map((l) => <option key={l.id} value={`lease:${l.id}`}>{l.label}</option>)}</optgroup>
                <optgroup label="Everyone living there">{properties.map((p) => <option key={p.id} value={`property:${p.id}`}>{p.name}</option>)}<option value="all">All buildings</option></optgroup>
              </Select>
            </Field>
            <Field label="File (PDF, JPEG or PNG, up to 10 MB)" htmlFor="doc-file"><input id="doc-file" name="file" type="file" required accept="application/pdf,image/jpeg,image/png" className={inputClass} /></Field>
          </ActionForm>
        </Card>
      ) : null}
      <Card title="Shared now" flush>
        {rows.length === 0 ? <EmptyState title="Nothing shared yet" /> : (
          <Table>
            <thead><tr><Th>Document</Th><Th>Kind</Th><Th>Who can open it</Th><Th>Shared</Th>{canWrite ? <Th><span className="sr-only">Stop sharing</span></Th> : null}</tr></thead>
            <tbody>
              {rows.map(({ document: d, property, unit }) => (
                <tr key={d.id}>
                  <Td>{can(ctx, 'files.read') ? <a className="font-medium underline-offset-4 hover:underline" href={`${filesBase}/${d.fileId}`} target="_blank" rel="noreferrer">{d.title}</a> : d.title}</Td>
                  <Td>{kindLabel(d.kind)}</Td>
                  <Td>{d.leaseId ? <PageLink href={`${basePath}/leases/${d.leaseId}`}>Lease for {unit}</PageLink> : (property ?? 'All buildings')}</Td>
                  <Td className="whitespace-nowrap">{formatDateTime(d.createdAt)}</Td>
                  {canWrite ? <Td className="text-right"><ConfirmButton action={withdrawDocumentAction.bind(null, slug, ctx.environment, d.id)} confirmTitle="Stop sharing this document?" confirmBody="Residents can no longer open it. The file itself is kept." confirmLabel="Stop sharing" variant="ghost">Stop sharing</ConfirmButton></Td> : null}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

const ACCESS_LABELS: Record<AccessFilter, string> = { all: 'Everyone', joined: 'Has signed in', waiting: 'Not yet', 'no-email': 'No email', shared: 'Shared email', off: 'Switched off' };

export async function PortalAccessPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/portal/access`;
  const filter = ACCESS_FILTERS.find((f) => f === searchParams.show) ?? 'all';
  const { people, failed } = await withScope(ctx, P.portalRead, async (s) => ({ people: await portalAccess(s), failed: await failedEmails(s) }));
  const rows = filterAccess(people, filter);
  const canWrite = can(ctx, P.portalWrite);
  const bind = [ctx.business.slug, ctx.environment] as const;
  const testing = ctx.environment === 'sandbox';
  return (
    <div className="space-y-4">
      <PageHeader title="Resident portal" description="Anyone on a lease can sign in with the email on their record. There is nothing to invite: change the email on the person, and the sign-in changes with it." />
      <PortalTabs ctx={ctx} basePath={basePath} current="access" />
      {testing ? null : <EmailStatus ctx={ctx} failed={failed} />}
      <Chips current={filter} items={ACCESS_FILTERS.map((key) => ({ key, label: ACCESS_LABELS[key], count: filterAccess(people, key).length, href: key === 'all' ? here : `${here}?show=${key}` }))} />
      <Card flush>
        {testing && people.length === 0 ? (
          <EmptyState title="Test mode is empty" action={can(ctx, 'business.sandbox.reset') ? <ConfirmButton action={fillTestModeAction.bind(null, ctx.business.slug)} variant="primary">Fill test mode</ConfirmButton> : undefined}>Fill it with a made-up building and residents to try the portal. Live data is not touched.</EmptyState>
        ) : rows.length === 0 ? <EmptyState title="Nobody here" /> : (
          <Table>
            <thead><tr><Th>Name</Th><Th>Unit</Th><Th>Role</Th><Th>Email</Th><Th>Last sign-in</Th>{canWrite ? <Th><span className="sr-only">Access</span></Th> : null}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.personId}>
                  <Td><PageLink href={`${basePath}/people/${r.personId}`}>{r.name}</PageLink></Td>
                  <Td><PageLink href={`${basePath}/leases/${r.leaseId}`}>{r.unitName}</PageLink></Td>
                  <Td>{ROLE_LABELS[r.role]}</Td>
                  <Td>{r.email ?? <Badge tone="amber">No email: can’t sign in</Badge>}</Td>
                  <Td className="whitespace-nowrap">{r.disabled ? <Badge tone="red">Switched off</Badge> : r.lastSignInAt ? formatDateTime(r.lastSignInAt) : 'Not yet'}</Td>
                  {canWrite ? (
                    <Td className="space-x-2 text-right whitespace-nowrap">
                      {testing && r.email && !r.disabled && !r.sharesEmail ? <OpenPortalButton slug={bind[0]} mode={bind[1]} personId={r.personId} name={r.name} /> : null}
                      {r.accountId ? (
                        r.disabled ? <ConfirmButton action={setPortalAccessAction.bind(null, ...bind, r.accountId, true)} variant="ghost">Switch on</ConfirmButton>
                          : <ConfirmButton action={setPortalAccessAction.bind(null, ...bind, r.accountId, false)} confirmTitle={`Switch off ${r.name}’s access?`} confirmBody="They are signed out at once and can’t sign in again until you switch it back on. Their autopay stops too." confirmLabel="Switch off" variant="ghost">Switch off</ConfirmButton>
                      ) : null}
                    </Td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

/** Residents sign in with an emailed code, so whether email works belongs beside who can sign in. */
function EmailStatus({ ctx, failed }: { ctx: BusinessContext; failed: number }) {
  const steps = mailSteps();
  const ready = steps.every((step) => step.done);
  const connected = residentMailbox();
  return (
    <Card title={ready ? 'Email to residents is on' : 'Email to residents is off'} description={ready ? `Sign-in codes and notices go out from ${connected?.from}. Replies arrive there.` : 'Until both are done, sign-in codes and notices are written down but not sent.'} tone={ready ? 'emerald' : 'amber'}>
      <ul className="space-y-1 text-sm">
        {steps.map((step) => <li key={step.label} className="flex items-center gap-2"><Badge tone={step.done ? 'green' : 'neutral'}>{step.done ? 'Done' : 'To do'}</Badge> {step.label}</li>)}
      </ul>
      {failed ? <p className="mt-2 text-sm text-red-700">{failed === 1 ? '1 email' : `${failed} emails`} could not be sent in the last {FAILED_DAYS} days.</p> : null}
      {connected && can(ctx, P.portalWrite) ? <div className="mt-3"><ActionForm action={sendTestEmailAction.bind(null, ctx.business.slug, ctx.environment)} submitLabel="Send me a test email" submitVariant="secondary">{null}</ActionForm></div> : null}
    </Card>
  );
}
