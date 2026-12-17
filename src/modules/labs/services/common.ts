/**
 * Small helpers every SAI Labs service uses: checking what a form sent (secret blocker included),
 * finding one row, the team's names, today.
 */
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { activeMemberNames } from '@/core/people/member-names';
import type { TenantTable } from '@/core/records/types';
import type { BusinessContext } from '@/core/tenancy/context';
import { cleanHostname, isDay, localDay } from '../rules';
import { findSecret, secretMessage, type SecretCheck } from '../secrets';

export const todayFor = (ctx: BusinessContext, now: Date = new Date()): string => localDay(now, ctx.business.timeZone);

/** Field names as people see them, for the secret blocker's message. */
const FIELD_NAMES: Record<string, string> = {
  readme: 'The README',
  body: 'The note',
  notes: 'The notes',
  name: 'The name',
  label: 'The label',
  dashlaneItem: 'The Dashlane item name',
  dashlaneCollection: 'The Dashlane collection',
  url: 'The link',
  website: 'The website',
  description: 'The description',
  externalRef: 'The invoice reference',
  contains: 'The text to look for',
  path: 'The path',
};

/** Every string inside a value (objects and lists included), with the field it came from. */
function strings(value: unknown, key = ''): { key: string; text: string }[] {
  if (typeof value === 'string') return [{ key, text: value }];
  if (Array.isArray(value)) return value.flatMap((v) => strings(v, key));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, k));
  return [];
}

/** Refuses the save when any text in it looks like a password, key or token (secrets.ts). */
export function refuseSecrets(value: unknown, options: SecretCheck & { skip?: string[] } = {}): void {
  for (const { key, text } of strings(value)) {
    if (options.skip?.includes(key)) continue;
    const reason = findSecret(text, options);
    if (reason) throw new ValidationError(secretMessage(FIELD_NAMES[key] ?? 'What you typed', reason));
  }
}

/** What a form sent, checked: the first problem becomes the message; then the secret blocker. */
export function check<T>(schema: z.ZodType<T>, raw: unknown, options: SecretCheck & { skip?: string[] } = {}): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  refuseSecrets(parsed.data, options);
  return parsed.data;
}

export function requireId(id: string, what: string): void {
  if (!isUuid(id)) throw new NotFoundError(`That ${what} was not found.`);
}

/** One row of a Labs table in this business and mode, or "not found". */
export async function findRow<T extends TenantTable>(s: Scope, table: T, id: string, what: string): Promise<T['$inferSelect']> {
  requireId(id, what);
  const [row] = await s.db.select().from(table as TenantTable).where(and(s.where(table), eq(table.id, id)));
  if (!row) throw new NotFoundError(`That ${what} was not found.`);
  return row as T['$inferSelect'];
}

/** A `like` pattern that matches the typed text anywhere, with % and _ taken literally. */
export const containsPattern = (text: string): string => `%${text.trim().slice(0, 100).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export const countAll = sql<number>`count(*)::int`;

/**
 * Refuses a Save from a page that is out of date, so one person's form never undoes what another
 * just changed. `seenAt` is the record's updatedAt as the form was shown.
 */
export function requireUnchanged(row: { updatedAt: Date }, seenAt: string | undefined): void {
  if (seenAt && row.updatedAt.toISOString() !== seenAt) throw new ValidationError('Someone changed this while you had it open. Refresh the page, then make your change again.');
}

// ---- form fields ----------------------------------------------------------------------------------

/** An optional short text field: null when left empty. */
export const textField = (label: string, max = 200) => z.string().trim().max(max, `${label} is too long (at most ${max} characters).`).transform((v) => v || null);
/** A required short text field. */
export const requiredText = (label: string, max = 200) => z.string().trim().min(1, `${label} is needed.`).max(max, `${label} is too long (at most ${max} characters).`);
/** An optional date field: a real day, or null when left empty. */
export const dayField = z.string().trim().refine((v) => v === '' || isDay(v), 'That date is not a real date.').transform((v) => v || null);
/** A choice from a list, by key. */
export const choice = <K extends string>(keys: readonly K[], message: string) => z.string().refine((v): v is K => (keys as readonly string[]).includes(v), message) as unknown as z.ZodType<K>;
/** An optional choice: null when left empty. */
export const optionalChoice = <K extends string>(keys: readonly K[], message: string) =>
  z.string().refine((v) => v === '' || (keys as readonly string[]).includes(v), message).transform((v) => (v || null) as K | null);
/** Dollars as typed ("1,250" or "1250.50") to cents; empty is 0. */
export const moneyField = (label: string) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/[$,\s]/g, ''))
    .refine((v) => v === '' || /^\d{1,7}(\.\d{1,2})?$/.test(v), `${label} must be an amount in dollars, like 1250 or 99.50.`)
    .transform((v) => (v === '' ? 0 : Math.round(Number(v) * 100)));
/** An optional whole number within limits; empty is null. */
export const countField = (label: string, max: number) =>
  z
    .string()
    .trim()
    .refine((v) => v === '' || (/^\d+$/.test(v) && Number(v) <= max), `${label} must be a whole number up to ${max}.`)
    .transform((v) => (v === '' ? null : Number(v)));
/** A checkbox: present means yes. */
export const checkbox = z.string().optional().transform((v) => v === 'on' || v === 'true' || v === 'yes');
/** An optional plain web address (https or http), never one with a login or token in it. */
export const linkField = (label: string) =>
  z
    .string()
    .trim()
    .max(500, `${label} is too long.`)
    .refine((v) => v === '' || /^https?:\/\/[^\s]+$/i.test(v), `${label} must start with https:// or http://.`)
    .transform((v) => v || null);
/** An optional hostname, cleaned ("https://www.Example.com/" → "www.example.com"). */
export const hostnameField = z
  .string()
  .trim()
  .refine((v) => v === '' || cleanHostname(v) !== null, 'That is not a hostname, like www.example.com.')
  .transform((v) => (v ? cleanHostname(v) : null));

/** The people work can be given to: Labs' members, the signed-in person, and names already in use. */
export async function teamNames(ctx: BusinessContext, used: (string | null)[] = []): Promise<string[]> {
  const members = await activeMemberNames(ctx);
  return [...new Set([...members, ctx.actor.name, ...used].filter((n): n is string => Boolean(n?.trim())))].sort((a, b) => a.localeCompare(b));
}
