/**
 * SAI Labs' rules, with no database or network code: labels, money arithmetic, calendar days,
 * and how a check's raw result becomes up / warn / down. Tested in rules.test.ts.
 */
import type {
  AccountOwner,
  AssetKind,
  ClientKind,
  ClientStatus,
  DnsType,
  EngagementKind,
  EngagementStatus,
  HeldBy,
  Interval,
  InvoiceStatus,
  MonitorKind,
  MonitorState,
  NoteKind,
  ServiceLine,
} from './types';

type Choice<K extends string> = { key: K; label: string };
export const labelOf = <K extends string>(choices: readonly Choice<K>[], key: K | null | undefined): string => choices.find((c) => c.key === key)?.label ?? (key ? String(key) : '—');
export const isKey = <K extends string>(choices: readonly Choice<K>[], value: unknown): value is K => choices.some((c) => c.key === value);

// ---- clients -------------------------------------------------------------------------------------

export const CLIENT_KINDS: Choice<ClientKind>[] = [
  { key: 'business', label: 'Local business' },
  { key: 'student_org', label: 'Student org' },
  { key: 'startup', label: 'Startup' },
  { key: 'nonprofit', label: 'Nonprofit' },
  { key: 'internal', label: 'SAI business' },
];
export const CLIENT_STATUSES: Choice<ClientStatus>[] = [
  { key: 'prospect', label: 'Prospect' },
  { key: 'active', label: 'Active' },
  { key: 'paused', label: 'Paused' },
  { key: 'former', label: 'Former' },
];
export const NOTE_KINDS: Choice<NoteKind>[] = [
  { key: 'note', label: 'Note' },
  { key: 'call', label: 'Call' },
  { key: 'meeting', label: 'Meeting' },
  { key: 'email', label: 'Email' },
];
/** A call, meeting or email counts as being in touch; a note to ourselves does not. */
export const isContact = (kind: NoteKind): boolean => kind !== 'note';

// ---- engagements (what a client buys) ------------------------------------------------------------

export const SERVICE_LINES: Choice<ServiceLine>[] = [
  { key: 'website', label: 'Websites' },
  { key: 'consulting', label: 'Consulting' },
  { key: 'software', label: 'Software' },
];

/** Each kind of engagement, its service line, and whether it has a one-time and/or recurring price. */
export const ENGAGEMENT_KINDS: (Choice<EngagementKind> & { line: ServiceLine; oneTime: boolean; recurring: boolean })[] = [
  { key: 'build', label: 'Site build', line: 'website', oneTime: true, recurring: false },
  { key: 'care_plan', label: 'Care plan', line: 'website', oneTime: false, recurring: true },
  { key: 'package', label: 'Consulting package', line: 'consulting', oneTime: true, recurring: false },
  { key: 'hourly', label: 'Hourly consulting', line: 'consulting', oneTime: false, recurring: false },
  { key: 'retainer', label: 'Retainer', line: 'consulting', oneTime: false, recurring: true },
  { key: 'license', label: 'Software licence', line: 'software', oneTime: false, recurring: true },
];
export const lineOf = (kind: EngagementKind): ServiceLine => ENGAGEMENT_KINDS.find((k) => k.key === kind)?.line ?? 'website';
export const isRecurringKind = (kind: EngagementKind): boolean => ENGAGEMENT_KINDS.find((k) => k.key === kind)?.recurring ?? false;

export const ENGAGEMENT_STATUSES: Choice<EngagementStatus>[] = [
  { key: 'proposed', label: 'Proposed' },
  { key: 'active', label: 'Active' },
  { key: 'paused', label: 'Paused' },
  { key: 'ended', label: 'Ended' },
];
export const INTERVALS: Choice<Interval>[] = [
  { key: 'month', label: 'per month' },
  { key: 'year', label: 'per year' },
];

/** A price per month, whatever its interval (a yearly price is spread over twelve months). */
export function monthlyCents(cents: number, interval: Interval | null | undefined): number {
  if (!cents || !interval) return 0;
  return interval === 'year' ? Math.round(cents / 12) : cents;
}

type RecurringLike = { kind: EngagementKind; status: EngagementStatus; recurringCents: number; interval: Interval | null };
/** Monthly recurring revenue of an engagement: only active, recurring ones count. */
export const engagementMrr = (e: RecurringLike): number => (e.status === 'active' && isRecurringKind(e.kind) ? monthlyCents(e.recurringCents, e.interval) : 0);

