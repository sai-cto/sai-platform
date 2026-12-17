/** CLIENTS: the list, and one client's whole picture (people, what they buy, what we run, logins, money, timeline, README). */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatMoney, formatRelative } from '@/ui/format';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th } from '@/ui/layout';
import { addAssetAction, addContactAction, addEngagementAction, addInvoiceAction, addNoteAction, addVaultRefAction, createClientAction, removeContactAction, updateClientAction, updateContactAction, updateEngagementAction, updateReadmeAction } from '../actions';
import { P } from '../permissions';
import { ASSET_KINDS, CLIENT_KINDS, ENGAGEMENT_KINDS, ENGAGEMENT_STATUSES, NOTE_KINDS, daysBetween, engagementMrr, isOverdue, labelOf, monthlyCents, rotationDue } from '../rules';
import { clientCounts, getClient, listClients, teamFor } from '../services/clients';
import { todayFor } from '../services/common';
import { providerNames, vaultChoices } from '../services/estate';
import { DialogButton } from './dialog-button';
import { AssetForm, ClientForm, ContactForm, EngagementForm, InvoiceForm, VaultForm } from './forms';
import { BackLink, Chips, ClientStatusBadge, Fact, Facts, InvoiceBadge, LineTags, Mono, NoSecretsHint, OutsideLink, PageLink, SearchBox, Select, StateDot, TextArea, When, formatDay, hrefWith, perMonth, SeenAt } from './parts';

export async function ClientsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const params = { show: searchParams.show, q: searchParams.q, owner: searchParams.owner };
  const today = todayFor(ctx);
  const { rows, counts } = await withScope(ctx, P.clientsRead, async (s) => ({ rows: await listClients(s, params), counts: await clientCounts(s) }));
  const team = can(ctx, P.clientsWrite) ? await teamFor(ctx) : [];
  const base = `${basePath}/clients`;
  const show = params.show ?? 'current';
  const money = can(ctx, P.moneyRead);
  const chips = [
    { key: 'current', label: 'Current', count: counts.current },
    { key: 'active', label: 'Active', count: counts.active ?? 0 },
    { key: 'prospect', label: 'Prospects', count: counts.prospect ?? 0 },
    { key: 'unowned', label: 'No owner or backup', count: counts.unowned },
    { key: 'former', label: 'Former', count: counts.former ?? 0 },
    { key: 'all', label: 'All', count: counts.all },
  ];
  return (
    <>
      <PageHeader
        title="Clients"
        description="Every client relationship: who owns it, what we run for them and what they pay."
        actions={can(ctx, P.clientsWrite) ? <DialogButton label="Add client" title="Add a client" variant="primary" testId="add-client"><ClientForm action={createClientAction.bind(null, ctx.business.slug, ctx.environment)} team={team} submitLabel="Add client" /></DialogButton> : null}
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Chips current={show} items={chips.map((c) => ({ ...c, href: hrefWith(base, params, { show: c.key === 'current' ? undefined : c.key }) }))} />
        <SearchBox action={base} params={params} placeholder="Name, website or owner" label="Search clients" />
      </div>
      {params.owner ? <p className="mb-3 text-sm text-zinc-700">Owned or backed up by <strong>{params.owner}</strong> · <Link className="underline" href={hrefWith(base, params, { owner: undefined })}>everyone</Link></p> : null}
      <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
        {rows.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Client</Th>
                <Th>Status</Th>
                <Th>Owner / backup</Th>
                {money ? <Th>Lines</Th> : null}
                <Th className="text-right">Assets</Th>
                <Th>Monitors</Th>
                {money ? <Th className="text-right">MRR</Th> : null}
                {money ? <Th className="text-right">Owed</Th> : null}
                <Th>Last contact</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} data-testid="client-row">
                  <Td>
                    <PageLink href={`${base}/${c.id}`}>{c.name}</PageLink>
                    <span className="block text-xs text-zinc-600">{labelOf(CLIENT_KINDS, c.kind)}</span>
                  </Td>
                  <Td><ClientStatusBadge status={c.status} /></Td>
                  <Td className="text-sm">
                    {c.owner ? <Link className="hover:underline" href={hrefWith(base, params, { owner: c.owner })}>{c.owner}</Link> : <span className="font-semibold text-amber-800">No owner</span>}
                    <span className="block text-xs text-zinc-600">{c.backup ?? <span className="font-semibold text-amber-800">no backup</span>}</span>
                  </Td>
                  {money ? <Td><LineTags lines={c.money?.lines ?? []} /></Td> : null}
                  <Td className="text-right tabular-nums">{c.assets || '—'}</Td>
                  <Td>
                    {c.monitors.total ? (
                      <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
                        <StateDot state={c.monitors.state} />
                        {c.monitors.down ? <span className="font-semibold text-red-700">{c.monitors.down} down</span> : c.monitors.warn ? <span className="text-amber-800">{c.monitors.warn} warning</span> : <span className="text-zinc-600">{c.monitors.total} ok</span>}
                      </span>
                    ) : <span className="text-zinc-500">—</span>}
                  </Td>
                  {money ? <Td className="text-right tabular-nums">{perMonth(c.money?.mrrCents ?? 0)}</Td> : null}
                  {money ? <Td className={`text-right tabular-nums ${c.money?.owedCents ? 'font-semibold' : ''}`}>{c.money?.owedCents ? formatMoney(c.money.owedCents) : '—'}</Td> : null}
                  <Td className="text-sm whitespace-nowrap">{c.lastContactOn ? <>{formatDay(c.lastContactOn)}<span className="block text-xs text-zinc-600">{`${daysBetween(c.lastContactOn, today)} days ago`}</span></> : <span className="text-zinc-500">—</span>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState title="No clients here">{params.q ? 'Nothing matches that search.' : 'Add the first client with the button above.'}</EmptyState>
        )}
      </div>
    </>
  );
}

