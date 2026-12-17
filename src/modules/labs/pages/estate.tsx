/** ESTATE: every site, domain, DNS zone, mailbox, host, repo, app and account we built or manage. */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatMoney, formatRelative } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { addMonitorAction, removeAssetAction, standardMonitorsAction, updateAssetAction } from '../actions';
import { P } from '../permissions';
import { ACCOUNT_OWNERS, ASSET_KINDS, STANDARD_MONITORS, labelOf, rotationDue } from '../rules';
import { teamFor } from '../services/clients';
import { todayFor } from '../services/common';
import { assetCounts, getAsset, listAssets, providerExposure, providerNames, vaultChoices } from '../services/estate';
import { DialogButton } from './dialog-button';
import { AssetForm, MonitorForm } from './forms';
import { BackLink, Chips, Fact, Facts, Mono, OutsideLink, PageLink, SearchBox, StateBadge, StateDot, When, formatDay, hrefWith, kindLabel, perMonth } from './parts';

export async function EstatePage({ ctx, basePath, searchParams }: PortalPageProps) {
  const today = todayFor(ctx);
  const params = { kind: searchParams.kind, provider: searchParams.provider, owner: searchParams.owner, show: searchParams.show, q: searchParams.q };
  const { rows, counts, exposure } = await withScope(ctx, P.estateRead, async (s) => ({ rows: await listAssets(s, params, today), counts: await assetCounts(s, today), exposure: await providerExposure(s) }));
  const base = `${basePath}/estate`;
  const current = params.show ?? params.kind ?? 'all';
  const chips = [
    { key: 'all', label: 'Everything', count: counts.all },
    ...ASSET_KINDS.filter((k) => counts[k.key]).map((k) => ({ key: k.key, label: k.label, count: counts[k.key] })),
    { key: 'renewing', label: 'Renewing in 60 days', count: counts.renewing },
    { key: 'no-login', label: 'No Dashlane ref', count: counts['no-login'] },
  ];
  const chipHref = (key: string) => (key === 'all' ? hrefWith(base, { q: params.q, owner: params.owner, provider: params.provider }, {}) : key === 'renewing' || key === 'no-login' ? hrefWith(base, { ...params, kind: undefined }, { show: key }) : hrefWith(base, { ...params, show: undefined }, { kind: key }));
  const filtered = Boolean(params.provider || params.owner);

  return (
    <>
      <PageHeader title="Estate" description="Everything we built or manage, across every client. Add assets from a client’s page." />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Chips current={current} items={chips.map((c) => ({ ...c, href: chipHref(c.key) }))} />
        <SearchBox action={base} params={params} placeholder="Host, domain, provider or client" label="Search the estate" />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-700">
        <span>Account:</span>
        {[{ key: undefined, label: 'Any' }, ...ACCOUNT_OWNERS].map((o) => (
          <PageLink key={o.key ?? 'any'} href={hrefWith(base, params, { owner: o.key })}>{params.owner === o.key ? <strong>{o.label}</strong> : o.label}</PageLink>
        ))}
        {params.provider ? <span>· Provider <strong>{params.provider}</strong> · <PageLink href={hrefWith(base, params, { provider: undefined })}>any provider</PageLink></span> : null}
      </div>

      <div className="grid gap-4 xl:grid-cols-4">
        <div className="min-w-0 overflow-hidden rounded-lg border border-zinc-200 bg-white xl:col-span-3">
          {rows.length ? (
            <Table>
              <thead>
                <tr><Th>Asset</Th><Th>Client</Th><Th>Kind</Th><Th>Provider</Th><Th>Account</Th><Th>Dashlane</Th><Th>Renews</Th><Th>Health</Th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.asset.id} data-testid="asset-row">
                    <Td><PageLink mono href={`${base}/${r.asset.id}`}>{r.asset.name}</PageLink>{r.asset.hostname && r.asset.hostname !== r.asset.name ? <span className="block font-mono text-xs text-zinc-600">{r.asset.hostname}</span> : null}</Td>
                    <Td className="text-sm"><PageLink href={`${basePath}/clients/${r.asset.clientId}`}>{r.clientName}</PageLink></Td>
                    <Td className="text-sm">{labelOf(ASSET_KINDS, r.asset.kind)}</Td>
                    <Td className="text-sm">{r.asset.provider ? <PageLink href={hrefWith(base, params, { provider: r.asset.provider })}>{r.asset.provider}</PageLink> : '—'}</Td>
                    <Td className="text-sm">{r.asset.accountOwner === 'sai' ? <Badge tone="violet">SAI</Badge> : 'Client'}</Td>
                    <Td className="text-sm">{r.vault ? <Mono className="text-xs">{r.vault}</Mono> : r.asset.accountOwner === 'sai' ? <span className="font-semibold text-amber-800">Missing</span> : <span className="text-zinc-500">—</span>}</Td>
                    <Td className="text-sm"><When day={r.asset.renewsOn} today={today} warnDays={30} /></Td>
                    <Td>{r.monitors.total ? <span className="inline-flex items-center gap-1.5 text-sm"><StateDot state={r.monitors.state} />{r.monitors.total}</span> : <span className="text-zinc-500">—</span>}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState title={filtered || params.q || params.show || params.kind ? 'Nothing matches' : 'The estate is empty'}>{filtered || params.q ? 'Try fewer filters.' : 'Open a client and add their site, domain and accounts.'}</EmptyState>
          )}
        </div>
        <Card title="Provider exposure" description="If this provider has a bad day, these clients feel it." tone="rose" flush>
          {exposure.length ? (
            <ul className="divide-y divide-zinc-100 text-sm" data-testid="provider-exposure">
              {exposure.map((p) => (
                <li key={p.provider} className="flex items-baseline justify-between gap-2 px-4 py-2">
                  <PageLink href={hrefWith(base, {}, { provider: p.provider })}>{p.provider}</PageLink>
                  <span className="text-right text-xs whitespace-nowrap text-zinc-600 tabular-nums">{`${p.clients} client${p.clients === 1 ? '' : 's'} · ${p.assets} asset${p.assets === 1 ? '' : 's'}`}{p.ours ? ` · ${p.ours} ours` : ''}</span>
                </li>
              ))}
            </ul>
          ) : <p className="p-4 text-sm text-zinc-600">No providers recorded yet.</p>}
        </Card>
      </div>
    </>
  );
}