/**
 * The month ('YYYY-MM') a recurring engagement should be invoiced for today, or null when this is
 * not one of its months: monthly plans every month; yearly plans in the month they renew. Plans
 * that have not started, or have ended, are not invoiced.
 */
export function billingPeriod(e: RecurringLike & { startedOn: string | null; endsOn: string | null; renewsOn: string | null }, today: string): string | null {
  if (engagementMrr(e) === 0) return null;
  if (e.startedOn && e.startedOn > today) return null;
  if (e.endsOn && e.endsOn < today) return null;
  const month = today.slice(0, 7);
  if (e.interval === 'month') return month;
  return e.renewsOn && e.renewsOn.slice(5, 7) === month.slice(5, 7) ? month : null;
}

// ---- invoices ------------------------------------------------------------------------------------

export const INVOICE_STATUSES: Choice<InvoiceStatus>[] = [
  { key: 'draft', label: 'Draft' },
  { key: 'sent', label: 'Sent' },
  { key: 'paid', label: 'Paid' },
  { key: 'void', label: 'Void' },
];
/** Sent, unpaid and past its due day. */
export const isOverdue = (i: { status: InvoiceStatus; dueOn: string | null }, today: string): boolean => i.status === 'sent' && Boolean(i.dueOn && i.dueOn < today);
/** What is still owed on an invoice. */
export const owedCents = (i: { status: InvoiceStatus; amountCents: number; paidCents: number }): number => (i.status === 'sent' ? Math.max(0, i.amountCents - i.paidCents) : 0);

/** "December 2026" for '2026-12'. */
export function periodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// ---- assets and Dashlane references --------------------------------------------------------------

export const ASSET_KINDS: (Choice<AssetKind> & { monitors: MonitorKind[] })[] = [
  { key: 'site', label: 'Website', monitors: ['http', 'tls'] },
  { key: 'domain', label: 'Domain', monitors: ['domain_expiry', 'email_auth', 'dns'] },
  { key: 'dns', label: 'DNS zone', monitors: ['dns'] },
  { key: 'email', label: 'Email', monitors: ['email_auth', 'dns'] },
  { key: 'hosting', label: 'Hosting', monitors: [] },
  { key: 'repo', label: 'Repository', monitors: [] },
  { key: 'app', label: 'App', monitors: ['http', 'tls'] },
  { key: 'account', label: 'Account', monitors: [] },
];
/** The checks a new asset of this kind gets from "Add standard checks". */
export const STANDARD_MONITORS: Partial<Record<AssetKind, MonitorKind[]>> = { site: ['http', 'tls'], app: ['http', 'tls'], domain: ['domain_expiry', 'email_auth'], email: ['email_auth'] };

export const ACCOUNT_OWNERS: Choice<AccountOwner>[] = [
  { key: 'client', label: 'Client’s account' },
  { key: 'sai', label: 'SAI’s account' },
];
export const HELD_BY: Choice<HeldBy>[] = [
  { key: 'sai', label: 'SAI only' },
  { key: 'client', label: 'Client only' },
  { key: 'both', label: 'SAI and the client' },
];

/** When a Dashlane item should next be rotated, or null when it has no rotation rule. */
export function rotationDue(r: { rotateEveryDays: number | null; lastRotatedOn: string | null; createdAt: Date }): string | null {
  if (!r.rotateEveryDays) return null;
  const from = r.lastRotatedOn ?? r.createdAt.toISOString().slice(0, 10);
  return addDays(from, r.rotateEveryDays);
}

/** A hostname, lower case, with no scheme, path, port or trailing dot; null when it is not one. */
export function cleanHostname(raw: string | null | undefined): string | null {
  let text = (raw ?? '').trim().toLowerCase();
  if (!text) return null;
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/\.$/, '');
  if (text.includes('@')) return null;
  if (text.length > 253 || !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(text)) return null;
  return text;
}

/** Endings under which one more label is the registrable domain ("example.co.uk"). Kept short on purpose. */
const TWO_PART_ENDINGS = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'co.jp', 'com.br', 'co.in', 'github.io', 'vercel.app', 'netlify.app', 'pages.dev', 'myshopify.com', 'herokuapp.com']);