export async function ClientPage({ ctx, basePath, params }: PortalPageProps) {
  const d = await withScope(ctx, P.clientsRead, (s) => getClient(s, params.id));
  const { client } = d;
  const today = todayFor(ctx);
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canWrite = can(ctx, P.clientsWrite);
  const canEstate = can(ctx, P.estateWrite);
  const canMoney = can(ctx, P.moneyWrite);
  const team = canWrite || canEstate ? await teamFor(ctx) : [];
  const extra = canEstate ? await withScope(ctx, P.estateRead, async (s) => ({ vault: await vaultChoices(s, client.id), providers: await providerNames(s) })) : { vault: [], providers: [] };
  const mrr = d.engagements.reduce((n, e) => n + engagementMrr(e), 0);
  const cost = d.assets.filter((a) => a.accountOwner === 'sai').reduce((n, a) => n + monthlyCents(a.costCents, a.costInterval), 0);
  const owed = d.invoices.filter((i) => i.status === 'sent').reduce((n, i) => n + i.amountCents - i.paidCents, 0);
  const monitorsOf = (assetId: string) => d.monitors.filter((m) => m.assetId === assetId && m.enabled);

  return (
    <>
      <BackLink href={`${basePath}/clients`}>Clients</BackLink>
      <PageHeader
        title={client.name}
        description={<span className="flex flex-wrap items-center gap-2"><ClientStatusBadge status={client.status} /><span>{labelOf(CLIENT_KINDS, client.kind)}</span>{client.website ? <OutsideLink href={client.website}>{client.website.replace(/^https?:\/\//, '')}</OutsideLink> : null}</span>}
        actions={canWrite ? <DialogButton label="Edit client" title={`Edit ${client.name}`} testId="edit-client"><ClientForm action={updateClientAction.bind(null, slug, mode, client.id)} row={client} team={team} submitLabel="Save" /></DialogButton> : null}
      />

      <Card className="mb-4">
        <Facts>
          <Fact label="Owner">{client.owner ?? <span className="font-semibold text-amber-800">Nobody</span>}</Fact>
          <Fact label="Backup">{client.backup ?? <span className="font-semibold text-amber-800">Nobody</span>}</Fact>
          <Fact label="Client since">{formatDay(client.startedOn)}</Fact>
          <Fact label="Last contact">{client.lastContactOn ? `${formatDay(client.lastContactOn)} (${daysBetween(client.lastContactOn, today)} days ago)` : 'None recorded'}</Fact>
          {d.canSeeMoney ? <Fact label="Recurring revenue">{perMonth(mrr)}</Fact> : null}
          {d.canSeeMoney ? <Fact label="Costs us">{perMonth(cost)}</Fact> : null}
          {d.canSeeMoney ? <Fact label="Margin">{mrr || cost ? <span className={mrr - cost < 0 ? 'font-semibold text-red-700' : ''}>{perMonth(mrr - cost)}</span> : '—'}</Fact> : null}
          {d.canSeeMoney ? <Fact label="Owed to us">{owed ? formatMoney(owed) : '—'}</Fact> : null}
        </Facts>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          {d.canSeeEstate ? (
            <Card
              title="Estate"
              description="Everything we built or manage for them."
              tone="sky"
              flush
              actions={canEstate ? <DialogButton label="Add asset" title={`Add an asset for ${client.name}`} wide testId="add-asset"><AssetForm action={addAssetAction.bind(null, slug, mode, client.id)} vault={extra.vault} team={team} providers={extra.providers} idPrefix="new-asset" submitLabel="Add asset" /></DialogButton> : null}
            >
              {d.assets.length ? (
                <Table>
                  <thead><tr><Th>Asset</Th><Th>Kind</Th><Th>Provider</Th><Th>Account</Th><Th>Login</Th><Th>Renews</Th><Th>Monitors</Th></tr></thead>
                  <tbody>
                    {d.assets.map((a) => {
                      const mine = monitorsOf(a.id);
                      return (
                        <tr key={a.id}>
                          <Td><PageLink mono href={`${basePath}/estate/${a.id}`}>{a.name}</PageLink></Td>
                          <Td className="text-sm">{labelOf(ASSET_KINDS, a.kind)}</Td>
                          <Td className="text-sm">{a.provider ?? '—'}</Td>
                          <Td className="text-sm">{a.accountOwner === 'sai' ? <Badge tone="violet">SAI</Badge> : 'Client'}</Td>
                          <Td className="text-sm">{a.vaultRefId ? <span className="text-emerald-800">✓ Dashlane</span> : a.accountOwner === 'sai' ? <span className="font-semibold text-amber-800">Missing</span> : <span className="text-zinc-500">—</span>}</Td>
                          <Td className="text-sm"><When day={a.renewsOn} today={today} warnDays={30} /></Td>
                          <Td>{mine.length ? <span className="inline-flex gap-1">{mine.map((m) => <StateDot key={m.id} state={m.state} label={`${m.kind}: ${m.state}`} />)}</span> : <span className="text-zinc-500">—</span>}</Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              ) : <EmptyState title="Nothing in the estate yet">Add their site, domain, email and the accounts we manage.</EmptyState>}
            </Card>
          ) : null}

          {d.canSeeMoney ? (
            <Card title="Engagements" description="What they buy from us." tone="emerald" flush actions={canMoney ? <DialogButton label="Add engagement" title="Add an engagement" wide testId="add-engagement"><EngagementForm action={addEngagementAction.bind(null, slug, mode, client.id)} idPrefix="new-eng" submitLabel="Add engagement" /></DialogButton> : null}>
              {d.engagements.length ? (
                <Table>
                  <thead><tr><Th>Engagement</Th><Th>Status</Th><Th className="text-right">One-time</Th><Th className="text-right">Recurring</Th><Th>Renews</Th><Th /></tr></thead>
                  <tbody>
                    {d.engagements.map((e) => (
                      <tr key={e.id}>
                        <Td>{e.name}<span className="block text-xs text-zinc-600">{labelOf(ENGAGEMENT_KINDS, e.kind)}{e.includedHours ? ` · ${e.includedHours} h/mo included` : ''}{e.hourlyRateCents ? ` · ${formatMoney(e.hourlyRateCents)}/h` : ''}</span></Td>
                        <Td><Badge tone={e.status === 'active' ? 'green' : e.status === 'proposed' ? 'blue' : 'neutral'}>{labelOf(ENGAGEMENT_STATUSES, e.status)}</Badge></Td>
                        <Td className="text-right tabular-nums">{e.oneTimeCents ? formatMoney(e.oneTimeCents) : '—'}</Td>
                        <Td className="text-right tabular-nums">{e.recurringCents ? `${formatMoney(e.recurringCents)}/${e.interval === 'year' ? 'yr' : 'mo'}` : '—'}</Td>
                        <Td className="text-sm"><When day={e.renewsOn} today={today} warnDays={30} /></Td>
                        <Td>{canMoney ? <DialogButton label="Edit" title={`Edit ${e.name}`} wide testId={`edit-eng-${e.id}`}><EngagementForm action={updateEngagementAction.bind(null, slug, mode, e.id)} row={e} idPrefix={`eng-${e.id}`} submitLabel="Save" /></DialogButton> : null}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              ) : <EmptyState title="Nothing sold yet">Add the build, care plan, package or licence they buy.</EmptyState>}
            </Card>
          ) : null}

          {d.canSeeMoney ? (
            <Card title="Invoices" tone="emerald" flush actions={canMoney ? <DialogButton label="Add invoice" title="Add a one-off invoice"><InvoiceForm action={addInvoiceAction.bind(null, slug, mode, client.id)} /></DialogButton> : null}>
              {d.invoices.length ? (
                <Table>
                  <thead><tr><Th>Invoice</Th><Th>For</Th><Th className="text-right">Amount</Th><Th>Status</Th><Th>Due</Th></tr></thead>
                  <tbody>
                    {d.invoices.map((i) => (
                      <tr key={i.id}>
                        <Td><PageLink mono href={`${basePath}/money/invoices/${i.id}`}>{i.number}</PageLink></Td>
                        <Td className="text-sm">{i.description}</Td>
                        <Td className="text-right tabular-nums">{formatMoney(i.amountCents)}</Td>
                        <Td><InvoiceBadge status={i.status} overdue={isOverdue(i, today)} /></Td>
                        <Td className="text-sm">{formatDay(i.dueOn)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              ) : <EmptyState title="No invoices yet" />}
            </Card>
          ) : null}

          <Card title="README" description="How their setup works and what the next person must know. Plain text." tone="violet">
            {canWrite ? (
              <ActionForm action={updateReadmeAction.bind(null, slug, mode, client.id)} submitLabel="Save README" submitVariant="secondary" resetOnSuccess={false}>
                <SeenAt row={client} />
                <label className="sr-only" htmlFor="readme">README</label>
                <TextArea id="readme" name="readme" rows={10} defaultValue={client.readme} maxLength={20000} placeholder={'Where things are, how a deploy works, who to call, quirks.\nLogins: say which Dashlane item, never the password.'} />
                <div className="mt-2"><NoSecretsHint /></div>
              </ActionForm>
            ) : client.readme ? <pre className="font-mono text-sm whitespace-pre-wrap text-zinc-800">{client.readme}</pre> : <p className="text-sm text-zinc-600">No README yet.</p>}
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card title="People" tone="neutral" actions={canWrite ? <DialogButton label="Add" title="Add a contact" testId="add-contact"><ContactForm action={addContactAction.bind(null, slug, mode, client.id)} idPrefix="new-contact" submitLabel="Add contact" /></DialogButton> : null}>
            {d.contacts.length ? (
              <ul className="space-y-3">
                {d.contacts.map((p) => {
                  const ending = p.endsOn && daysBetween(today, p.endsOn) <= 14;
                  return (
                    <li key={p.id} className="text-sm">
                      <p className="flex flex-wrap items-center gap-1.5 font-medium text-zinc-900">
                        {p.name}
                        {p.isPrimary ? <Badge tone="blue">Main</Badge> : null}
                        {p.isBilling ? <Badge>Billing</Badge> : null}
                        {ending ? <Badge tone="amber">{`term ends ${formatDay(p.endsOn)}`}</Badge> : null}
                      </p>
                      <p className="text-zinc-600">{[p.role, p.email, p.phone].filter(Boolean).join(' · ') || '—'}</p>
                      {canWrite ? (
                        <div className="mt-1 flex gap-2">
                          <DialogButton label="Edit" title={`Edit ${p.name}`} testId={`edit-contact-${p.id}`}><ContactForm action={updateContactAction.bind(null, slug, mode, p.id)} row={p} idPrefix={`contact-${p.id}`} submitLabel="Save" /></DialogButton>
                          <ConfirmButton action={removeContactAction.bind(null, slug, mode, p.id)} confirmTitle={`Remove ${p.name}?`} confirmBody="They can be brought back from the Data section." confirmLabel="Remove" variant="ghost">Remove</ConfirmButton>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : <p className="text-sm text-zinc-600">No contacts yet.</p>}
          </Card>

          {d.canSeeEstate ? (
            <Card title="Logins (Dashlane)" description="Where each login is. Never the login itself." tone="amber" actions={canEstate ? <DialogButton label="Add" title="Add a Dashlane reference" testId="add-vault"><VaultForm action={addVaultRefAction.bind(null, slug, mode)} clients={[]} team={team} idPrefix="client-vault" submitLabel="Add reference" fixedClientId={client.id} /></DialogButton> : null}>
              {d.vault.length ? (
                <ul className="space-y-2.5 text-sm">
                  {d.vault.map((v) => {
                    const due = rotationDue(v);
                    return (
                      <li key={v.id}>
                        <PageLink href={`${basePath}/vault/${v.id}`}>{v.label}</PageLink>
                        <p className="text-zinc-600"><Mono>{v.dashlaneItem}</Mono>{v.dashlaneCollection ? ` · ${v.dashlaneCollection}` : ''}</p>
                        {due ? <p className={`text-xs ${due < today ? 'font-semibold text-red-700' : 'text-zinc-600'}`}>{`Rotate by ${formatDay(due)}`}</p> : null}
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="text-sm text-zinc-600">No Dashlane references yet.</p>}
            </Card>
          ) : null}

          <Card title="Timeline" tone="neutral">
            {canWrite ? (
              <ActionForm action={addNoteAction.bind(null, slug, mode, client.id)} submitLabel="Add" submitVariant="secondary">
                <div className="flex gap-2">
                  <Field label="Kind" htmlFor="note-kind" className="w-28 shrink-0">
                    <Select id="note-kind" name="kind" defaultValue="note">{NOTE_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select>
                  </Field>
                  <Field label="What happened" htmlFor="note-body" className="flex-1">
                    <TextArea id="note-body" name="body" rows={2} maxLength={4000} />
                  </Field>
                </div>
              </ActionForm>
            ) : null}
            {d.notes.length ? (
              <ul className="mt-4 space-y-3">
                {d.notes.map((n) => (
                  <li key={n.id} className="border-l-2 border-zinc-200 pl-3 text-sm">
                    <p className="text-xs text-zinc-600"><Badge>{labelOf(NOTE_KINDS, n.kind)}</Badge> {n.authorName} · <time title={formatDateTime(n.createdAt)}>{formatRelative(n.createdAt)}</time></p>
                    <p className="mt-0.5 break-words whitespace-pre-wrap text-zinc-900">{n.body}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-3 text-sm text-zinc-600">Nothing on the timeline yet.</p>}
          </Card>
        </div>
      </div>
    </>
  );
}
