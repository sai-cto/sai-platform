/**
 * The card processor's webhook: Stripe tells us what happened to a payment even when the
 * customer has closed their browser.
 *
 * - The signature is checked first (STRIPE_WEBHOOK_SECRET); anything unsigned is refused.
 * - Each event id is handled once (table payment_provider_events): Stripe delivers "at least
 *   once", so the same event can arrive twice, or twice at the same moment.
 * - The business and mode come from the metadata WE put on the payment when it was made.
 * - If handling fails, we answer 500 and Stripe sends the event again later.
 */
import { eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { businessModules, businesses, paymentProviderEvents } from '../db/schema';
import { logServerError } from '../health/errors';
import { isUuid } from '../ids';
import { getModule } from '../modules/registry';
import { businessActions } from '../rbac/permissions';
import type { BusinessContext, Environment } from '../tenancy/context';
import { readEvent, stripeConfigured, verifyWebhook, type ProviderEvent } from './stripe-gateway';

export type WebhookAnswer = { status: number; body: string };

/** The context the webhook acts in: the business the payment belongs to, as "Stripe". */
async function providerContext(businessId: string, environment: Environment): Promise<BusinessContext | null> {
  const [row] = await getDb()
    .select({
      id: businesses.id,
      slug: businesses.slug,
      code: businesses.code,
      name: businesses.name,
      timeZone: businesses.timeZone,
      accentColor: businesses.accentColor,
      description: businesses.description,
      moduleKey: businessModules.moduleKey,
      enabled: businessModules.enabled,
    })
    .from(businesses)
    .innerJoin(businessModules, eq(businessModules.businessId, businesses.id))
    .where(eq(businesses.id, businessId))
    .limit(1);
  if (!row || !row.enabled) return null;
  const business = { id: row.id, slug: row.slug, code: row.code, name: row.name, timeZone: row.timeZone, accentColor: row.accentColor, description: row.description, moduleKey: row.moduleKey };
  return {
    kind: 'business',
    actor: { id: null, name: 'Stripe (webhook)', email: '', platformRole: null },
    role: 'business_admin',
    business,
    environment,
    permissions: new Set(businessActions(row.moduleKey).map((a) => a.key)),
  };
}

function metadataOf(event: ProviderEvent): Record<string, string> {
  return 'intent' in event ? event.intent.metadata : event.metadata;
}

/**
 * Claims the event id. Returns false when it was already handled (a duplicate). An event that
 * was received before but never finished (a crash, a failure) is handled again.
 */
async function claim(id: string, type: string): Promise<boolean> {
  const db = getDb();
  const inserted = await db.insert(paymentProviderEvents).values({ id, provider: 'stripe', type }).onConflictDoNothing().returning({ id: paymentProviderEvents.id });
  if (inserted.length > 0) return true;
  const [existing] = await db.select({ processedAt: paymentProviderEvents.processedAt }).from(paymentProviderEvents).where(eq(paymentProviderEvents.id, id)).limit(1);
  return !existing?.processedAt;
}

async function finish(id: string, result: string): Promise<void> {
  await getDb().update(paymentProviderEvents).set({ processedAt: sql`now()`, result: result.slice(0, 200) }).where(eq(paymentProviderEvents.id, id));
}

export async function handleStripeWebhook(payload: string, signature: string | null): Promise<WebhookAnswer> {
  if (!stripeConfigured()) return { status: 404, body: 'Not found' };
  let event;
  try {
    event = verifyWebhook(payload, signature);
  } catch {
    return { status: 400, body: 'Invalid signature' };
  }
  // Test mode only: a live-mode event has no business here.
  if (event.livemode) return { status: 200, body: 'ignored (live mode)' };
  if (!(await claim(event.id, event.type))) return { status: 200, body: 'duplicate' };
  try {
    const parsed = await readEvent(event);
    if (!parsed) {
      await finish(event.id, 'ignored');
      return { status: 200, body: 'ignored' };
    }
    const metadata = metadataOf(parsed);
    const environment = metadata.sai_env;
    if (!isUuid(metadata.sai_business ?? '') || (environment !== 'live' && environment !== 'sandbox')) {
      await finish(event.id, 'not ours');
      return { status: 200, body: 'not ours' };
    }
    const ctx = await providerContext(metadata.sai_business, environment);
    const handler = ctx?.business.moduleKey ? getModule(ctx.business.moduleKey)?.paymentEvents : undefined;
    if (!ctx || !handler) {
      await finish(event.id, 'no handler');
      return { status: 200, body: 'no handler' };
    }
    const result = await handler(ctx, parsed);
    await finish(event.id, result);
    return { status: 200, body: result };
  } catch (error) {
    // Left unfinished on purpose: Stripe retries, and the next delivery is handled again.
    await logServerError(error, { source: 'route', path: '/api/stripe/webhook' }).catch(() => undefined);
    return { status: 500, body: 'failed' };
  }
}