/** The domain someone registers: "www.shop.example.com" → "example.com". Groups an asset with its relatives. */
export function registrableDomain(hostname: string | null | undefined): string | null {
  const host = cleanHostname(hostname);
  if (!host) return null;
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join('.');
  return TWO_PART_ENDINGS.has(lastTwo) ? parts.slice(-3).join('.') : lastTwo;
}

// ---- monitors ------------------------------------------------------------------------------------

export const MONITOR_KINDS: (Choice<MonitorKind> & { help: string })[] = [
  { key: 'http', label: 'Site answers', help: 'Opens the page over https: it must answer 2xx or 3xx, in time, and contain the text given.' },
  { key: 'tls', label: 'Certificate', help: 'The https certificate is valid for the hostname and not about to expire.' },
  { key: 'dns', label: 'DNS records', help: 'The records are exactly the values given (or exist, when none are given). Catches a record someone changed.' },
  { key: 'email_auth', label: 'Email security', help: 'SPF, DMARC and the DKIM selectors given are published and sensible, so mail is not spoofed or junked.' },
  { key: 'domain_expiry', label: 'Domain expiry', help: 'The registration does not lapse (checked once a day through the registry’s public RDAP).' },
];
export const MONITOR_STATES: Choice<MonitorState>[] = [
  { key: 'down', label: 'Down' },
  { key: 'warn', label: 'Warning' },
  { key: 'unknown', label: 'Not checked yet' },
  { key: 'up', label: 'Up' },
];
export const DNS_TYPES: DnsType[] = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'];
/** Worst first, for sorting the board. */
export const stateRank = (state: MonitorState): number => ({ down: 0, warn: 1, unknown: 2, up: 3 })[state];
export const worst = (states: MonitorState[]): MonitorState => states.reduce<MonitorState>((a, b) => (stateRank(b) < stateRank(a) ? b : a), 'up');

export type Verdict = { state: Exclude<MonitorState, 'unknown'>; detail: string; expiresOn?: string | null; ms?: number | null };

/** The site check: status, time, and the text the page must contain. */
export function httpVerdict(r: { status?: number; ms?: number; error?: string; containsOk?: boolean; finalUrl?: string }, slowMs: number): Verdict {
  if (r.error) return { state: 'down', detail: r.error, ms: null };
  const status = r.status ?? 0;
  const where = r.finalUrl ? ` (${r.finalUrl})` : '';
  if (status >= 400 || status < 200) return { state: 'down', detail: `Answered ${status}${where}`, ms: r.ms ?? null };
  if (r.containsOk === false) return { state: 'down', detail: `Answered ${status} but the expected text is missing${where}`, ms: r.ms ?? null };
  // Details stay the same from one check to the next (the time is kept apart), so a healthy
  // monitor is not rewritten, and logged, every 15 minutes.
  if ((r.ms ?? 0) > slowMs) return { state: 'warn', detail: `Slow: over ${slowMs} ms${where}`, ms: r.ms ?? null };
  return { state: 'up', detail: `Answered ${status}${where}`, ms: r.ms ?? null };
}

/** Certificates and domains: down when close or past, a warning inside the warning window. */
export function expiryVerdict(what: 'Certificate' | 'Domain', expiresOn: string | null, today: string, warnDays: number, downDays: number): Verdict {
  if (!expiresOn) return { state: 'warn', detail: `${what}: no expiry date found` };
  const left = daysBetween(today, expiresOn);
  const when = left < 0 ? `expired ${-left} day${left === -1 ? '' : 's'} ago` : left === 0 ? 'expires today' : `expires in ${left} day${left === 1 ? '' : 's'}`;
  const state = left <= downDays ? 'down' : left <= warnDays ? 'warn' : 'up';
  return { state, detail: `${what} ${when} (${expiresOn})`, expiresOn };
}

/** A DNS value as written in different places, made comparable. */
export function normalizeDnsValue(type: DnsType, value: string): string {
  let v = value.trim();
  if (type === 'TXT') v = v.replace(/"\s*"/g, '').replace(/^"|"$/g, '');
  else v = v.toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '');
  return v;
}

