/** Spreadsheets of the app's own lists, with the filters on screen. Every download is in the activity log. */
import { withScope } from '@/core/db/scope';
import type { StaffExport } from '@/core/modules/contract';
import { csvText, logListExport } from '@/core/records/export';
import { authorize } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { customerFilter, exportCustomers, exportOrders, orderFilter } from '../../_shared/shop/read';
import { FILTERS, filterKey, matches } from '../board';
import { orderEntity, rentalEntity } from '../entities';
import { P } from '../permissions';
import { conditionLabel, sizeLabel, stageLabel } from '../rules';
import { cbbOrders } from '../schema';
import { byDoor, loadBeds, todayIn } from './beds';

export async function staffExports(ctx: BusinessContext, list: string, query: Record<string, string | undefined>): Promise<StaffExport | null> {
  const q = query.q ?? '';
  if (list === 'orders') return withScope(ctx, P.moneyRead, (s) => exportOrders(s, cbbOrders, orderEntity.key, `bigger-beds-orders-${todayIn(s)}.csv`, { query: q, filter: orderFilter(query.show) }));
  if (list === 'customers') {
    authorize(ctx, P.moneyRead);
    return withScope(ctx, 'customers.read', (s) => exportCustomers(s, cbbOrders, `bigger-beds-customers-${todayIn(s)}.csv`, { query: q, filter: customerFilter(query.show) }));
  }
  if (list !== 'rentals') return null;
  return withScope(ctx, P.rentalsRead, async (s) => {
    const filter = filterKey(query.show);
    const test = FILTERS.find((f) => f.key === filter)!.test;
    const beds = (await loadBeds(s)).filter((b) => (q ? matches(b, q) : test(b)) && (!query.size || b.rental.size === query.size) && (!query.term || b.term?.key === query.term)).sort(byDoor);
    const header = ['Order', 'Bed', 'Student', 'Phone', 'Email', 'Building', 'Room', 'Getting there', 'Size', 'Sheets', 'Term', 'Status', 'Next visit', 'Day', 'From', 'Until', 'Crew', 'Delivered', 'Picked up', 'Condition'];
    const body = beds.map(({ rental: r, term, visit, group, likelyDelivered }) => [`#${r.orderNumber}`, r.ordinal, r.studentName, r.phone, r.email, r.building, r.room, r.placeNotes, sizeLabel(r.size), r.sheets === null ? '' : r.sheets ? 'Yes' : 'No', term?.label, likelyDelivered ? 'Delivery not recorded' : stageLabel(group), visit?.kind, visit?.day, visit?.windowStart, visit?.windowEnd, visit?.crew, r.deliveredOn, r.returnedOn, r.condition ? conditionLabel(r.condition) : '']);
    await logListExport(s, { entityType: rentalEntity.key, list: 'rentals', label: 'rentals', filters: { search: q || null, show: filter, size: query.size ?? null, term: query.term ?? null }, rows: beds.length });
    return { filename: `bigger-beds-rentals-${todayIn(s)}.csv`, csv: csvText(header, body), rows: beds.length };
  });
}
