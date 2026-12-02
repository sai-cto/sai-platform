import { NextResponse } from 'next/server';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import { isPortalAvailable } from '@/core/modules/config';
import { getModule } from '@/core/modules/registry';
import { buildBusinessContext } from '@/core/tenancy/context';
import { currentPrincipal } from '@/server/session';

/**
 * CSV download of one of the staff app's lists (ModuleManifest.staffExports), with the same
 * query the list page was opened with. The module checks permissions and logs every export.
 */
export async function GET(request: Request, { params }: { params: Promise<{ business: string; mode: string; list: string }> }) {
  const { business, mode, list } = await params;
  const notFound = new NextResponse('Not found', { status: 404 });
  const principal = await currentPrincipal();
  if (!principal) return new NextResponse('Sign in first', { status: 401 });
  if (mode !== 'live' && mode !== 'sandbox') return notFound;
  try {
    const ctx = await buildBusinessContext(principal, business, mode);
    if (!ctx.permissions.has('business.app.use') || !(await isPortalAvailable(ctx.business.id, 'staff'))) return notFound;
    const mod = ctx.business.moduleKey ? getModule(ctx.business.moduleKey) : undefined;
    // The first value of each query key, as the list pages read them.
    const query: Record<string, string | undefined> = {};
    for (const [key, value] of new URL(request.url).searchParams) query[key] ??= value;
    const file = mod?.staffExports ? await mod.staffExports(ctx, list, query) : null;
    if (!file) return notFound;
    return new NextResponse(file.csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${file.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Export-Rows': String(file.rows),
      },
    });
  } catch (error) {
    // Another business, a mode you cannot use, or no export permission: all look the same.
    if (error instanceof NotFoundError || error instanceof ForbiddenError) return notFound;
    throw error;
  }
}
