/**
 * SHORT CUSTOMER LINKS: "https://pay.example.com/e/1042-k7Qp9xRm2a" instead of the long signed
 * token (links.ts). The short link is only a pointer: it names a stored signed token, and every
 * visit still checks that token (signature, expiry, business, purpose) exactly as before.
 *
 *   <kind>/<number>-<code>
 *   kind    one letter for the kind of page, declared by the module (LinkPurposeDef.shortLink)
 *   number  the document's number (digits only), so the customer recognises it. Not a secret.
 *   code    10 random characters from an alphabet without look-alikes (no 0/O/o, 1/l/I).
 *           56^10 ≈ 3·10^17 possibilities: this is what makes the link unguessable.
 *
 * Nothing personal is in the link (links get forwarded and logged). One row per business, mode,
 * purpose and record: a document keeps the same short link, and its expiry only moves later.
 */
import crypto from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { getDb, type Tx } from '../db/client';
import { customerShortLinks } from '../db/schema';
import { txOf, type Scope } from '../db/scope';
import type { Environment } from '../tenancy/context';

export const SHORT_CODE_ALPHABET = '23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
export const SHORT_CODE_LENGTH = 10;
const MAX_NUMBER_DIGITS = 12;
const KIND = /^[a-z]$/;
const REF = new RegExp(`^(\\d{1,${MAX_NUMBER_DIGITS}})-([${SHORT_CODE_ALPHABET}]{${SHORT_CODE_LENGTH}})$`);

/** A new random code. crypto.randomInt is uniform, so every character is equally likely. */
export function newShortCode(length = SHORT_CODE_LENGTH): string {
  return Array.from({ length }, () => SHORT_CODE_ALPHABET[crypto.randomInt(SHORT_CODE_ALPHABET.length)]).join('');
}

/** "E-001042" → "1042". Only the digits, without leading zeros; "0" when there are none. */
export function numberForLink(documentNumber: string): string {
  const digits = documentNumber.replace(/\D/g, '').replace(/^0+/, '').slice(-MAX_NUMBER_DIGITS);
  return digits || '0';
}

export function formatShortRef(number: string, code: string): string {
  return `${number}-${code}`;
}

/** "1042-k7Qp9xRm2a" → its parts, or null for anything that is not exactly that shape. */
export function parseShortRef(ref: string): { number: string; code: string } | null {
  if (typeof ref !== 'string' || ref.length > 40) return null;
  const match = REF.exec(ref);
  return match ? { number: match[1], code: match[2] } : null;
}

export type ShortLinkInput = {
  kind: string;
  documentNumber: string;
  purpose: string;
  subjectId: string;
  token: string;
  expiresAt: Date;
};

type Row = typeof customerShortLinks.$inferSelect;

/**
 * The short link ("e/1042-k7Qp9xRm2a") for a signed token, in the caller's business scope.
 * The same record always gets the same code; a later expiry replaces an earlier one.
 */
export async function saveShortLink(s: Scope, input: ShortLinkInput): Promise<string> {
  return upsert(txOf(s), s.ctx.business.id, s.ctx.environment, input);
}

/**
 * The same, for a caller that only has the business and mode (an old long link being redirected):
 * runs in its own transaction scoped to that business and mode.
 */
export async function saveShortLinkFor(businessId: string, environment: Environment, input: ShortLinkInput): Promise<string> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.scope', 'business', true), set_config('app.business_id', ${businessId}, true), set_config('app.environment', ${environment}, true)`);
    return upsert(tx, businessId, environment, input);
  });
}

async function upsert(tx: Tx, businessId: string, environment: Environment, input: ShortLinkInput): Promise<string> {
  if (!KIND.test(input.kind)) throw new Error('A short link kind is one lowercase letter.');
  const number = numberForLink(input.documentNumber);
  const existing = await findBySubject(tx, businessId, environment, input.purpose, input.subjectId);
  if (existing) return refresh(tx, existing, input, number);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const inserted = await tx
      .insert(customerShortLinks)
      .values({ code: newShortCode(), kind: input.kind, number, businessId, environment, purpose: input.purpose, subjectId: input.subjectId, token: input.token, expiresAt: input.expiresAt })
      .onConflictDoNothing()
      .returning();
    if (inserted[0]) return `${input.kind}/${formatShortRef(number, inserted[0].code)}`;
    // Someone else saved this record's link at the same moment (or, almost never, the code was taken).
    const raced = await findBySubject(tx, businessId, environment, input.purpose, input.subjectId);
    if (raced) return refresh(tx, raced, input, number);
  }
  throw new Error('Could not save a short link.');
}

async function refresh(tx: Tx, row: Row, input: ShortLinkInput, number: string): Promise<string> {
  // Never shorten a link already sent: only a later expiry replaces the stored token.
  if (input.expiresAt.getTime() > row.expiresAt.getTime() || row.number !== number) {
    const later = input.expiresAt.getTime() > row.expiresAt.getTime();
    await tx
      .update(customerShortLinks)
      .set({ number, ...(later ? { token: input.token, expiresAt: input.expiresAt } : {}), updatedAt: new Date() })
      .where(eq(customerShortLinks.id, row.id));
  }
  return `${row.kind}/${formatShortRef(number, row.code)}`;
}

async function findBySubject(tx: Tx, businessId: string, environment: Environment, purpose: string, subjectId: string): Promise<Row | undefined> {
  const [row] = await tx
    .select()
    .from(customerShortLinks)
    .where(and(eq(customerShortLinks.businessId, businessId), eq(customerShortLinks.environment, environment), eq(customerShortLinks.purpose, purpose), eq(customerShortLinks.subjectId, subjectId)))
    .limit(1);
  return row;
}

/**
 * The signed token behind "/<kind>/<number>-<code>", or null when anything is wrong: a malformed
 * reference, an unknown code, a code used with another kind or number, or an expired link.
 * The caller then checks the token itself (buildLinkContext) as for any link.
 */
export async function resolveShortLink(kind: string, ref: string, now: Date = new Date()): Promise<string | null> {
  const parts = parseShortRef(ref);
  if (!KIND.test(kind) || !parts) return null;
  // A lookup by an unguessable code, before the business is known: platform scope, read only.
  const [row] = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.scope', 'platform', true), set_config('app.business_id', '', true), set_config('app.environment', '', true)`);
    return tx.select().from(customerShortLinks).where(eq(customerShortLinks.code, parts.code)).limit(1);
  });
  if (!row || row.kind !== kind || row.number !== parts.number) return null;
  if (row.expiresAt.getTime() <= now.getTime()) return null;
  return row.token;
}

/**
 * Where customer links point: CUSTOMER_LINK_URL (e.g. "https://pay.example.com") when it is set,
 * otherwise the console's own address.
 */
export function customerLinkBase(fallback: string): string {
  return (process.env.CUSTOMER_LINK_URL || fallback).replace(/\/$/, '');
}
