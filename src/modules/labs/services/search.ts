/**
 * One search across SAI Labs (Ctrl/Cmd-K): clients, assets (by name, hostname or provider),
 * Dashlane references and invoices. Each kind only for people who may see it, at most 6 hits each.
 */
import { and, asc, desc, eq, ilike, or } from 'drizzle-orm';
import { withScope } from '@/core/db/scope';
import type { SearchHit } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatMoney } from '@/ui/format';
import { P } from '../permissions';
import { ASSET_KINDS, CLIENT_STATUSES, INVOICE_STATUSES, labelOf } from '../rules';
import { labsAssets, labsClients, labsInvoices, labsVaultRefs } from '../schema';
import { containsPattern } from './common';

const PER_KIND = 6;

export async function searchLabs(ctx: BusinessContext, raw: string, basePath: string): Promise<SearchHit[]> {
  const term = raw.trim();
  if (term.length < 2) return [];
  const like = containsPattern(term);
  return withScope(ctx, P.deskRead, async (s) => {
    const clients = can(ctx, P.clientsRead) ? await s.db.select().from(labsClients).where(and(s.where(labsClients), or(ilike(labsClients.name, like), ilike(labsClients.website, like)))).orderBy(asc(labsClients.name)).limit(PER_KIND) : [];
    const estate = can(ctx, P.estateRead);
    const assets = estate
      ? await s.db.select({ asset: labsAssets, client: labsClients.name }).from(labsAssets).innerJoin(labsClients, eq(labsClients.id, labsAssets.clientId)).where(and(s.where(labsAssets), or(ilike(labsAssets.name, like), ilike(labsAssets.hostname, like), ilike(labsAssets.provider, like)))).orderBy(asc(labsAssets.name)).limit(PER_KIND)
      : [];
    const vault = estate ? await s.db.select().from(labsVaultRefs).where(and(s.where(labsVaultRefs), or(ilike(labsVaultRefs.label, like), ilike(labsVaultRefs.dashlaneItem, like)))).orderBy(asc(labsVaultRefs.label)).limit(PER_KIND) : [];
    const invoices = can(ctx, P.moneyRead)
      ? await s.db.select({ invoice: labsInvoices, client: labsClients.name }).from(labsInvoices).innerJoin(labsClients, eq(labsClients.id, labsInvoices.clientId)).where(and(s.where(labsInvoices), or(ilike(labsInvoices.number, like), ilike(labsInvoices.description, like)))).orderBy(desc(labsInvoices.number)).limit(PER_KIND)
      : [];
    return [
      ...clients.map((c) => ({ group: 'Clients', label: c.name, detail: labelOf(CLIENT_STATUSES, c.status), href: `${basePath}/clients/${c.id}` })),
      ...assets.map(({ asset, client }) => ({ group: 'Estate', label: asset.name, detail: `${labelOf(ASSET_KINDS, asset.kind)} · ${client}${asset.provider ? ` · ${asset.provider}` : ''}`, href: `${basePath}/estate/${asset.id}` })),
      ...vault.map((v) => ({ group: 'Dashlane references', label: v.label, detail: `Dashlane: ${v.dashlaneItem}`, href: `${basePath}/vault/${v.id}` })),
      ...invoices.map(({ invoice, client }) => ({ group: 'Invoices', label: `${invoice.number} · ${client}`, detail: `${formatMoney(invoice.amountCents)} · ${labelOf(INVOICE_STATUSES, invoice.status)}`, href: `${basePath}/money/invoices/${invoice.id}` })),
    ];
  });
}
