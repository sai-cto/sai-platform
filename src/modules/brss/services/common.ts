/** Small helpers shared by the BRSS services. */
import { ValidationError } from '@/core/errors';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { TIME_ZONE } from '../constants';
import { P } from '../permissions';
import { dayInZone } from '../rules';

/** Today in New York, 'YYYY-MM-DD'. */
export function today(now: Date = new Date()): string {
  return dayInZone(now, TIME_ZONE);
}

/**
 * A manager (BRSS Admin): holds the manager permissions. Crew (BRSS Staff) do not, and neither does
 * a customer on the website or a webhook, whose service code holds the same permissions.
 */
export function isManager(ctx: BusinessContext): boolean {
  return ctx.role !== 'customer_link' && can(ctx, P.ordersWrite);
}

/** "12.50" → 1250. Empty → null. Throws a message a person can act on. */
export function dollarsToCents(raw: string | null | undefined, label = 'The amount'): number | null {
  const value = (raw ?? '').trim().replace(/^\$/, '').replace(/,/g, '');
  if (value === '') return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) throw new ValidationError(`${label} must be dollars and cents, like 12.50.`);
  return Math.round(Number(value) * 100);
}

export function requiredCents(raw: string | null | undefined, label: string): number {
  const cents = dollarsToCents(raw, label);
  if (cents == null) throw new ValidationError(`${label} is needed.`);
  return cents;
}

export function optionalNumber(raw: string | null | undefined, label: string): number | null {
  const value = (raw ?? '').trim();
  if (value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new ValidationError(`${label} must be a number.`);
  return n;
}

export function optionalInt(raw: string | null | undefined, label: string): number | null {
  const n = optionalNumber(raw, label);
  if (n == null) return null;
  if (!Number.isInteger(n)) throw new ValidationError(`${label} must be a whole number.`);
  return n;
}

export function optionalDay(raw: string | null | undefined, label: string): string | null {
  const value = (raw ?? '').trim();
  if (value === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T12:00:00Z`))) throw new ValidationError(`${label} must be a date.`);
  return value;
}

export function blankToNull(raw: string | null | undefined, max = 500): string | null {
  const value = (raw ?? '').trim();
  if (value === '') return null;
  if (value.length > max) throw new ValidationError(`That text is too long (${max} characters at most).`);
  return value;
}

export function oneOf<T extends string>(raw: string | null | undefined, allowed: readonly T[], label: string): T {
  if (!allowed.includes(raw as T)) throw new ValidationError(`Choose ${label}.`);
  return raw as T;
}

export function optionalOneOf<T extends string>(raw: string | null | undefined, allowed: readonly T[], label: string): T | null {
  if (raw == null || raw === '') return null;
  return oneOf(raw, allowed, label);
}

export const isUuid = (value: string | null | undefined): value is string => !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** `%term%` with LIKE wildcards escaped. */
export function likePattern(term: string): string {
  return `%${term.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export const PAGE_SIZE = 50;

export function pageOf(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 100000 ? n : 1;
}
