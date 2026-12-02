/**
 * "Export CSV" on a list: downloads exactly what the list shows (same filters, search and date
 * range; every row, not one page). Managers only (hhmc.exports); every export is logged.
 */
import { Download } from 'lucide-react';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { buttonClass } from '@/ui/button';
import { P } from '../permissions';
import type { ExportList } from '../services/exports';
import { hrefWith } from './parts';

export function ExportButton({
  ctx,
  list,
  searchParams,
  size = 'md',
}: {
  ctx: BusinessContext;
  list: ExportList;
  searchParams: Record<string, string | undefined>;
  size?: 'sm' | 'md';
}) {
  if (!can(ctx, P.exports)) return null;
  // The page number is not a filter: the export holds every page.
  const href = hrefWith(`/console/${ctx.business.slug}/${ctx.environment}/app-export/${list}`, searchParams, { page: undefined });
  return (
    <a href={href} download data-testid={`export-${list}`} className={buttonClass({ variant: 'secondary', size })}>
      <Download aria-hidden className="size-4" />
      Export CSV
    </a>
  );
}
