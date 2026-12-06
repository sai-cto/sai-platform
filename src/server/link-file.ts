/**
 * Serves a file a customer link may open (LinkPurposeDef.files), e.g. the Terms & Conditions
 * PDF or the signed copy. Shown in the browser, never cached; anything wrong with the link or
 * the name is a plain "not found".
 */
import { NextResponse } from 'next/server';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import { openLinkFile } from '@/core/links/links';

export async function serveLinkFile(token: string | null, name: string): Promise<NextResponse> {
  if (!token) return notFoundResponse();
  try {
    const file = await openLinkFile(token, name);
    const filename = file.filename.replace(/[^A-Za-z0-9._-]/g, '_');
    return new NextResponse(Buffer.from(file.bytes), {
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': `inline; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex',
        // A stored HTML document (the signed copy) runs no script and reaches nothing of ours.
        ...(file.contentType.startsWith('text/html') ? { 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:" } : {}),
      },
    });
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError || error instanceof ValidationError) return notFoundResponse();
    throw error;
  }
}

function notFoundResponse(): NextResponse {
  return new NextResponse('This link isn’t working. Please use the most recent link you were sent.', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}
