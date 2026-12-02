/** One page of a list query, or (size null: a CSV export) every row. */
import type { PgSelect } from 'drizzle-orm/pg-core';

export function pageOf<T extends PgSelect>(query: T, page: number, size: number | null): T {
  return size === null ? query : query.limit(size).offset((Math.max(1, page) - 1) * size);
}
