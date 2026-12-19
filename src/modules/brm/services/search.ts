/** One search across the app (Ctrl/Cmd-K): packages by tracking number, name, room or order, and customers. */
import { withScope } from '@/core/db/scope';
import type { SearchHit } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { listCustomers, nameOf } from '../../_shared/shop/read';
import { placeOf } from '../board';
import { P } from '../permissions';
import { statusLabel } from '../rules';
import { brmOrders } from '../schema';
import { listPackages } from './packages';

const PER_KIND = 8;

export async function searchBrm(ctx: BusinessContext, raw: string, basePath: string): Promise<SearchHit[]> {
  const term = raw.trim();
  if (term.length < 2) return [];
  const packages = can(ctx, P.packagesRead) ? (await withScope(ctx, P.packagesRead, (s) => listPackages(s, { query: term, limit: PER_KIND }))).rows : [];
  const people = can(ctx, 'customers.read') ? (await withScope(ctx, 'customers.read', (s) => listCustomers(s, brmOrders, { query: term, limit: PER_KIND }))).rows : [];
  return [
    ...packages.map((p) => ({ group: 'Packages', label: `${p.recipient ?? 'No name'}${p.orderNumber ? ` · #${p.orderNumber}` : ''}`, detail: [placeOf(p), p.closed ? 'Cancelled' : statusLabel(p.status), p.tracking].filter(Boolean).join(' · '), href: `${basePath}/packages/${p.id}` })),
    ...people.map((r) => ({ group: 'Customers', label: nameOf(r.customer), detail: r.customer.email ?? undefined, href: `${basePath}/customers/${r.customer.id}` })),
  ];
}
