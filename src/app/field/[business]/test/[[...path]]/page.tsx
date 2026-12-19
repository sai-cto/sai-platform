import type { Metadata } from 'next';
import { FieldPage } from '../../../_components/field-page';

export const metadata: Metadata = { title: 'Crew (test mode)' };

/** The same field portal in test mode: /field/<business>/test/… (practice data only). */
export default async function FieldPortalTestPage({
  params,
  searchParams,
}: {
  params: Promise<{ business: string; path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { business, path } = await params;
  return <FieldPage slug={business} environment="sandbox" path={path ?? []} searchParams={await searchParams} />;
}
