/** Reading text the same way wherever it came from. */

/** "#1042", "1042 " and "Order #1042" are all "1042". Null when there is nothing usable. */
export function orderKey(text: string | null | undefined): string | null {
  const value = (text ?? '').trim();
  const digits = /\d{3,}/.exec(value);
  if (digits) return digits[0];
  return value.replace(/^#/, '').replace(/\s+/g, '').toUpperCase() || null;
}

/** Orders placed on the business's own website are W1001, W1002, …; Shopify's are only digits. */
export const isWebsiteOrder = (orderNumber: string | null): boolean => /^W\d+$/.test(orderNumber ?? '');

/** "partially_refunded" → "Partially refunded". */
export const words = (key: string): string => (key.charAt(0).toUpperCase() + key.slice(1)).replace(/_/g, ' ');

/** "1 bed", "3 beds". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** A `like` pattern that matches the typed text anywhere, with % and _ taken literally. */
export const containsPattern = (text: string): string => `%${text.trim().slice(0, 100).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * The same value with its keys in the order Postgres gives them back from a jsonb column (shortest
 * first, then by letter), so a saved value and a freshly read one compare as equal.
 */
export function likeJsonb<T>(value: T): T {
  if (Array.isArray(value)) return value.map(likeJsonb) as T;
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  const entries = Object.entries(value).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1));
  return Object.fromEntries(entries.map(([key, v]) => [key, likeJsonb(v)])) as T;
}
