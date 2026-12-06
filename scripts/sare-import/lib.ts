/**
 * Shared by the SA Real Estate importer: reading the AppFolio report exports (CSV files made
 * beforehand with AppFolio's own "Export as CSV"), stable ids, and small converters. Nothing here
 * talks to AppFolio.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Papa from 'papaparse';

export const REPO = path.resolve(__dirname, '..', '..');
export const DEFAULT_EXPORT_DIR = path.join(REPO, 'data', 'appfolio-raw');
export const COUNTS_FILE = path.join(REPO, 'data', 'appfolio-raw', 'import-counts.json');

export type Csv = Record<string, string>;

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export function exportDir(): string {
  return path.resolve(arg('--dir') ?? process.env.SARE_EXPORT_DIR ?? DEFAULT_EXPORT_DIR);
}

/** Every row of one export ([] when the file is not there). Group and total rows are still in it. */
export function readExport(dir: string, name: string): Csv[] {
  const file = path.join(dir, `${name}.csv`);
  if (!fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  const parsed = Papa.parse<Csv>(text, { header: true, skipEmptyLines: true });
  return parsed.data;
}

/**
 * Which database to write: this machine's (the default), or with `--target pilot --confirm-host <host>`
 * the website's database, through the shared pilot guard (scripts/lib/pilot-target.ts: the pilot
 * mark, the typed host, an encrypted connection, sai_app with row-level security, this code's
 * migrations). Only scripts/aws/import-sare.sh uses the pilot target, after an RDS snapshot.
 */
export async function connectTarget(requireEnv: (name: string) => string): Promise<'local' | 'pilot'> {
  const target = arg('--target');
  if (target && target !== 'pilot') throw new Error('Refusing: the only --target is "pilot" (the website\'s database).');
  if (target === 'pilot') {
    const { connectPilotDatabase } = await import('../lib/pilot-target');
    const { label } = await connectPilotDatabase(arg('--confirm-host'));
    console.log(`Target: the website's database (${label}).`);
    return 'pilot';
  }
  assertLocalDatabase(requireEnv('DATABASE_URL'));
  await assertUnmarkedDatabase(requireEnv('DATABASE_URL'));
  return 'local';
}

/** The local database only: never a hosted one, never the automated-test database. */
export function assertLocalDatabase(rawUrl: string): void {
  const url = new URL(rawUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) throw new Error(`Refusing: the Real Estate import only runs against a database on this machine (not ${url.hostname}).`);
  if (url.searchParams.has('host') || url.searchParams.has('hostaddr')) throw new Error('Refusing: a host given in the database URL query is not allowed.');
  if (url.pathname.replace(/^\//, '') === 'sai_test') throw new Error('Refusing: not the automated-test database.');
}

/**
 * A second check, after connecting: SAI's hosted databases carry a mark (a comment on the database,
 * put there by their deploy). A local development database has none. This catches a tunnel or a
 * forwarded port that makes a hosted database look like one on this machine.
 */
export async function assertUnmarkedDatabase(rawUrl: string): Promise<void> {
  const postgres = (await import('postgres')).default;
  const sql = postgres(rawUrl, { max: 1, onnotice: () => {} });
  try {
    const [db] = await sql`select shobj_description(oid, 'pg_database') as note from pg_database where datname = current_database()`;
    if (db?.note) throw new Error('Refusing: this database is marked as a hosted SAI database. The Real Estate import only loads a local development database.');
  } finally {
    await sql.end();
  }
}

/** The row id for an AppFolio record: always the same for the same business, mode and key. */
export function stableId(businessId: string, environment: string, key: string): string {
  const h = createHash('sha1').update(`sare-import:${businessId}:${environment}:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16)}${h.slice(18, 20)}-${h.slice(20, 32)}`;
}

/** A short key for a row that has no id of its own in the export. */
export function hashKey(...parts: (string | number | null | undefined)[]): string {
  return createHash('sha1').update(parts.map((p) => String(p ?? '')).join('\u001f')).digest('hex').slice(0, 24);
}

export const str = (v: unknown, max = 2000): string | null => {
  if (v == null) return null;
  const text = String(v).trim();
  return text ? text.slice(0, max) : null;
};

/** "1,234.50" → 123450; "(50.00)" → -5000; "" → null. */
export function cents(v: unknown): number | null {
  const raw = String(v ?? '').trim().replace(/[$,]/g, '');
  if (!raw) return null;
  const negative = /^\(.*\)$/.test(raw) || raw.startsWith('-');
  const n = Number(raw.replace(/[()-]/g, ''));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) * (negative ? -1 : 1);
}

export function int(v: unknown): number | null {
  const raw = String(v ?? '').trim().replace(/,/g, '');
  if (!raw || !Number.isFinite(Number(raw))) return null;
  return Math.round(Number(raw));
}

/** "06/15/2026" (optionally followed by a time) → "2026-06-15". AppFolio's 1970 placeholder → null. */
export function day(v: unknown): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(String(v ?? '').trim());
  if (!m || m[3] === '1970') return null;
  return `${m[3]}-${m[1]}-${m[2]}`;
}

/** "12/07/2026 at 06:20 PM" (Ithaca time) → the instant. A bare date → noon that day. */
export function when(v: unknown): Date | null {
  const text = String(v ?? '').trim();
  const d = day(text);
  if (!d) return null;
  const t = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(text);
  let hour = 12;
  let minute = 0;
  if (t) {
    hour = (Number(t[1]) % 12) + (t[3].toUpperCase() === 'PM' ? 12 : 0);
    minute = Number(t[2]);
  }
  const asUtc = Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)), hour, minute);
  return new Date(asUtc + newYorkOffsetMinutes(new Date(asUtc)) * 60_000);
}

