/** RECEIVE: the desk where packages are scanned in, and what arrived today. */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { formatClock, formatTime } from '@/ui/format';
import { EmptyState, PageHeader } from '@/ui/layout';
import { localDay } from '../../_shared/shop/days';
import { checkInAction, holdAction, scanAction } from '../actions';
import { P } from '../permissions';
import { CARRIERS, SIZES, cutoffFor, minutesToCutoff } from '../rules';
import { todayIn } from '../services/packages';
import { receivedToday } from '../services/receive';
import { cutoffsOf, loadSettings } from '../settings';
import { CutoffClock } from './cutoff-clock';
import { PackageList, PackageRow, Section } from './parts';
import { ScanDesk } from './scan-desk';

export async function ReceivePage({ ctx, basePath }: PortalPageProps) {
  const now = new Date();
  const zone = ctx.business.timeZone;
  const cutoffs = cutoffsOf(await loadSettings(ctx));
  const { today, arrived } = await withScope(ctx, P.packagesRead, async (s) => {
    const day = todayIn(s, now);
    const recent = await receivedToday(s, new Date(now.getTime() - 24 * 3_600_000));
    return { today: day, arrived: recent.filter((p) => localDay(p.receivedAt!, zone) === day) };
  });
  const bind = [ctx.business.slug, ctx.environment] as const;
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title="Receive" description={<CutoffClock minutes={minutesToCutoff(now, cutoffs, zone)} cutoff={formatClock(cutoffFor(today, cutoffs))} />} />
      {can(ctx, P.packagesWrite) ? <ScanDesk base={basePath} sizes={SIZES} carriers={CARRIERS} scan={scanAction.bind(null, ...bind)} checkIn={checkInAction.bind(null, ...bind)} hold={holdAction.bind(null, ...bind)} /> : null}
      <Section title="Arrived today" count={arrived.length}>
        {arrived.length === 0 ? <EmptyState title="Nothing yet today">Scan the first package above.</EmptyState> : <PackageList>{arrived.map((p) => <PackageRow key={p.id} p={p} base={basePath} today={today} timeZone={zone} />)}</PackageList>}
        {arrived.length ? <p className="mt-2 text-xs text-zinc-600">Last one at {formatTime(arrived[0].receivedAt, zone)}, by {arrived[0].receivedBy}.</p> : null}
      </Section>
    </div>
  );
}
