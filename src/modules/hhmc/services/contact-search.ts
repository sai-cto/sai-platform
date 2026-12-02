/**
 * The SQL side of a forgiving contact search (see ../contact-query.ts for how a query is read):
 * phones compared on digits only, ignoring formatting and a leading US country code 1; names by
 * every word, in any order, ignoring case, spacing and punctuation; emails ignoring case.
 * Works on any table with first/last name, email and phone (customers and leads).
 */
import { and, or, sql, type Column, type SQL } from 'drizzle-orm';
import { classifyContactQuery } from '../contact-query';

export type ContactColumns = { firstName: Column; lastName: Column; email: Column; phone: Column; organizationName?: Column };

/** "%term%" with the LIKE wildcards in the term itself escaped. */
export const containsPattern = (term: string) => `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The stored phone's digits, without a leading country code 1 on an 11-digit number. */
export const phoneDigitsSql = (phone: Column) =>
  sql`regexp_replace(regexp_replace(coalesce(${phone}, ''), '[^0-9]', '', 'g'), '^1([0-9]{10})$', '\\1')`;

/** First, last and organization name, lower-cased with punctuation removed (matches nameWords()). */
const nameSql = (c: ContactColumns) =>
  sql`lower(regexp_replace(coalesce(${c.firstName}, '') || ' ' || coalesce(${c.lastName}, '') || ' ' || coalesce(${c.organizationName ?? sql`''`}, ''), '[^[:alnum:][:space:]]', '', 'g'))`;

/** The WHERE condition matching contacts against what was typed; undefined for an empty query. */
export function contactMatch(c: ContactColumns, raw: string | null | undefined): SQL | undefined {
  const query = classifyContactQuery(raw);
  if (!query.text) return undefined;
  const text = containsPattern(query.text);
  const emailMatch = sql`lower(trim(coalesce(${c.email}, ''))) like ${text}`;
  if (query.kind === 'email') return emailMatch;
  if (query.kind === 'phone') {
    const digits = containsPattern(query.phoneDigits);
    return or(sql`${phoneDigitsSql(c.phone)} like ${digits}`, sql`regexp_replace(coalesce(${c.phone}, ''), '[^0-9]', '', 'g') like ${digits}`);
  }
  const name = nameSql(c);
  const allWords = query.words.length ? and(...query.words.map((w) => sql`${name} like ${containsPattern(w)}`)) : undefined;
  // A short or odd query ("607", "smith@") can still be part of an email or a phone as written.
  return or(allWords, emailMatch, sql`lower(coalesce(${c.phone}, '')) like ${text}`);
}
