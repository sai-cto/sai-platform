import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { loadAccountPortal } from '@/core/accounts/account-portal';

type Props = { params: Promise<{ path?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Every page of the portal behind sign-in: the module that runs it says which there are. */
async function find({ params, searchParams }: Props) {
  const [portal, { path = [] }, query] = await Promise.all([loadAccountPortal(), params, searchParams]);
  const single = Object.fromEntries(Object.entries(query).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]));
  return portal.page(path, single);
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const page = await find(props);
  return page ? { title: page.title } : {};
}

export default async function PortalPage(props: Props) {
  const page = await find(props);
  if (!page) notFound();
  return page.content;
}
