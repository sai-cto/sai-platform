/** What keeps strangers from filling the manager's lists or guessing their way to somebody's order. */
import { and, gte, sql } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import type { ShopOrdersTable } from '../shop/tables';
import type { WebsiteMessagesTable } from './tables';

export const MAX_ORDERS_A_DAY = 300;
export const MAX_MESSAGES_A_DAY = 200;
const MAX_KEYS = 2000;

/**
 * Whatever address the requests come from, so it holds when addresses are faked. Far above a real day's
 * orders; somebody who hits it is told to write instead.
 */
export async function requireRoomToday(s: Scope, table: ShopOrdersTable | WebsiteMessagesTable, max: number): Promise<void> {
  const [{ n }] = await s.db.select({ n: sql<number>`count(*)::int` }).from(table).where(and(s.where(table, 'include'), gte(table.createdAt, sql`now() - interval '1 day'`)));
  if (n >= max) throw new ValidationError('We cannot take this right now. Please email us instead.');
}

/** At most `limit` tries for one key (such as an email) in each `windowMs`; true = refuse this one. Forgets the oldest keys first. */
export function triesPerKey(limit: number, windowMs: number) {
  const tries = new Map<string, number[]>();
  return (key: string, now = Date.now()): boolean => {
    const recent = (tries.get(key) ?? []).filter((t) => now - t < windowMs);
    const refused = recent.length >= limit;
    tries.delete(key);
    tries.set(key, refused ? recent : [...recent, now]);
    if (tries.size > MAX_KEYS) tries.delete(tries.keys().next().value!);
    return refused;
  };
}
