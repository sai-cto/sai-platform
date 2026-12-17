/**
 * Monitors: adding and changing them, running them (every 15 minutes in Live, or "Check now"),
 * their incidents, and the board.
 *
 * What is written, and when: a monitor's row changes only when its state, detail, failure count or
 * expiry changes, plus once a day ("checked today"). A run summary (labs_sweeps) is written when
 * anything changed or at least hourly. So a quiet estate adds a few log entries an hour, not one
 * per check.
 */
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { loadModuleSettings } from '@/core/modules/config';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { incidentEntity, monitorEntity, sweepEntity } from '../entities';
import { liveProbe, type Probe } from '../net';
import { P } from '../permissions';
import { DNS_TYPES, MONITOR_KINDS, STANDARD_MONITORS, cleanHostname, dnsVerdict, emailAuthVerdict, expiryVerdict, httpVerdict, localDay, nextMonitorState, registrableDomain, stateRank, uptimeShare, type Verdict } from '../rules';
import { labsAssets, labsClients, labsIncidents, labsMonitors, labsSweeps } from '../schema';
import { mergeSettings, type LabsSettings } from '../settings';
import type { DnsType, MonitorConfig, MonitorKind, MonitorState, SweepResult } from '../types';
import { check, choice, findRow, refuseSecrets, textField } from './common';

export type MonitorRow = typeof labsMonitors.$inferSelect;
export type IncidentRow = typeof labsIncidents.$inferSelect;

const m = labsMonitors;
const CONCURRENCY = 6;
const SWEEP_HEARTBEAT_MS = 55 * 60 * 1000;
/** A sweep older than this means the scheduler has stopped (it runs every 15 minutes). */
export const STALE_SWEEP_MS = 90 * 60 * 1000;

// ---- running one check ----------------------------------------------------------------------------

