import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { resolveShortLink } from '@/core/links/short';
import { CustomerLinkView } from '@/server/customer-link-view';

export const metadata: Metadata = { title: 'Your link', robots: { index: false, follow: false } };

/** A short customer link, "/e/<number>-<code>" (src/core/links/short.ts). */
export default async function ShortLinkPage({
  params,
  searchParams,
}: {
  params: Promise<{ ref: string; path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { ref, path } = await params;
  const token = await resolveShortLink('e', ref);
  if (!token) notFound();
  return <CustomerLinkView token={token} basePath={`/e/${ref}`} path={path ?? []} query={await searchParams} />;
}
