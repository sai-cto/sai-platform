/**
 * News from the payment processor. Each event is stored once by its id, so one delivered twice (they
 * are, by design) is answered "ok" and changes nothing. The signature is checked before any of this
 * (providers/stripe.ts readEvent).
 */
import { and, eq, or } from 'drizzle-orm';
import { accountPortalContext } from '@/core/accounts/account-portal';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { logServerError } from '@/core/health/errors';
import { isUuid } from '@/core/ids';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { portalEnvironment } from './config';
import { providerEventEntity } from './entities';
import { recordReturn, settle, type RentPayment } from './payments';
import { readEvent } from './providers/stripe';
import type { ProviderEvent } from './providers/types';
import { sareProviderEvents, sareRentPayments, type RentProviderName } from './schema';

export type WebhookAnswer = { status: number; body: string };

export async function handleStripeWebhook(payload: string, signature: string | null): Promise<WebhookAnswer> {
  const event = readEvent(payload, signature);
  if (!event) return { status: 400, body: 'Signature not valid' };
  const ctx = await accountPortalContext('sare', portalEnvironment(), 'Payment processor');
  try {
    return { status: 200, body: await handleProviderEvent(ctx, 'stripe', event) };
  } catch (error) {
    // Anything but 200 makes the processor send it again later.
    await logServerError(error, { source: 'rent-webhook' });
    return { status: 500, body: 'Try again' };
  }
}

export function handleProviderEvent(ctx: BusinessContext, provider: RentProviderName, event: ProviderEvent): Promise<string> {
  return withScope(ctx, P.billingWrite, async (s) => {
    await takeLock(s, `provider-event:${event.id}`);
    const seen = await s.db.$count(sareProviderEvents, and(s.where(sareProviderEvents, 'include'), eq(sareProviderEvents.eventId, event.id)));
    if (seen > 0) return 'already handled';
    const row = await createRecord(s, providerEventEntity, { eventId: event.id, type: event.rawType });
    const result = await apply(s, provider, event);
    await updateRecord(s, providerEventEntity, row.id, { result, processedAt: new Date() });
    return result;
  });
}

async function apply(s: Scope, provider: RentProviderName, event: ProviderEvent): Promise<string> {
  if (event.kind === 'ignored') return 'not needed';
  const payment = await paymentFor(s, provider, event);
  if (!payment) return 'no payment of ours';
  const total = payment.amountCents + payment.feeCents;
  if (event.kind === 'returned') return recordReturn(s, payment.id, event.reason ?? 'no reason given');
  if (event.kind === 'failed') return settle(s, payment.id, { status: 'failed', ref: event.ref, reason: event.reason ?? 'The bank refused the payment.' });
  if (event.kind === 'succeeded') {
    // Never put an amount on the ledger that differs from what the processor collected.
    if (event.totalCents !== null && event.totalCents !== total) throw new Error(`Payment ${payment.number}: the processor collected ${event.totalCents}, expected ${total}.`);
    return settle(s, payment.id, { status: 'succeeded', ref: event.ref ?? payment.providerRef ?? '' });
  }
  return 'not needed';
}

/** By the processor's reference, or by our own id in the charge when the event beat our own answer. */
async function paymentFor(s: Scope, provider: RentProviderName, event: ProviderEvent): Promise<RentPayment | null> {
  const byRef = event.ref ? eq(sareRentPayments.providerRef, event.ref) : undefined;
  const byId = event.paymentId && isUuid(event.paymentId) ? eq(sareRentPayments.id, event.paymentId) : undefined;
  if (!byRef && !byId) return null;
  const [row] = await s.db.select().from(sareRentPayments).where(and(s.where(sareRentPayments, 'include'), eq(sareRentPayments.provider, provider), or(byRef, byId)));
  return row ?? null;
}
