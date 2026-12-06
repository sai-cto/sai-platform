/**
 * Shared by the BRSS importer and its report: reading the Salesforce exports (one JSON record
 * per line), stable ids, and small converters. Nothing here talks to Salesforce: the exports
 * are files made beforehand with read-only queries (docs/brss/migration-report.md).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const REPO = path.resolve(__dirname, '..', '..');
export const DEFAULT_EXPORT_DIR = path.join(REPO, 'data', 'brss', 'sf-export');
export const FAILURES_FILE = path.join(REPO, 'data', 'brss', 'import-failures.ndjson');
export const COUNTS_FILE = path.join(REPO, 'data', 'brss', 'import-counts.json');

export type Sf = Record<string, unknown> & { Id: string };

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export function exportDir(): string {
  return path.resolve(arg('--dir') ?? process.env.BRSS_EXPORT_DIR ?? DEFAULT_EXPORT_DIR);
}

/** Every record of one exported object ([] when the file is not there). */
export function readExport(dir: string, object: string): Sf[] {
  const file = path.join(dir, `${object}.ndjson`);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Sf);
}

/** The local database only: never a hosted one, never the automated-test database. */
export function assertLocalDatabase(rawUrl: string): void {
  const url = new URL(rawUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) throw new Error(`Refusing: the BRSS import only runs against a database on this machine (not ${url.hostname}).`);
  if (url.searchParams.has('host') || url.searchParams.has('hostaddr')) throw new Error('Refusing: a host given in the database URL query is not allowed.');
  if (url.pathname.replace(/^\//, '') === 'sai_test') throw new Error('Refusing: not the automated-test database.');
}

/**
 * The row id for a Salesforce record: always the same for the same business, mode and
 * Salesforce id, so links between imported rows need no look-ups and a re-run lands on the
 * same rows.
 */
export function stableId(businessId: string, environment: string, sfId: string): string {
  const h = createHash('sha1').update(`brss-import:${businessId}:${environment}:${sfId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16)}${h.slice(18, 20)}-${h.slice(20, 32)}`;
}

export const str = (v: unknown, max = 2000): string | null => {
  if (v == null) return null;
  const text = String(v).trim();
  return text ? text.slice(0, max) : null;
};
export const num = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const int = (v: unknown): number | null => (num(v) == null ? null : Math.round(num(v)!));
export const cents = (v: unknown): number | null => (num(v) == null ? null : Math.round(num(v)! * 100));
export const bool = (v: unknown): boolean => v === true || v === 'true';
export const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
export const when = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v.replace(/\+0000$/, 'Z'));
  return Number.isNaN(d.getTime()) ? null : d;
};
/** Salesforce ids are compared on their first 15 characters (the 18-character form adds a checksum). */
export const id15 = (v: unknown): string => String(v ?? '').slice(0, 15);

/** A repeatable random number generator (the report picks the same orders every run). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