/** The address the site check opens. */
export function httpUrl(target: string, config: MonitorConfig): string {
  if (/^https?:\/\//i.test(target)) return target;
  const path = config.path?.trim() || '/';
  return `https://${target}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Asks the network about one monitor and turns the answer into a verdict. Never throws. */
export async function probeMonitor(monitor: Pick<MonitorRow, 'kind' | 'target' | 'config'>, probe: Probe, settings: LabsSettings, today: string): Promise<Verdict> {
  try {
    const { kind, target, config } = monitor;
    if (kind === 'http') {
      const r = await probe.http(httpUrl(target, config));
      const contains = config.contains?.trim();
      return httpVerdict({ ...r, containsOk: contains && r.body !== undefined ? r.body.includes(contains) : undefined }, settings.slowMs);
    }
    if (kind === 'tls') {
      const r = await probe.tls(target);
      if (r.error) return { state: 'down', detail: r.error, expiresOn: r.validTo ?? null };
      return expiryVerdict('Certificate', r.validTo ?? null, today, settings.certWarnDays, 7);
    }
    if (kind === 'dns') {
      const type = config.recordType ?? 'A';
      const r = await probe.dns(target, type);
      if (r.error) return { state: 'down', detail: r.error };
      return dnsVerdict(type, config.values ?? [], r.values);
    }
    if (kind === 'email_auth') {
      const selectors = config.dkimSelectors ?? [];
      const [txt, dmarc, mx, ...dkim] = await Promise.all([
        probe.dns(target, 'TXT'),
        probe.dns(`_dmarc.${target}`, 'TXT'),
        probe.dns(target, 'MX'),
        ...selectors.flatMap((sel) => [probe.dns(`${sel}._domainkey.${target}`, 'TXT'), probe.dns(`${sel}._domainkey.${target}`, 'CNAME')]),
      ]);
      const failed = [txt, dmarc, mx].find((r) => r.error);
      if (failed) return { state: 'down', detail: `DNS lookup failed: ${failed.error}` };
      const found = selectors.map((selector, i) => ({ selector, found: dkim[2 * i].values.some((v) => /p=/.test(v)) || dkim[2 * i + 1].values.length > 0 }));
      return emailAuthVerdict({ spf: txt.values.map((v) => v.replace(/"\s*"/g, '').replace(/^"|"$/g, '')), dmarc: dmarc.values.map((v) => v.replace(/^"|"$/g, '')), mx: mx.values, dkim: found });
    }
    const domain = registrableDomain(target) ?? target;
    const r = await probe.rdap(domain);
    // The registries' lookup is sometimes unavailable: that is a warning, never "down".
    if (r.error) return { state: 'warn', detail: `Could not read the registration: ${r.error}` };
    return expiryVerdict('Domain', r.expiresOn ?? null, today, settings.domainWarnDays, 14);
  } catch (error) {
    return { state: 'down', detail: error instanceof Error ? error.message : 'Check failed' };
  }
}

/** Saves what one check found, only where something changed, and opens or closes its incident. */
async function applyVerdict(s: Scope, monitor: MonitorRow, verdict: Verdict, now: Date, settings: LabsSettings): Promise<boolean> {
  const next = nextMonitorState(monitor, verdict, settings.failuresBeforeDown);
  const today = localDay(now, s.ctx.business.timeZone);
  const patch: Partial<MonitorRow> = {};
  if (next.state !== monitor.state) Object.assign(patch, { state: next.state, lastChangeAt: now });
  if (next.detail !== monitor.detail) patch.detail = next.detail;
  if (next.failures !== monitor.failures) patch.failures = next.failures;
  if (verdict.expiresOn !== undefined && (verdict.expiresOn ?? null) !== monitor.expiresOn) patch.expiresOn = verdict.expiresOn ?? null;
  if (monitor.checkedOn !== today) patch.checkedOn = today;
  if (!Object.keys(patch).length) return false;
  await updateRecord(s, monitorEntity, monitor.id, patch);
  if (next.state === 'down' && monitor.state !== 'down') {
    await createRecord(s, incidentEntity, { monitorId: monitor.id, clientId: monitor.clientId, startedAt: now, detail: next.detail });
  } else if (monitor.state === 'down' && next.state !== 'down') {
    const open = await s.db.select({ id: labsIncidents.id }).from(labsIncidents).where(and(s.where(labsIncidents), eq(labsIncidents.monitorId, monitor.id), isNull(labsIncidents.endedAt)));
    for (const i of open) await updateRecord(s, incidentEntity, i.id, { endedAt: now });
  }
  return patch.state !== undefined || patch.detail !== undefined || patch.expiresOn !== undefined;
}

/** Runs `work` over the items, a few at a time. */
async function pool<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]);
    }
  }));
  return results;
}

/**
 * One run of every monitor that is due (domain expiry once a day, the rest every run). Used by
 * the schedule in Live, and by the tests with a fake probe.
 */
export async function sweepMonitors(s: Scope, now: Date, probe: Probe): Promise<{ checked: number; changed: number }> {
  const started = Date.now();
  const settings = mergeSettings(await loadModuleSettings<Record<string, unknown>>(s.ctx));
  const today = localDay(now, s.ctx.business.timeZone);
  const all = await s.db.select().from(m).where(and(s.where(m), eq(m.enabled, true)));
  const due = all.filter((x) => x.kind !== 'domain_expiry' || x.checkedOn !== today || x.state === 'unknown');
  const verdicts = await pool(due, (x) => probeMonitor(x, probe, settings, today));
  let changed = 0;
  const results: SweepResult[] = [];
  for (const [i, monitor] of due.entries()) {
    if (await applyVerdict(s, monitor, verdicts[i], now, settings)) changed++;
    results.push({ id: monitor.id, state: nextMonitorState(monitor, verdicts[i], settings.failuresBeforeDown).state, ms: verdicts[i].ms ?? null });
  }
  const [last] = await s.db.select({ ranAt: labsSweeps.ranAt }).from(labsSweeps).where(s.where(labsSweeps)).orderBy(desc(labsSweeps.ranAt)).limit(1);
  if (changed || !last || now.getTime() - last.ranAt.getTime() >= SWEEP_HEARTBEAT_MS) {
    const states = await s.db.select({ state: m.state, n: sql<number>`count(*)::int` }).from(m).where(and(s.where(m), eq(m.enabled, true))).groupBy(m.state);
    const n = (state: MonitorState) => states.find((x) => x.state === state)?.n ?? 0;
    await createRecord(s, sweepEntity, { ranAt: now, checked: due.length, up: n('up'), warn: n('warn'), down: n('down'), changed, durationMs: Date.now() - started, results });
  }
  return { checked: due.length, changed };
}

/** The scheduled task: Live only (test mode has made-up results and never reaches the internet). */
export async function scheduledSweep(s: Scope, now: Date): Promise<string> {
  if (s.ctx.environment !== 'live') return 'live only';
  const { checked, changed } = await sweepMonitors(s, now, liveProbe);
  return `${checked} checked, ${changed} changed`;
}

/** "Check now": asks the network first, with no database transaction open, then saves. */
export async function checkNow(ctx: BusinessContext, id: string, probe: Probe = liveProbe): Promise<MonitorState> {
  if (probe === liveProbe && ctx.environment !== 'live') throw new ValidationError('Test mode never reaches the internet: its results are made up. Switch to Live to check for real.');
  const settings = mergeSettings(await loadModuleSettings<Record<string, unknown>>(ctx));
  const monitor = await withScope(ctx, P.estateWrite, (s) => findRow(s, m, id, 'monitor'));
  const now = new Date();
  const verdict = await probeMonitor(monitor, probe, settings, localDay(now, ctx.business.timeZone));
  return withScope(ctx, P.estateWrite, async (s) => {
    const fresh = await findRow(s, m, id, 'monitor');
    await applyVerdict(s, fresh, verdict, now, settings);
    return (await findRow(s, m, id, 'monitor')).state;
  });
}

// ---- adding and changing --------------------------------------------------------------------------

const lines = (text: string) => text.split(/[\n,]+/).map((v) => v.trim()).filter(Boolean);
const monitorFields = z.object({
  kind: choice(MONITOR_KINDS.map((k) => k.key), 'Choose what to check.'),
  target: z.string().trim().min(1, 'Type what to check: a hostname, or for the site check an https address.').max(500),
  path: textField('The path', 300),
  contains: textField('The text to look for', 200),
  recordType: z.string().optional().transform((v) => (DNS_TYPES.includes(v as DnsType) ? (v as DnsType) : 'A')),
  values: z.string().max(4000, 'Too many values.').optional().transform((v) => lines(v ?? '').slice(0, 20)),
  dkimSelectors: z.string().max(400).optional().transform((v) => lines(v ?? '').slice(0, 8)),
});

/** The target and settings of a monitor, checked for its kind. */
function monitorConfig(input: z.infer<typeof monitorFields>): { kind: MonitorKind; target: string; config: MonitorConfig } {
  // DNS values are public by nature (a DKIM public key is long and random): only real key shapes are refused there.
  refuseSecrets({ values: input.values }, { randomness: false });
  const { kind } = input;
  let target: string;
  if (kind === 'http' && /^https?:\/\//i.test(input.target)) {
    let url: URL;
    try {
      url = new URL(input.target);
    } catch {
      throw new ValidationError('That is not a web address.');
    }
    if (url.username || url.password) throw new ValidationError('A web address with a login in it is never stored. Keep logins in Dashlane.');
    if (!cleanHostname(url.hostname)) throw new ValidationError('That web address has no proper hostname.');
    target = url.toString();
  } else {
    const host = cleanHostname(input.target);
    if (!host) throw new ValidationError('That is not a hostname, like www.example.com.');
    target = kind === 'domain_expiry' ? (registrableDomain(host) ?? host) : host;
  }
  if (input.dkimSelectors.some((sel) => !/^[a-z0-9._-]{1,63}$/i.test(sel))) throw new ValidationError('A DKIM selector is letters, digits, dots and dashes only.');
  const config: MonitorConfig =
    kind === 'http' ? { path: input.path ?? undefined, contains: input.contains ?? undefined } : kind === 'dns' ? { recordType: input.recordType, values: input.values } : kind === 'email_auth' ? { dkimSelectors: input.dkimSelectors } : {};
  return { kind, target, config: JSON.parse(JSON.stringify(config)) as MonitorConfig };
}

export async function addMonitor(ctx: BusinessContext, assetId: string, raw: unknown): Promise<MonitorRow> {
  const fields = monitorConfig(check(monitorFields, raw, { skip: ['values'] }));
  return withScope(ctx, P.estateWrite, async (s) => {
    const asset = await findRow(s, labsAssets, assetId, 'asset');
    const same = await s.db.$count(m, and(s.where(m), eq(m.assetId, assetId), eq(m.kind, fields.kind), eq(m.target, fields.target)));
    if (same) throw new ValidationError('This asset already has that check.');
    return createRecord(s, monitorEntity, { ...fields, assetId, clientId: asset.clientId });
  });
}

export async function updateMonitor(ctx: BusinessContext, id: string, raw: unknown): Promise<void> {
  await withScope(ctx, P.estateWrite, async (s) => {
    const row = await findRow(s, m, id, 'monitor');
    const fields = monitorConfig(check(monitorFields, { ...(raw as object), kind: row.kind }, { skip: ['values'] }));
    const changed = fields.target !== row.target || JSON.stringify(fields.config) !== JSON.stringify(row.config);
    // A changed check starts again from "not checked yet".
    await updateRecord(s, monitorEntity, id, changed ? { target: fields.target, config: fields.config, state: 'unknown', detail: null, failures: 0, lastChangeAt: new Date() } : {});
  });
}

/** Adds the usual checks for the asset's kind that it does not have yet. */
export async function addStandardMonitors(ctx: BusinessContext, assetId: string): Promise<number> {
  return withScope(ctx, P.estateWrite, async (s) => {
    const asset = await findRow(s, labsAssets, assetId, 'asset');
    const host = cleanHostname(asset.hostname ?? asset.name);
    if (!host) throw new ValidationError('Give this asset its hostname first.');
    const existing = await s.db.select({ kind: m.kind }).from(m).where(and(s.where(m), eq(m.assetId, assetId)));
    let added = 0;
    for (const kind of STANDARD_MONITORS[asset.kind] ?? []) {
      if (existing.some((e) => e.kind === kind)) continue;
      const target = kind === 'domain_expiry' || kind === 'email_auth' ? (registrableDomain(host) ?? host) : host;
      await createRecord(s, monitorEntity, { assetId, clientId: asset.clientId, kind, target, config: {} });
      added++;
    }
    if (!added) throw new ValidationError(STANDARD_MONITORS[asset.kind] ? 'It already has the usual checks.' : 'There are no usual checks for this kind of asset. Add one by hand.');
    return added;
  });
}

export async function setMonitorEnabled(ctx: BusinessContext, id: string, enabled: boolean): Promise<void> {
  await withScope(ctx, P.estateWrite, async (s) => {
    const row = await findRow(s, m, id, 'monitor');
    if (row.enabled === enabled) return;
    await updateRecord(s, monitorEntity, id, enabled ? { enabled, state: 'unknown', detail: null, failures: 0, lastChangeAt: new Date() } : { enabled });
  });
}

export async function removeMonitor(ctx: BusinessContext, id: string): Promise<string> {
  return withScope(ctx, P.estateWrite, async (s) => {
    const row = await findRow(s, m, id, 'monitor');
    await archiveRecord(s, monitorEntity, id);
    return row.assetId;
  });
}

// ---- the board ------------------------------------------------------------------------------------

/** Response times from the latest runs, oldest first, per monitor. */
async function samples(s: Scope, ids: string[], count = 24): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  if (!ids.length) return out;
  const sweeps = await s.db.select({ results: labsSweeps.results }).from(labsSweeps).where(s.where(labsSweeps)).orderBy(desc(labsSweeps.ranAt)).limit(count);
  for (const sweep of sweeps.reverse())
    for (const r of sweep.results) if (r.ms != null && ids.includes(r.id)) out.set(r.id, [...(out.get(r.id) ?? []), r.ms]);
  return out;
}

export type BoardRow = { monitor: MonitorRow; assetName: string; clientName: string; uptime: number; samples: number[] };

export async function monitorBoard(s: Scope, f: { state?: string; kind?: string; q?: string }, now: Date) {
  const rows = await s.db
    .select({ monitor: m, assetName: labsAssets.name, clientName: labsClients.name })
    .from(m)
    .innerJoin(labsAssets, eq(labsAssets.id, m.assetId))
    .innerJoin(labsClients, eq(labsClients.id, m.clientId))
    .where(
      and(
        s.where(m),
        f.state === 'paused' ? eq(m.enabled, false) : f.state && ['up', 'warn', 'down', 'unknown'].includes(f.state) ? and(eq(m.enabled, true), eq(m.state, f.state as MonitorState)) : undefined,
        MONITOR_KINDS.some((k) => k.key === f.kind) ? eq(m.kind, f.kind as MonitorKind) : undefined,
        f.q?.trim() ? or(sql`${m.target} ilike ${`%${f.q.trim()}%`}`, sql`${labsClients.name} ilike ${`%${f.q.trim()}%`}`) : undefined,
      ),
    );
  const from = new Date(now.getTime() - 30 * 86_400_000);
  const ids = rows.map((r) => r.monitor.id);
  const incidents = ids.length ? await s.db.select().from(labsIncidents).where(and(s.where(labsIncidents), inArray(labsIncidents.monitorId, ids), or(isNull(labsIncidents.endedAt), gte(labsIncidents.endedAt, from)))) : [];
  const times = await samples(s, ids);
  const board: BoardRow[] = rows
    .map((r) => ({ ...r, uptime: uptimeShare(incidents.filter((i) => i.monitorId === r.monitor.id), from, now), samples: times.get(r.monitor.id) ?? [] }))
    .sort((a, b) => Number(b.monitor.enabled) - Number(a.monitor.enabled) || stateRank(a.monitor.state) - stateRank(b.monitor.state) || a.clientName.localeCompare(b.clientName) || a.monitor.target.localeCompare(b.monitor.target));
  return board;
}

export async function monitorCounts(s: Scope) {
  const groups = await s.db.select({ state: m.state, enabled: m.enabled, n: sql<number>`count(*)::int` }).from(m).where(s.where(m)).groupBy(m.state, m.enabled);
  const on = (state: MonitorState) => groups.filter((g) => g.enabled && g.state === state).reduce((n, g) => n + g.n, 0);
  return { up: on('up'), warn: on('warn'), down: on('down'), unknown: on('unknown'), paused: groups.filter((g) => !g.enabled).reduce((n, g) => n + g.n, 0), all: groups.reduce((n, g) => n + g.n, 0) };
}

export async function lastSweep(s: Scope) {
  const [row] = await s.db.select().from(labsSweeps).where(s.where(labsSweeps)).orderBy(desc(labsSweeps.ranAt)).limit(1);
  return row ?? null;
}

export async function getMonitor(s: Scope, id: string, now: Date) {
  const monitor = await findRow(s, m, id, 'monitor');
  const asset = await findRow(s, labsAssets, monitor.assetId, 'asset');
  const [client] = await s.db.select().from(labsClients).where(and(s.where(labsClients, 'include'), eq(labsClients.id, monitor.clientId)));
  const incidents = await s.db.select().from(labsIncidents).where(and(s.where(labsIncidents), eq(labsIncidents.monitorId, id))).orderBy(desc(labsIncidents.startedAt)).limit(25);
  const from = new Date(now.getTime() - 30 * 86_400_000);
  const times = (await samples(s, [id], 48)).get(id) ?? [];
  return { monitor, asset, client, incidents, uptime: uptimeShare(incidents, from, now), samples: times };
}

/** Monitors whose certificate or domain expires within the window, soonest first. */
export async function expiringSoon(s: Scope, until: string) {
  return s.db
    .select({ monitor: m, clientName: labsClients.name })
    .from(m)
    .innerJoin(labsClients, eq(labsClients.id, m.clientId))
    .where(and(s.where(m), eq(m.enabled, true), inArray(m.kind, ['tls', 'domain_expiry']), sql`${m.expiresOn} <= ${until}`))
    .orderBy(asc(m.expiresOn));
}
