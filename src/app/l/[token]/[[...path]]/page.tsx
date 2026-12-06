import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { siteUrl } from '@/core/demo/pilot';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import { shortLinkForToken } from '@/core/links/links';
import { customerLinkBase } from '@/core/links/short';
import { CustomerLinkView, queryString } from '@/server/customer-link-view';

export const metadata: Metadata = { title: 'Your link', robots: { index: false, follow: false } };

/**
 * A long customer link (src/core/links): the signed token is the only key. Links sent before
 * short links existed keep working: a valid one is redirected to its short link
 * ("/e/1042-k7Qp9xRm2a", src/core/links/short.ts). The console's staff preview ("?preview=1")
 * stays here, on the console's own address, where the staff member is signed in.
 */
export default async function CustomerLinkPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string; path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token, path } = await params;
  const query = await searchParams;
  if (query.preview !== '1') {
    const short = await shortOrNull(token);
    if (short) permanentRedirect(`${customerLinkBase(siteUrl())}/${short}${path?.length ? `/${path.join('/')}` : ''}${queryString(query)}`);
  }
  return <CustomerLinkView token={token} basePath={`/l/${token}`} path={path ?? []} query={query} />;
}

async function shortOrNull(token: string): Promise<string | null> {
  try {
    return await shortLinkForToken(token);
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) notFound();
    throw error;
  }
}
