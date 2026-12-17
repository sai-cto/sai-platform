/**
 * VAULT: where every login lives in our Dashlane. The console holds the pointer (item name,
 * collection, who has it, when it was last rotated), never the password, key or token itself.
 */
import { ShieldCheck } from 'lucide-react';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatRelative } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { addVaultRefAction, markRotatedAction, updateVaultRefAction } from '../actions';
import { P } from '../permissions';
import { ASSET_KINDS, HELD_BY, labelOf } from '../rules';
import { teamFor } from '../services/clients';
import { todayFor } from '../services/common';
import { clientChoices, getVaultRef, listVaultRefs } from '../services/estate';
import { DialogButton } from './dialog-button';
import { VaultForm } from './forms';
import { BackLink, Chips, Fact, Facts, Mono, PageLink, SearchBox, When, hrefWith } from './parts';

function Rule() {
  return (
    <div className="mb-5 flex gap-3 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-950" data-testid="vault-rule">
      <ShieldCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-emerald-700" />
      <p>
        <strong>No passwords, API keys or secrets are kept in the console.</strong> Each entry says which Dashlane item holds the login and who can open it.
        Anything that looks like a secret is refused when it is typed, anywhere in SAI Labs.
      </p>
    </div>
  );
}

export async function VaultPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const today = todayFor(ctx);
  const params = { show: searchParams.show, q: searchParams.q };
  const canWrite = can(ctx, P.estateWrite);
  const { rows, clients } = await withScope(ctx, P.estateRead, async (s) => ({ rows: await listVaultRefs(s, params, today), clients: canWrite ? await clientChoices(s) : [] }));
  const team = canWrite ? await teamFor(ctx) : [];
  const base = `${basePath}/vault`;
  const chips = [
    { key: 'all', label: 'All' },
    { key: 'due', label: 'Rotation due in 14 days' },
    { key: 'ours', label: 'SAI Labs’ own' },
  ];
  return (
    <>
      <PageHeader
        title="Vault"
        description="Where each login lives in Dashlane, who holds it, and when it is due to be rotated."
        actions={canWrite ? <DialogButton label="Add reference" title="Add a Dashlane reference" variant="primary" testId="add-vault"><VaultForm action={addVaultRefAction.bind(null, ctx.business.slug, ctx.environment)} clients={clients} team={team} idPrefix="vault-new" submitLabel="Add reference" /></DialogButton> : null}
      />
      <Rule />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Chips current={params.show ?? 'all'} items={chips.map((c) => ({ ...c, href: hrefWith(base, params, { show: c.key === 'all' ? undefined : c.key }) }))} />
        <SearchBox action={base} params={params} placeholder="Label, Dashlane item, collection or client" label="Search the vault" />
      </div>
      <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
        {rows.length ? (
          <Table>
            <thead><tr><Th>What</Th><Th>Client</Th><Th>Dashlane item</Th><Th>Held by</Th><Th>Shared with</Th><Th className="text-right">Used by</Th><Th>Rotate by</Th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.ref.id} data-testid="vault-row">
                  <Td><PageLink href={`${base}/${r.ref.id}`}>{r.ref.label}</PageLink></Td>
                  <Td className="text-sm">{r.ref.clientId ? <PageLink href={`${basePath}/clients/${r.ref.clientId}`}>{r.clientName ?? '—'}</PageLink> : <span className="text-zinc-600">SAI Labs</span>}</Td>
                  <Td><Mono className="text-xs">{r.ref.dashlaneItem}</Mono>{r.ref.dashlaneCollection ? <span className="block text-xs text-zinc-600">{r.ref.dashlaneCollection}</span> : null}</Td>
                  <Td className="text-sm">{labelOf(HELD_BY, r.ref.heldBy)}</Td>
                  <Td className="text-sm">{r.ref.sharedWith ?? '—'}</Td>
                  <Td className="text-right tabular-nums">{r.assets || '—'}</Td>
                  <Td className="text-sm">{r.due ? <When day={r.due} today={today} warnDays={14} /> : <span className="text-zinc-500">No rule</span>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <EmptyState title={params.q || params.show ? 'Nothing matches' : 'No references yet'}>Add one for each login we hold: say which Dashlane item it is, never the password.</EmptyState>}
      </div>
    </>
  );
}

export async function VaultRefPage({ ctx, basePath, params }: PortalPageProps) {
  const today = todayFor(ctx);
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canWrite = can(ctx, P.estateWrite);
  const { d, clients } = await withScope(ctx, P.estateRead, async (s) => ({ d: await getVaultRef(s, params.id), clients: canWrite ? await clientChoices(s) : [] }));
  const team = canWrite ? await teamFor(ctx) : [];
  const { ref } = d;
  return (
    <>
      <BackLink href={`${basePath}/vault`}>Vault</BackLink>
      <PageHeader
        title={ref.label}
        description={<>In Dashlane as <Mono>{ref.dashlaneItem}</Mono>{ref.dashlaneCollection ? <> in <strong>{ref.dashlaneCollection}</strong></> : null}</>}
        actions={canWrite ? (
          <>
            {ref.rotateEveryDays ? <ConfirmButton action={markRotatedAction.bind(null, slug, mode, ref.id)} confirmTitle="Rotated in Dashlane?" confirmBody="Only mark this after the password was changed and saved in Dashlane." confirmLabel="It is rotated" variant="primary">Rotated today</ConfirmButton> : null}
            <DialogButton label="Edit" title={`Edit ${ref.label}`} testId="edit-vault"><VaultForm action={updateVaultRefAction.bind(null, slug, mode, ref.id)} row={ref} clients={clients} team={team} idPrefix="vault" submitLabel="Save" /></DialogButton>
          </>
        ) : null}
      />
      <Rule />
      <Card className="mb-4">
        <Facts>
          <Fact label="Client">{d.client ? <PageLink href={`${basePath}/clients/${d.client.id}`}>{d.client.name}</PageLink> : 'SAI Labs’ own'}</Fact>
          <Fact label="Held by">{labelOf(HELD_BY, ref.heldBy)}</Fact>
          <Fact label="Shared with">{ref.sharedWith ?? '—'}</Fact>
          <Fact label="Looked after by">{ref.owner ?? <span className="font-semibold text-amber-800">Nobody</span>}</Fact>
          <Fact label="Rotate every">{ref.rotateEveryDays ? `${ref.rotateEveryDays} days` : 'No rule'}</Fact>
          <Fact label="Last rotated">{ref.lastRotatedOn ? <When day={ref.lastRotatedOn} today={today} /> : 'Not recorded'}</Fact>
          <Fact label="Next rotation">{d.due ? <When day={d.due} today={today} warnDays={14} /> : '—'}</Fact>
          <Fact label="Last changed"><time title={formatDateTime(ref.updatedAt)}>{formatRelative(ref.updatedAt)}</time></Fact>
        </Facts>
      </Card>
      <Card title="Used by" description="Estate assets whose login this is." tone="sky" flush>
        {d.assets.length ? (
          <Table>
            <thead><tr><Th>Asset</Th><Th>Kind</Th><Th>Provider</Th></tr></thead>
            <tbody>
              {d.assets.map((a) => (
                <tr key={a.id}>
                  <Td><PageLink mono href={`${basePath}/estate/${a.id}`}>{a.name}</PageLink></Td>
                  <Td className="text-sm">{labelOf(ASSET_KINDS, a.kind)}</Td>
                  <Td className="text-sm">{a.provider ?? '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <EmptyState title="Not linked to an asset">Pick this reference as the login when editing an asset.</EmptyState>}
      </Card>
    </>
  );
}
