import { isPortalAvailable } from '@/core/modules/config';
import { fieldBasePath, matchRoute } from '@/core/modules/portal';
import { getModule } from '@/core/modules/registry';
import type { BusinessContext } from '@/core/tenancy/context';

/**
 * For someone who cannot open the staff app's home page but can use the business's field (crew)
 * portal: that portal's address, so the console sends crew to their own app. Otherwise null.
 */
export async function fieldHomeFor(ctx: BusinessContext): Promise<string | null> {
  const mod = ctx.business.moduleKey ? getModule(ctx.business.moduleKey) : undefined;
  if (!mod?.portals.field) return null;
  const staffHome = matchRoute(mod.portals.staff, [])?.route;
  if (!staffHome || ctx.permissions.has(staffHome.permission)) return null;
  const fieldHome = matchRoute(mod.portals.field, [])?.route;
  if (!fieldHome || !ctx.permissions.has(fieldHome.permission)) return null;
  if (!(await isPortalAvailable(ctx.business.id, 'field'))) return null;
  return fieldBasePath(ctx.business.slug, ctx.environment);
}