/** DNS records against what we set up: missing or extra values are drift. */
export function dnsVerdict(type: DnsType, expected: string[], actual: string[]): Verdict {
  const want = [...new Set(expected.map((v) => normalizeDnsValue(type, v)).filter(Boolean))];
  const have = [...new Set(actual.map((v) => normalizeDnsValue(type, v)).filter(Boolean))];
  if (!want.length) return have.length ? { state: 'up', detail: `${type}: ${have.join(', ')}` } : { state: 'down', detail: `No ${type} record` };
  const missing = want.filter((v) => !have.includes(v));
  const extra = have.filter((v) => !want.includes(v));
  if (!missing.length && !extra.length) return { state: 'up', detail: `${type} matches (${have.length} value${have.length === 1 ? '' : 's'})` };
  const parts = [missing.length ? `missing ${missing.join(', ')}` : '', extra.length ? `unexpected ${extra.join(', ')}` : ''].filter(Boolean);
  return { state: 'down', detail: `${type} changed: ${parts.join('; ')}` };
}

/**
 * Email security for a domain: SPF (exactly one, not "+all"), DMARC (present; p=none is only a
 * start) and each DKIM selector we set up. A domain with no MX gets a warning, not an error.
 */
export function emailAuthVerdict(r: { spf: string[]; dmarc: string[]; mx: string[]; dkim: { selector: string; found: boolean }[] }): Verdict {
  const down: string[] = [];
  const warn: string[] = [];
  const spf = r.spf.filter((t) => /^v=spf1(\s|$)/i.test(t.trim()));
  if (spf.length === 0) down.push('no SPF record');
  else if (spf.length > 1) down.push(`${spf.length} SPF records (receivers reject them all)`);
  else if (/\+all\b/i.test(spf[0])) down.push('SPF allows anyone (+all)');
  else if (!/[~-]all\b/i.test(spf[0])) warn.push('SPF does not end in ~all or -all');
  const dmarc = r.dmarc.filter((t) => /^v=DMARC1/i.test(t.trim()));
  if (dmarc.length === 0) down.push('no DMARC record');
  else {
    const policy = /;\s*p=(\w+)/i.exec(dmarc[0])?.[1]?.toLowerCase();
    if (!policy) down.push('DMARC has no policy');
    else if (policy === 'none') warn.push('DMARC only monitors (p=none)');
  }
  for (const d of r.dkim) if (!d.found) down.push(`no DKIM key for selector "${d.selector}"`);
  if (r.mx.length === 0) warn.push('no MX record (does this domain get mail?)');
  if (down.length) return { state: 'down', detail: [...down, ...warn].join('; ') };
  if (warn.length) return { state: 'warn', detail: warn.join('; ') };
  return { state: 'up', detail: `SPF, DMARC${r.dkim.length ? ' and DKIM' : ''} in place` };
}

/**
 * The monitor's new state after a check. A failed check only turns a monitor down after
 * `threshold` failures in a row; before that it is a warning, so one blip is not an incident.
 */
export function nextMonitorState(prev: { state: MonitorState; failures: number }, verdict: Verdict, threshold: number): { state: MonitorState; failures: number; detail: string } {
  if (verdict.state !== 'down') return { state: verdict.state, failures: 0, detail: verdict.detail };
  const failures = prev.failures + 1;
  if (failures >= threshold || prev.state === 'down') return { state: 'down', failures, detail: verdict.detail };
  return { state: 'warn', failures, detail: `Failed once, checking again: ${verdict.detail}` };
}

/** Share of a window a monitor was up, from its incidents (each a start and an end or null). */
export function uptimeShare(incidents: { startedAt: Date; endedAt: Date | null }[], from: Date, to: Date): number {
  const span = to.getTime() - from.getTime();
  if (span <= 0) return 1;
  let down = 0;
  for (const i of incidents) {
    const start = Math.max(i.startedAt.getTime(), from.getTime());
    const end = Math.min((i.endedAt ?? to).getTime(), to.getTime());
    if (end > start) down += end - start;
  }
  return Math.max(0, 1 - down / span);
}

export const formatUptime = (share: number): string => (share >= 1 ? '100%' : `${(Math.floor(share * 10000) / 100).toFixed(2)}%`);

// ---- calendar days ('YYYY-MM-DD') ----------------------------------------------------------------

/** A real calendar day. Read back, because `new Date` quietly turns Feb 30 into Mar 2. */
export function isDay(text: string | null | undefined): text is string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text ?? '')) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(`${text}T`);
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Days from one calendar day to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The calendar day a moment falls on, in a time zone. */
export function localDay(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** "today", "in 5 days", "3 days ago". */
export function inDays(day: string, today: string): string {
  const days = daysBetween(today, day);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}
