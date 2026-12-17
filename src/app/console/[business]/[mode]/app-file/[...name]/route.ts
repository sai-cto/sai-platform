import { NextResponse } from 'next/server';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import { getModule } from '@/core/modules/registry';
import { buildBusinessContext } from '@/core/tenancy/context';
import { currentPrincipal } from '@/server/session';

/** Types shown in the browser; anything else is downloaded (never rendered on our origin). */
const INLINE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

/** A file the business's staff app makes on request (ModuleManifest.staffFiles). */
export async function GET(_request: Request, { params }: { params: Promise<{ business: string; mode: string; name: string[] }> }) {
  const { business, mode, name } = await params;
  const notFound = new NextResponse('Not found', { status: 404 });
  const principal = await currentPrincipal();
  if (!principal) return new NextResponse('Sign in first', { status: 401 });
  if (mode !== 'live' && mode !== 'sandbox') return notFound;
  try {
    const ctx = await buildBusinessContext(principal, business, mode);
    if (!ctx.permissions.has('business.app.use')) return notFound;
    const mod = ctx.business.moduleKey ? getModule(ctx.business.moduleKey) : undefined;
    const file = mod?.staffFiles ? await mod.staffFiles(ctx, name.map(decodeURIComponent).join('/')) : null;
    if (!file) return notFound;
    const inline = INLINE.has(file.contentType);
    return new NextResponse(Buffer.from(file.bytes), {
      headers: {
        'Content-Type': inline ? file.contentType : 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${file.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) return notFound;
    if (error instanceof ValidationError) return new NextResponse(error.message, { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    throw error;
  }
}