export async function AssetPage({ ctx, basePath, params }: PortalPageProps) {
  const today = todayFor(ctx);
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canWrite = can(ctx, P.estateWrite);
  const d = await withScope(ctx, P.estateRead, async (s) => {
    const found = await getAsset(s, params.id);
    return { ...found, vaultList: canWrite ? await vaultChoices(s, found.asset.clientId) : [], providers: canWrite ? await providerNames(s) : [] };
  });
  const { asset, client } = d;
  const team = canWrite ? await teamFor(ctx) : [];
  const standard = STANDARD_MONITORS[asset.kind] ?? [];
  const missing = standard.filter((k) => !d.monitors.some((m) => m.kind === k));
  const due = d.vault ? rotationDue(d.vault) : null;
  const url = asset.url ?? (asset.kind === 'site' || asset.kind === 'app' ? (asset.hostname ? `https://${asset.hostname}` : null) : null);

  return (
    <>
      <BackLink href={`${basePath}/clients/${client.id}`}>{client.name}</BackLink>
      <PageHeader
        title={asset.name}
        description={<span className="flex flex-wrap items-center gap-2"><Badge>{labelOf(ASSET_KINDS, asset.kind)}</Badge>{asset.provider ? <span>on {asset.provider}</span> : null}{url ? <OutsideLink href={url}>{url.replace(/^https?:\/\//, '')}</OutsideLink> : null}</span>}
        actions={canWrite ? (
          <>
            <DialogButton label="Edit" title={`Edit ${asset.name}`} wide testId="edit-asset"><AssetForm action={updateAssetAction.bind(null, slug, mode, asset.id)} row={asset} vault={d.vaultList} team={team} providers={d.providers} idPrefix="asset" submitLabel="Save" /></DialogButton>
            <ConfirmButton action={removeAssetAction.bind(null, slug, mode, asset.id)} confirmTitle={`Remove ${asset.name}?`} confirmBody="Only for something we no longer run. Remove its monitors first. It can be brought back from the Data section." confirmLabel="Remove" variant="ghost">Remove</ConfirmButton>
          </>
        ) : null}
      />

      <Card className="mb-4">
        <Facts>
          <Fact label="Client"><PageLink href={`${basePath}/clients/${client.id}`}>{client.name}</PageLink></Fact>
          <Fact label="Hostname">{asset.hostname ? <Mono>{asset.hostname}</Mono> : '—'}</Fact>
          <Fact label="Account">{labelOf(ACCOUNT_OWNERS, asset.accountOwner)}</Fact>
          <Fact label="Looked after by">{asset.owner ?? <span className="font-semibold text-amber-800">Nobody</span>}</Fact>
          <Fact label="Renews"><When day={asset.renewsOn} today={today} warnDays={30} /></Fact>
          <Fact label="Costs">{asset.costCents ? `${formatMoney(asset.costCents)} / ${asset.costInterval === 'year' ? 'year' : 'month'}${asset.costInterval === 'year' ? ` (${perMonth(d.monthlyCostCents)})` : ''}` : '—'}</Fact>
          <Fact label="Login (Dashlane)">
            {d.vault ? (
              <span>
                <PageLink href={`${basePath}/vault/${d.vault.id}`}>{d.vault.label}</PageLink>
                <span className="block text-xs text-zinc-600"><Mono>{d.vault.dashlaneItem}</Mono>{due ? ` · rotate by ${formatDay(due)}` : ''}</span>
              </span>
            ) : asset.accountOwner === 'sai' ? <span className="font-semibold text-amber-800">No reference: who can log in?</span> : 'Client keeps it'}
          </Fact>
          <Fact label="Last changed"><time title={formatDateTime(asset.updatedAt)}>{formatRelative(asset.updatedAt)}</time></Fact>
        </Facts>
        {asset.notes ? <pre className="mt-4 border-t border-zinc-100 pt-3 font-mono text-sm whitespace-pre-wrap text-zinc-800">{asset.notes}</pre> : null}
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card
          className="lg:col-span-2"
          title="Monitors"
          description="Read-only checks, every 15 minutes. Nothing is changed on the client’s side."
          tone="sky"
          flush
          actions={canWrite ? (
            <span className="flex flex-wrap gap-2">
              {missing.length ? <ConfirmButton action={standardMonitorsAction.bind(null, slug, mode, asset.id)} variant="primary" title={missing.map(kindLabel).join(', ')}>{`Add standard checks (${missing.length})`}</ConfirmButton> : null}
              <DialogButton label="Add monitor" title={`Add a monitor for ${asset.name}`} wide testId="add-monitor"><MonitorForm action={addMonitorAction.bind(null, slug, mode, asset.id)} defaultTarget={asset.hostname ?? asset.name} idPrefix="new-monitor" submitLabel="Add monitor" /></DialogButton>
            </span>
          ) : null}
        >
          {d.monitors.length ? (
            <Table>
              <thead><tr><Th>Check</Th><Th>Target</Th><Th>State</Th><Th>Detail</Th><Th>Since</Th></tr></thead>
              <tbody>
                {d.monitors.map((m) => (
                  <tr key={m.id}>
                    <Td><PageLink href={`${basePath}/monitors/${m.id}`}>{kindLabel(m.kind)}</PageLink></Td>
                    <Td><Mono className="text-xs">{m.target}</Mono></Td>
                    <Td><StateBadge state={m.state} enabled={m.enabled} /></Td>
                    <Td className="text-sm text-zinc-700">{m.detail ?? '—'}</Td>
                    <Td className="text-xs whitespace-nowrap text-zinc-600">{m.lastChangeAt ? <time title={formatDateTime(m.lastChangeAt)}>{formatRelative(m.lastChangeAt)}</time> : '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : <EmptyState title="Not watched">{standard.length ? 'Add the standard checks for this kind of asset with one click.' : 'This kind of asset has no automatic checks; add one by hand if it has a public address.'}</EmptyState>}
        </Card>

        <Card title="Same domain" description={d.domain ? <Mono>{d.domain}</Mono> : 'No domain to match on.'} tone="neutral">
          {d.related.length ? (
            <ul className="space-y-2 text-sm">
              {d.related.map((o) => (
                <li key={o.id} className="flex items-baseline justify-between gap-2">
                  <PageLink mono href={`${basePath}/estate/${o.id}`}>{o.name}</PageLink>
                  <span className="text-xs text-zinc-600">{labelOf(ASSET_KINDS, o.kind)}{o.provider ? ` · ${o.provider}` : ''}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-zinc-600">Nothing else of this client’s sits on this domain.</p>}
        </Card>
      </div>
    </>
  );
}
