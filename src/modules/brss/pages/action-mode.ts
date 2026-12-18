import type { BusinessContext } from '@/core/tenancy/context';

/** The prefix of an action's mode when its form is on a field (crew) portal page. */
export const FIELD = 'field:';

/** The mode a page passes to the BRSS server actions: field portal pages say so (actions.ts run()). */
export function actionMode(ctx: BusinessContext, basePath: string): string {
  return basePath.startsWith('/field/') ? `${FIELD}${ctx.environment}` : ctx.environment;
}
