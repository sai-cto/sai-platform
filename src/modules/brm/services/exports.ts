/** Spreadsheets of the app's own lists, with the filters on screen. Every download is in the activity log. */
import { withScope } from '@/core/db/scope';
import type { StaffExport } from '@/core/modules/contract';
import { csvText, logListExport } from '@/core/records/export';
import { authorize } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatDateTime } from '@/ui/format';
import { customerFilter, exportCustomers, exportOrders, orderFilter } from '../../_shared/shop/read';
import { orderEntity, packageEntity } from '../entities';
import { P } from '../permissions';
import { sizeLabel, statusLabel } from '../rules';
import { brmOrders } from '../schema';
import { filterKey, listPackages, todayIn } from './packages';

const MOST = 5000;

export async function staffExports(ctx: BusinessContext, list: string, query: Record<string, string | undefined>): Promise<StaffExport | null> {
  const q = query.q ?? '';
  if (list === 'orders') return withScope(ctx, P.moneyRead, (s) => exportOrders(s, brmOrders, orderEntity.key, `mailroom-orders-${todayIn(s)}.csv`, { query: q, filter: orderFilter(query.show) }));
  if (list === 'customers') {
    authorize(ctx, P.moneyRead);
    return withScope(ctx, 'customers.read', (s) => exportCustomers(s, brmOrders, `mailroom-customers-${todayIn(s)}.csv`, { query: q, filter: customerFilter(query.show) }));
  }
  if (list !== 'packages') return null;
  return withScope(ctx, P.packagesRead, async (s) => {
    const filter = q ? 'all' : filterKey(query.show);
    const { rows } = await listPackages(s, { query: q, filter, limit: MOST });
    const at = (d: Date | null) => (d ? formatDateTime(d) : '');
    const header = ['Order', 'Package', 'For', 'Phone', 'Email', 'Dorm', 'Room', 'Carrier', 'Tracking number', 'Paid size', 'Real size', 'Status', 'Ordered', 'Arrived', 'Promised for', 'Delivered', 'Delivered by', 'How', 'Shelf'];
    const body = rows.map((p) => [p.orderNumber ? `#${p.orderNumber}` : '', p.ordinal, p.recipient, p.phone, p.email, p.building, p.room, p.carrier, p.tracking, p.paidSize ? sizeLabel(p.paidSize) : '', p.actualSize ? sizeLabel(p.actualSize) : '', p.closed && p.status === 'expected' ? 'Refunded' : statusLabel(p.status), at(p.orderedAt), at(p.receivedAt), p.dueOn, at(p.deliveredAt), p.deliveredBy, p.handover === 'door' ? 'Left at the door' : p.handover === 'person' ? 'Handed over' : '', p.shelf]);
    await logListExport(s, { entityType: packageEntity.key, list: 'packages', label: 'packages', filters: { search: q || null, show: filter }, rows: rows.length });
    return { filename: `mailroom-packages-${todayIn(s)}.csv`, csv: csvText(header, body), rows: rows.length };
  });
}
