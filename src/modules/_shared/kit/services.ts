/** Small helpers the Shopify-fed modules' services share: checking input, paging, the team. */
import { z } from 'zod';
import { NotFoundError, ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { activeMemberNames } from '@/core/people/member-names';
import type { BusinessContext } from '@/core/tenancy/context';
import { isDay, localDay } from '../shop/days';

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

/** The ticked rows of a list: real ids, each once. */
export function requireIds(ids: string[], what: string, max = 200): string[] {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new ValidationError(`Select at least one ${what} first.`);
  if (unique.length > max) throw new ValidationError(`Select at most ${max} at a time.`);
  unique.forEach((id) => requireId(id, what));
  return unique;
}

/** Refuses a Save from a page that is out of date, so one person's form never undoes what another just changed. */
export function requireUnchanged(row: { updatedAt: Date }, seenAt: string | undefined): void {
  if (seenAt && row.updatedAt.toISOString() !== seenAt) throw new ValidationError('Someone changed this while you had it open. Refresh the page, then make your change again.');
}

/** An optional date field: a real day, or null when left empty. */
export const dayField = z.string().trim().refine((v) => v === '' || isDay(v), 'That date is not a real date.').transform((v) => v || null);
export const requiredDay = (message: string) => z.string().trim().refine(isDay, message);
/** An optional short text field: null when left empty. */
export const textField = (label: string, max = 200) => z.string().trim().max(max, `${label} is too long (at most ${max} characters).`).transform((v) => v || null);
/** An email somebody types in: empty, or complete. */
export const emailField = textField('The email', 200).refine((v) => !v || /^[^\s@?&]+@[^\s@?&]+\.[^\s@?&]+$/.test(v), 'That email is not complete.');
export const noteField = z.string().trim().min(1, 'Write the note first.').max(4000, 'That note is too long (at most 4,000 characters).');

/** "$49.99" or "49.99" → 4999. */
export const moneyField = (message = 'Type an amount like 49.99.') =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/[$,]/g, ''))
    .refine((v) => /^\d{1,6}(\.\d{1,2})?$/.test(v) && Number(v) > 0, message)
    .transform((v) => Math.round(Number(v) * 100));

/** The people work can be given to: the business's active people, the signed-in person included. */
export async function teamNames(ctx: BusinessContext): Promise<string[]> {
  return [...new Set([ctx.actor.name, ...(await activeMemberNames(ctx))].filter((n) => n.trim()))].sort((a, b) => a.localeCompare(b));
}

/** The chosen person, checked against the team. Someone who has left may stay on old work. */
export async function checkPerson(ctx: BusinessContext, chosen: string | null, current: string | null = null): Promise<string | null> {
  if (!chosen || chosen === current) return chosen;
  if (!(await teamNames(ctx)).includes(chosen)) throw new ValidationError('Choose someone from the list.');
  return chosen;
}
