/** A manager's "Recalculate charges" on the order page: the automatic lines, from the items. */
import { withScope } from '@/core/db/scope';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { findOrder } from './orders';
import { syncAutomaticLines } from './pricing';

export function recalculateOrder(ctx: BusinessContext, orderId: string) {
  return withScope(ctx, P.ordersWrite, async (s) => syncAutomaticLines(s, await findOrder(s, orderId), null));
}
