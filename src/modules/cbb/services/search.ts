/** One search across the app (Ctrl/Cmd-K): beds by order, student, building or phone, and customers. */
import { withScope } from '@/core/db/scope';
import type { SearchHit } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { listCustomers, nameOf } from '../../_shared/shop/read';
import { groupOf, matches } from '../board';
import { P } from '../permissions';
import { sizeShort, stageLabel } from '../rules';
import { cbbOrders } from '../schema';
import { loadBeds } from './beds';

const PER_KIND = 8;

export async function searchCbb(ctx: BusinessContext, raw: string, basePath: string): Promise<SearchHit[]> {
  const term = raw.trim();
  if (term.length < 2) return [];
  const beds = can(ctx, P.rentalsRead) ? (await withScope(ctx, P.rentalsRead, (s) => loadBeds(s))).filter((b) => matches(b, term)).slice(0, PER_KIND) : [];
  const people = can(ctx, 'customers.read') ? (await withScope(ctx, 'customers.read', (s) => listCustomers(s, cbbOrders, { query: term, limit: PER_KIND }))).rows : [];
  return [
    ...beds.map(({ rental: r }) => ({ group: 'Rentals', label: `#${r.orderNumber} · ${r.studentName ?? 'No name'}`, detail: [sizeShort(r.size), r.building && `${r.building} ${r.room ?? ''}`.trim(), stageLabel(groupOf(r))].filter(Boolean).join(' · '), href: `${basePath}/rentals/${r.id}` })),
    ...people.map((p) => ({ group: 'Customers', label: nameOf(p.customer), detail: p.customer.email ?? undefined, href: `${basePath}/customers/${p.customer.id}` })),
  ];
}
