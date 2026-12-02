/**
 * The card processor's webhook: Authorize.net tells us what happened to a payment (charged,
 * refunded, voided, held or declined by its fraud review) even when the customer has closed
 * their browser, or when someone acted in Authorize.net's own website.
 *
 * - The signature is checked first (X-ANET-Signature, HMAC-SHA512 with the Signature Key);
 *   anything unsigned or wrongly signed is refused. The key that matches says which account
 *   (sandbox or live) the event came from.
 * - Each notification id is handled once (table payment_provider_events): Authorize.net delivers
 *   "at least once", so the same event can arrive twice, or twice at the same moment.
 * - The notification is only a pointer: the transaction is read back from Authorize.net, and the
 *   business and mode come from the fields WE put on it when it was made. Transactions that are
 *   not ours (Movegistics charges through the same live account) are acknowledged and ignored.
 * - If handling fails, we answer 500 and Authorize.net sends it again later.
 */
import { eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { businessModules, businesses, paymentProviderEvents } from '../db/schema';
import { logServerError } from '../health/errors';
import { isUuid } from '../ids';
import { getModule } from '../modules/registry';
import { businessActions } from '../rbac/permissions';
import type { BusinessContext, Environment } from '../tenancy/context';
import { accountFor } from './authorizenet-api';
import { parseNotification, readNotification, verifyWebhookSignature, type ProviderEvent } from './authorizenet-gateway';

export type WebhookAnswer = { status: number; body: string };

/** The context the webhook acts in: the business the payment belongs to, as "Authorize.net". */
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
    actor: { id: null, name: 'Authorize.net (webhook)', email: '', platformRole: null },
    role: 'business_admin',
    business,
    environment,
    permissions: new Set(businessActions(row.moduleKey).map((a) => a.key)),
  };
}

function metadataOf(event: ProviderEvent): Record<string, string> {
  return 'payment' in event ? event.payment.metadata : event.metadata;
}

/**
 * Claims the event id. Returns false when it was already handled (a duplicate). An event that
 * was received before but never finished (a crash, a failure) is handled again.
 */
async function claim(id: string, type: string): Promise<boolean> {
  const db = getDb();
  const inserted = await db.insert(paymentProviderEvents).values({ id, provider: 'authorizenet', type }).onConflictDoNothing().returning({ id: paymentProviderEvents.id });
  if (inserted.length > 0) return true;
  const [existing] = await db.select({ processedAt: paymentProviderEvents.processedAt }).from(paymentProviderEvents).where(eq(paymentProviderEvents.id, id)).limit(1);
  return !existing?.processedAt;
}

async function finish(id: string, result: string): Promise<void> {
  await getDb().update(paymentProviderEvents).set({ processedAt: sql`now()`, result: result.slice(0, 200) }).where(eq(paymentProviderEvents.id, id));
}

export async function handleAuthorizeNetWebhook(payload: string, signature: string | null): Promise<WebhookAnswer> {
  if (process.env.PAYMENT_PROVIDER !== 'authorizenet') return { status: 404, body: 'Not found' };
  const account = verifyWebhookSignature(payload, signature);
  if (!account) return { status: 400, body: 'Invalid signature' };
  const notification = parseNotification(payload);
  if (!notification) return { status: 400, body: 'Unreadable' };
  // The ids are Authorize.net's; sandbox and live could repeat one, so the account is part of ours.
  const eventId = `anet:${account}:${notification.notificationId}`.slice(0, 200);
  if (!(await claim(eventId, notification.eventType.slice(0, 100)))) return { status: 200, body: 'duplicate' };
  try {
    const parsed = await readNotification(account, notification);
    if (!parsed) {
      await finish(eventId, 'ignored');
      return { status: 200, body: 'ignored' };
    }
    const metadata = metadataOf(parsed);
    const environment = metadata.sai_env;
    if (!isUuid(metadata.sai_business ?? '') || (environment !== 'live' && environment !== 'sandbox')) {
      await finish(eventId, 'not ours');
      return { status: 200, body: 'not ours' };
    }
    // A mode only ever charges through one account: an event from the other is not for it.
    if (accountFor(environment) !== account) {
      await finish(eventId, 'other account');
      return { status: 200, body: 'other account' };
    }
    const ctx = await providerContext(metadata.sai_business, environment);
    const handler = ctx?.business.moduleKey ? getModule(ctx.business.moduleKey)?.paymentEvents : undefined;
    if (!ctx || !handler) {
      await finish(eventId, 'no handler');
      return { status: 200, body: 'no handler' };
    }
    const result = await handler(ctx, parsed);
    await finish(eventId, result);
    return { status: 200, body: result };
  } catch (error) {
    // Left unfinished on purpose: Authorize.net retries, and the next delivery is handled again.
    await logServerError(error, { source: 'route', path: '/api/authorizenet/webhook' }).catch(() => undefined);
    return { status: 500, body: 'failed' };
  }
}
