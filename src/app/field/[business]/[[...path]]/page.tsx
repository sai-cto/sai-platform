import type { Metadata } from 'next';
import { FieldPage } from '../../_components/field-page';

export const metadata: Metadata = { title: 'Crew' };

/**
 * A business's field (crew) portal, live work: /field/<business>/… It answers "not found" unless
 * the module has a field portal and it is switched on in the business's Settings; signed out, it
 * sends the person to /field/<business>/sign-in (src/server/session.ts).
 */
export default async function FieldPortalPage({
  params,
  searchParams,
}: {
  params: Promise<{ business: string; path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { business, path } = await params;
  return <FieldPage slug={business} environment="live" path={path ?? []} searchParams={await searchParams} />;
}
