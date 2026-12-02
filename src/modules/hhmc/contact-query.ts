/**
 * What a contact search box was given, read forgivingly: a phone number in any format, an email,
 * or (part of) a name in any order. Pure, so the same reading drives the SQL match
 * (services/contact-search.ts) and the "Create new contact" pre-fill.
 */
import { normalizePhone } from './rules';

/** Fewest digits that count as (part of) a phone number. */
export const MIN_PHONE_DIGITS = 4;
const MAX_QUERY_LENGTH = 100;

export type ContactQueryKind = 'phone' | 'email' | 'name';

export type ContactQuery = {
  kind: ContactQueryKind;
  /** Trimmed, lower-cased text, for the email and plain "contains" matches. */
  text: string;
  /** For a phone search: the digits without a leading US country code 1; otherwise empty. */
  phoneDigits: string;
  /** Name words: lower-cased, punctuation removed ("O'Brien" → "obrien"); matched in any order. */
  words: string[];
};

export type ContactPrefill = { firstName?: string; lastName?: string; email?: string; phone?: string };

/** A phone number's digits, without a leading US country code: "+1 (917) 555-0142" → "9175550142". */
export function phoneDigitsOf(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  // "+1 917…" or "1 (917)…": a written-out country code, even on a partial number.
  const withoutCode = /^(\+\s*1|1(?=[\s\-.(]))/.test(text) ? text.replace(/^\+?\s*1/, '') : text;
  return normalizePhone(withoutCode);
}

/** Only digits and the characters people type in phone numbers (spaces, + - . ( ) /). */
const PHONE_LIKE = /^[\d\s+\-.()/]+$/;
const EMAIL_LIKE = /@/;

/** Lower-case, drop punctuation inside words, collapse spaces: "  Smith,  John " → ["smith", "john"]. */
export function nameWords(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, '')
    .split(/\s+/)
    .filter(Boolean);
}

export function classifyContactQuery(raw: string | null | undefined): ContactQuery {
  const text = (raw ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_QUERY_LENGTH).toLowerCase();
  const digits = phoneDigitsOf(text);
  const phoneDigits = digits.length >= MIN_PHONE_DIGITS ? digits : '';
  const kind: ContactQueryKind = EMAIL_LIKE.test(text) ? 'email' : phoneDigits && PHONE_LIKE.test(text) ? 'phone' : 'name';
  return { kind, text, phoneDigits: kind === 'phone' ? phoneDigits : '', words: kind === 'name' ? nameWords(text) : [] };
}

/**
 * Whether the query could be someone's phone, email or name: not punctuation, and not a record
 * number like "J-000123" (a name has no digits).
 */
export function looksLikeContact(raw: string | null | undefined): boolean {
  const query = classifyContactQuery(raw);
  return query.kind !== 'name' || (query.words.length > 0 && !/\d/.test(query.text));
}

const capitalise = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * The new contact's details from what was searched: a phone → phone, an email → email, anything
 * else → the name (first word first name, the rest last name).
 */
export function contactPrefill(raw: string | null | undefined): ContactPrefill {
  const original = (raw ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_QUERY_LENGTH);
  const query = classifyContactQuery(original);
  if (!original) return {};
  if (query.kind === 'phone') return { phone: original };
  if (query.kind === 'email') return { email: original.toLowerCase() };
  // All lower-case ("john smith") is tidied to "John Smith"; any capital means it was typed with care.
  const typedLower = original === original.toLowerCase();
  const parts = original.split(' ').map((p) => (typedLower ? capitalise(p) : p));
  const [firstName, ...rest] = parts;
  return rest.length ? { firstName, lastName: rest.join(' ') } : { firstName };
}

/** "?firstName=…&lastName=…" for the create-contact form; empty when there is nothing to pre-fill. */
export function prefillSearch(prefill: ContactPrefill): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(prefill)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** Reads a pre-fill back from search params (only the four known keys, each trimmed and capped). */
export function prefillFromParams(params: Record<string, string | undefined>): ContactPrefill {
  const pick = (key: keyof ContactPrefill) => {
    const value = params[key]?.trim().slice(0, MAX_QUERY_LENGTH);
    return value ? { [key]: value } : {};
  };
  return { ...pick('firstName'), ...pick('lastName'), ...pick('email'), ...pick('phone') };
}

/**
 * Where "Create new contact" goes: Add lead, pre-filled. HHMC has no separate contact form; a
 * contact is created from its lead (Convert reuses or creates the customer).
 */
export function newContactHref(basePath: string, raw: string | null | undefined): string {
  return `${basePath}/leads/new${prefillSearch(contactPrefill(raw))}`;
}
