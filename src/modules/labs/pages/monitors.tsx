/** MONITORS: the board of every read-only check, and one check with its incidents. */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { Sparkline } from '@/ui/charts';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatRelative } from '@/ui/format';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@/ui/layout';
import { checkNowAction, removeMonitorAction, setMonitorEnabledAction, updateMonitorAction } from '../actions';
import { P } from '../permissions';
import { MONITOR_KINDS, formatUptime, labelOf } from '../rules';
import { loadSettings } from '../settings';
import { todayFor } from '../services/common';
import { getMonitor, lastSweep, monitorBoard, monitorCounts } from '../services/monitors';
import { DialogButton } from './dialog-button';
import { MonitorForm } from './forms';
import { BackLink, Chips, Fact, Facts, Mono, NumberCard, NumberRow, PageLink, SearchBox, StateBadge, StateDot, When, hrefWith, kindLabel } from './parts';

function duration(from: Date, to: Date): string {
  const minutes = Math.max(1, Math.round((to.getTime() - from.getTime()) / 60_000));
  if (minutes < 120) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

export async function MonitorsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const now = new Date();
  const params = { state: searchParams.state, kind: searchParams.kind, q: searchParams.q };
  const settings = await loadSettings(ctx);
  const { board, counts, sweep } = await withScope(ctx, P.estateRead, async (s) => ({ board: await monitorBoard(s, params, now), counts: await monitorCounts(s), sweep: await lastSweep(s) }));
  const base = `${basePath}/monitors`;
  const live = ctx.environment === 'live';
  const canWrite = can(ctx, P.estateWrite);
  const chips = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'down', label: 'Down', count: counts.down },
    { key: 'warn', label: 'Warning', count: counts.warn },
    { key: 'unknown', label: 'Not checked', count: counts.unknown },
    { key: 'up', label: 'Up', count: counts.up },
    { key: 'paused', label: 'Paused', count: counts.paused },
  ];
  const status = !live ? 'Test mode: states come from the demo data; nothing is checked over the network.' : !settings.monitorsOn ? 'Monitors are switched off in Settings.' : sweep ? `Last run ${formatRelative(sweep.ranAt, now)}: ${sweep.checked} checked in ${(sweep.durationMs / 1000).toFixed(1)} s.` : 'Monitors have not run yet.';

  return (
    <>
      <PageHeader title="Monitors" description={<span data-testid="monitor-status">{status} Read-only checks every 15 minutes; a check goes down only after {settings.failuresBeforeDown} failures in a row.</span>} />
      <NumberRow>
        <NumberCard label="Down" value={String(counts.down)} tone={counts.down ? 'red' : 'green'} href={hrefWith(base, {}, { state: 'down' })} testId="count-down" />
        <NumberCard label="Warnings" value={String(counts.warn)} tone={counts.warn ? 'amber' : undefined} href={hrefWith(base, {}, { state: 'warn' })} />
        <NumberCard label="Up" value={String(counts.up)} hint={counts.unknown ? `${counts.unknown} not checked yet` : undefined} href={hrefWith(base, {}, { state: 'up' })} />
        <NumberCard label="Paused" value={String(counts.paused)} href={hrefWith(base, {}, { state: 'paused' })} />
      </NumberRow>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Chips current={params.state ?? 'all'} items={chips.map((c) => ({ ...c, href: hrefWith(base, params, { state: c.key === 'all' ? undefined : c.key }) }))} />
        <SearchBox action={base} params={params} placeholder="Target or client" label="Search monitors" />
      </div>
      <div className="mb-3 flex flex-wrap gap-x-3 gap-y-1 text-sm text-zinc-700">
        <span>Check:</span>
        {[{ key: undefined, label: 'Any' }, ...MONITOR_KINDS].map((k) => (
          <PageLink key={k.key ?? 'any'} href={hrefWith(base, params, { kind: k.key })}>{params.kind === k.key ? <strong>{k.label}</strong> : k.label}</PageLink>
        ))}
      </div>
      <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
        {board.length ? (
          <Table>
            <thead>
              <tr><Th /><Th>Target</Th><Th>Check</Th><Th>Client</Th><Th>Detail</Th><Th className="text-right">30-day uptime</Th><Th>Response</Th><Th>Since</Th>{canWrite && live ? <Th /> : null}</tr>
            </thead>
            <tbody>
              {board.map((r) => (
                <tr key={r.monitor.id} data-testid="monitor-row" className={r.monitor.enabled ? '' : 'opacity-60'}>
                  <Td className="w-6"><StateDot state={r.monitor.state} enabled={r.monitor.enabled} /></Td>
                  <Td><PageLink mono href={`${base}/${r.monitor.id}`}>{r.monitor.target}</PageLink></Td>
                  <Td className="text-sm whitespace-nowrap">{kindLabel(r.monitor.kind)}</Td>
                  <Td className="text-sm"><PageLink href={`${basePath}/clients/${r.monitor.clientId}`}>{r.clientName}</PageLink></Td>
                  <Td className="text-sm text-zinc-700">{r.monitor.detail ?? '—'}</Td>
                  <Td className={`text-right font-mono text-xs tabular-nums ${r.uptime < 0.99 ? 'font-semibold text-red-700' : r.uptime < 0.999 ? 'text-amber-800' : 'text-zinc-700'}`}>{formatUptime(r.uptime)}</Td>
                  <Td>{r.monitor.kind === 'http' ? <span className="inline-flex items-center gap-2"><Sparkline values={r.samples} width={72} height={20} />{r.samples.length ? <span className="font-mono text-xs text-zinc-600 tabular-nums">{`${r.samples[r.samples.length - 1]} ms`}</span> : null}</span> : <span className="text-zinc-500">—</span>}</Td>
                  <Td className="text-xs whitespace-nowrap text-zinc-600">{r.monitor.lastChangeAt ? <time title={formatDateTime(r.monitor.lastChangeAt)}>{formatRelative(r.monitor.lastChangeAt, now)}</time> : '—'}</Td>
                  {canWrite && live ? <Td>{r.monitor.enabled ? <ConfirmButton action={checkNowAction.bind(null, ctx.business.slug, ctx.environment, r.monitor.id)} variant="ghost">Check</ConfirmButton> : null}</Td> : null}
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState title={params.state || params.kind || params.q ? 'No monitors match' : 'Nothing is watched yet'}>Open an asset in the Estate and add its standard checks.</EmptyState>
        )}
      </div>
    </>
  );
}

export async function MonitorPage({ ctx, basePath, params }: PortalPageProps) {
  const now = new Date();
  const today = todayFor(ctx, now);
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canWrite = can(ctx, P.estateWrite);
  const d = await withScope(ctx, P.estateRead, (s) => getMonitor(s, params.id, now));
  const { monitor, asset, client } = d;
  const cfg = monitor.config;
  const help = MONITOR_KINDS.find((k) => k.key === monitor.kind)?.help;

  return (
    <>
      <BackLink href={`${basePath}/estate/${asset.id}`}>{asset.name}</BackLink>
      <PageHeader
        title={`${labelOf(MONITOR_KINDS, monitor.kind)}: ${monitor.target}`}
        description={help}
        actions={canWrite ? (
          <>
            {mode === 'live' && monitor.enabled ? <ConfirmButton action={checkNowAction.bind(null, slug, mode, monitor.id)} variant="primary">Check now</ConfirmButton> : null}
            <DialogButton label="Edit" title="Edit this monitor" wide testId="edit-monitor"><MonitorForm action={updateMonitorAction.bind(null, slug, mode, monitor.id)} row={monitor} idPrefix="monitor" submitLabel="Save" /></DialogButton>
            <ConfirmButton action={setMonitorEnabledAction.bind(null, slug, mode, monitor.id, !monitor.enabled)} variant="secondary">{monitor.enabled ? 'Pause' : 'Resume'}</ConfirmButton>
            <ConfirmButton action={removeMonitorAction.bind(null, slug, mode, monitor.id)} confirmTitle="Remove this monitor?" confirmBody="Its history stays; it can be brought back from the Data section." confirmLabel="Remove" variant="ghost">Remove</ConfirmButton>
          </>
        ) : null}
      />
      <Card className="mb-4">
        <Facts>
          <Fact label="State"><span className="inline-flex items-center gap-2"><StateBadge state={monitor.state} enabled={monitor.enabled} />{monitor.failures ? <span className="text-xs text-zinc-600">{`${monitor.failures} failed in a row`}</span> : null}</span></Fact>
          <Fact label="Detail">{monitor.detail ?? '—'}</Fact>
          <Fact label="Since">{monitor.lastChangeAt ? <time title={formatDateTime(monitor.lastChangeAt)}>{formatRelative(monitor.lastChangeAt, now)}</time> : '—'}</Fact>
          <Fact label="30-day uptime"><span className="font-mono">{formatUptime(d.uptime)}</span></Fact>
          <Fact label="Client">{client ? <PageLink href={`${basePath}/clients/${client.id}`}>{client.name}</PageLink> : '—'}</Fact>
          <Fact label="Asset"><PageLink mono href={`${basePath}/estate/${asset.id}`}>{asset.name}</PageLink></Fact>
          {monitor.expiresOn ? <Fact label="Expires"><When day={monitor.expiresOn} today={today} warnDays={30} /></Fact> : null}
          <Fact label="Last checked">{monitor.checkedOn ?? 'Not yet'}</Fact>
        </Facts>
        <dl className="mt-4 grid gap-x-4 gap-y-2 border-t border-zinc-100 pt-3 text-sm sm:grid-cols-2">
          {cfg.path ? <div><dt className="text-xs text-zinc-600">Path</dt><dd><Mono>{cfg.path}</Mono></dd></div> : null}
          {cfg.contains ? <div><dt className="text-xs text-zinc-600">Page must contain</dt><dd><Mono>{cfg.contains}</Mono></dd></div> : null}
          {cfg.recordType ? <div><dt className="text-xs text-zinc-600">Record</dt><dd><Mono>{cfg.recordType}</Mono></dd></div> : null}
          {cfg.values?.length ? <div><dt className="text-xs text-zinc-600">Expected values</dt><dd>{cfg.values.map((v) => <Mono key={v} className="block">{v}</Mono>)}</dd></div> : null}
          {cfg.dkimSelectors?.length ? <div><dt className="text-xs text-zinc-600">DKIM selectors</dt><dd><Mono>{cfg.dkimSelectors.join(', ')}</Mono></dd></div> : null}
        </dl>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Incidents" description="Each time this check went down, and for how long." tone="rose" flush>
          {d.incidents.length ? (
            <Table>
              <thead><tr><Th>Started</Th><Th>Ended</Th><Th>Lasted</Th><Th>What we saw</Th></tr></thead>
              <tbody>
                {d.incidents.map((i) => (
                  <tr key={i.id} data-testid="incident-row">
                    <Td className="text-sm whitespace-nowrap">{formatDateTime(i.startedAt)}</Td>
                    <Td className="text-sm whitespace-nowrap">{i.endedAt ? formatDateTime(i.endedAt) : <span className="font-semibold text-red-700">Still down</span>}</Td>
                    <Td className="text-sm tabular-nums">{duration(i.startedAt, i.endedAt ?? now)}</Td>
                    <Td className="text-sm text-zinc-700">{i.detail}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : <EmptyState title="No incidents">This check has not gone down.</EmptyState>}
        </Card>
        <Card title="Response time" description="Recent runs, in milliseconds." tone="sky">
          {monitor.kind === 'http' && d.samples.length > 1 ? (
            <>
              <Sparkline values={d.samples} width={280} height={60} />
              <p className="mt-2 font-mono text-xs text-zinc-600">{`min ${Math.min(...d.samples)} · max ${Math.max(...d.samples)} · last ${d.samples[d.samples.length - 1]} ms`}</p>
            </>
          ) : <p className="text-sm text-zinc-600">{monitor.kind === 'http' ? 'Not enough runs yet.' : 'Only site checks are timed.'}</p>}
        </Card>
      </div>
    </>
  );
}
