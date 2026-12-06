import { NextResponse } from 'next/server';
import { siteUrl } from '@/core/demo/pilot';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import { shortLinkForToken } from '@/core/links/links';
import { customerLinkBase } from '@/core/links/short';
import { serveLinkFile } from '@/server/link-file';

/**
 * A file a long customer link may open ("/l/<token>/file/<name>"). Like the link's page, a valid
 * link is redirected to its short form; otherwise the file is served here.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string; name: string }> }) {
  const { token, name } = await params;
  let short: string | null = null;
  try {
    short = await shortLinkForToken(token);
  } catch (error) {
    if (!(error instanceof NotFoundError || error instanceof ForbiddenError || error instanceof ValidationError)) throw error;
    return serveLinkFile(null, name);
  }
  if (short) return NextResponse.redirect(`${customerLinkBase(siteUrl())}/${short}/file/${encodeURIComponent(name)}`, 308);
  return serveLinkFile(token, name);
}
