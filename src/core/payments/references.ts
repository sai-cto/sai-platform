/**
 * Payment references (table payment_references): how a card transaction read back from
 * Authorize.net is tied to our records. Authorize.net echoes our merchant-defined fields only in
 * its immediate answer; a transaction read later (webhook, reconciliation, after a lost answer)
 * has its invoice number and description but no fields. So each charge's description ends with
 * "[ref <id>]" and the id points at the row written here before the charge was sent.
 */
import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { paymentReferences } from '../db/schema';
import { isUuid } from '../ids';

const REF = /\[ref ([A-Za-z0-9_-]{16,32})\]\s*$/;
const DESCRIPTION_MAX = 255;

/** A new reference: 16 random bytes, URL-safe (22 characters). */
export function newReference(): string {
  return crypto.randomBytes(16).toString('base64url');
}

/** The description with the reference at its end, within Authorize.net's 255 characters. */
export function describeWithReference(description: string, ref: string): string {
  const tail = ` [ref ${ref}]`;
  return `${description.slice(0, DESCRIPTION_MAX - tail.length)}${tail}`;
}

/** The reference at the end of a description, or null. */
export function referenceIn(description: string | null | undefined): string | null {
  return REF.exec(description ?? '')?.[1] ?? null;
}

/**
 * Stores what a charge is for, before it is sent. Its own connection (not the caller's
 * transaction), so the row stays even if the request that charges the card then fails.
 * Throws when the metadata does not name a business and mode: a charge must always be traceable.
 */
export async function rememberPayment(provider: string, metadata: Record<string, string>): Promise<string> {
  const businessId = metadata.sai_business ?? '';
  const environment = metadata.sai_env;
  if (!isUuid(businessId) || (environment !== 'live' && environment !== 'sandbox')) throw new Error('A card charge must name its business and mode.');
  const ref = newReference();
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.scope', 'business', true), set_config('app.business_id', ${businessId}, true), set_config('app.environment', ${environment}, true)`);
    await tx.insert(paymentReferences).values({ ref, provider, businessId, environment, metadata });
  });
  return ref;
}

/** Our fields for a transaction, from the reference in its description; {} when not ours. */
export async function metadataForReference(description: string | null | undefined): Promise<Record<string, string>> {
  const ref = referenceIn(description);
  if (!ref) return {};
  // A lookup by an unguessable reference, before the business is known: platform scope, read only.
  const [row] = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.scope', 'platform', true), set_config('app.business_id', '', true), set_config('app.environment', '', true)`);
    return tx.select({ metadata: paymentReferences.metadata }).from(paymentReferences).where(eq(paymentReferences.ref, ref)).limit(1);
  });
  return row?.metadata ?? {};
}