/** Minutes New York is behind UTC at that moment (300 in winter, 240 in summer). */
function newYorkOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
  return Math.round((at.getTime() - local) / 60_000);
}

/** The June-to-May lease year a lease belongs to, e.g. "2026-27". */
export function leaseYearOf(start: string | null, end: string | null): string | null {
  let first: number | null = null;
  if (start) first = Number(start.slice(5, 7)) >= 6 ? Number(start.slice(0, 4)) : Number(start.slice(0, 4)) - 1;
  else if (end) first = Number(end.slice(5, 7)) >= 7 ? Number(end.slice(0, 4)) : Number(end.slice(0, 4)) - 1;
  if (first == null) return null;
  return `${first}-${String((first + 1) % 100).padStart(2, '0')}`;
}

/** "Last, First M." → { first: "First M.", last: "Last" }. A business name stays whole as the last name. */
export function splitName(raw: string): { first: string; last: string } {
  const text = raw.trim();
  const i = text.indexOf(',');
  if (i < 0) return { first: '', last: text };
  return { first: text.slice(i + 1).trim(), last: text.slice(0, i).trim() };
}

/** A name reduced to its words (no initials, no order): "Lee, Ana M." and "Ana M. Lee" match. */
export function nameKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .sort()
    .join(' ');
}

/** The first email or phone in a cell that may list several ("Mobile: (607) 555-0100, Home: …"). */
export function firstEmail(v: unknown): string | null {
  const m = /[^\s,;]+@[^\s,;]+/.exec(String(v ?? ''));
  return m ? m[0].toLowerCase() : null;
}

export function firstPhone(v: unknown): string | null {
  const m = /\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/.exec(String(v ?? ''));
  return m ? m[0] : null;
}

/** The property a report row or group header names, without the address AppFolio appends. */
export function propertyName(raw: string): string {
  const text = raw.replace(/^->\s*/, '').trim();
  const stripped = text.replace(/\s*-?\s*409 College Ave,? Ithaca, NY 14850\s*$/, '').trim();
  return stripped || '409 College Ave';
}
