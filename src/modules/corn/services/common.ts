/** Small helpers every Cornellian service uses: checking input, paging, searching, the team. */
import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { NotFoundError, ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { activeMemberNames } from '@/core/people/member-names';
import type { BusinessContext } from '@/core/tenancy/context';
import { isDay, localDay } from '../rules';

export const PAGE_SIZE = 50;
export const pageOf = (text: string | undefined): number => Math.max(1, Math.min(10_000, Math.trunc(Number(text)) || 1));

export const todayFor = (ctx: BusinessContext, now: Date = new Date()): string => localDay(now, ctx.business.timeZone);

/** What a form sent, checked; the first problem becomes the message the person sees. */
export function check<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  return parsed.data;
}

export function requireId(id: string, what: string): void {
  if (!isUuid(id)) throw new NotFoundError(`That ${what} was not found.`);
}

/** A `like` pattern that matches the typed text anywhere, with % and _ taken literally. */
export const containsPattern = (text: string): string => `%${text.trim().slice(0, 100).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Counts rows per value of a text column, e.g. how many dedications are at each step. */
export const countAs = (column: AnyPgColumn): { key: SQL<string>; n: SQL<number> } => ({ key: sql<string>`${column}`, n: sql<number>`count(*)::int` });

/**
 * Refuses a Save from a page that is out of date, so one person's form never undoes what another
 * just changed. `seenAt` is the record's updatedAt as the form was shown (SeenAt in pages/parts.tsx).
 */
export function requireUnchanged(row: { updatedAt: Date }, seenAt: string | undefined): void {
  if (seenAt && row.updatedAt.toISOString() !== seenAt) throw new ValidationError('Someone changed this while you had it open. Refresh the page, then make your change again.');
}

// ---- form fields shared by several records -------------------------------------------------------

/** An optional date field: a real day, or null when left empty. */
export const dayField = z.string().trim().refine((v) => v === '' || isDay(v), 'That date is not a real date.').transform((v) => v || null);
/** An optional short text field: null when left empty. */
export const textField = (label: string, max = 200) => z.string().trim().max(max, `${label} is too long (at most ${max} characters).`).transform((v) => v || null);

/** The people work can be given to: the business's active people, the signed-in person included. */
export async function teamNames(ctx: BusinessContext): Promise<string[]> {
  const members = await activeMemberNames(ctx);
  return [...new Set(members.filter((n) => n.trim()))].sort((a, b) => a.localeCompare(b));
}

/** The chosen person, checked against the team. Someone who has left may stay on old work. */
export async function checkAssignee(ctx: BusinessContext, chosen: string | null, current: string | null): Promise<string | null> {
  if (!chosen || chosen === current || chosen === ctx.actor.name) return chosen;
  if (!(await teamNames(ctx)).includes(chosen)) throw new ValidationError('Choose someone from the list.');
  return chosen;
}
