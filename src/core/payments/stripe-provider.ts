/**
 * Stripe as a PaymentProvider (takePayment / refundPayment). TEST MODE ONLY: see
 * stripe-gateway.ts, which holds every call to Stripe and refuses anything but test keys.
 *
 * charge() here is the staff-side charge of a card saved earlier (the customer is not present).
 * A customer paying on their own page goes through Stripe's card form instead
 * (chargeNewCard in the gateway, recorded with recordProviderPayment).
 */
import type { PaymentProvider } from './provider';
import { chargeSavedCard, refundIntent } from './stripe-gateway';

export { assertTestKey } from './stripe-gateway';

export function createStripeProvider(): PaymentProvider {
  return {
    name: 'stripe',
    async charge(request) {
      if (request.kind !== 'charge') return { ok: false, failureReason: 'Card holds are not set up.' };
      if (!request.paymentMethodToken || !request.customerRef)
        return { ok: false, failureReason: 'There is no saved card to charge.' };
      try {
        const outcome = await chargeSavedCard({
          amountCents: request.amountCents,
          description: request.description,
          customerRef: request.customerRef,
          paymentMethodRef: request.paymentMethodToken,
          metadata: request.metadata ?? {},
          idempotencyKey: request.idempotencyKey,
        });
        if (outcome.status === 'succeeded')
          return { ok: true, providerRef: outcome.id, cardBrand: outcome.card?.brand, cardLast4: outcome.card?.last4 };
        return {
          ok: false,
          failureReason: outcome.failureReason ?? `The payment was not completed (${outcome.status}).`,
          failureCode: outcome.failureCode ?? undefined,
          providerRef: outcome.id || undefined,
        };
      } catch (error) {
        console.error('Stripe charge failed:', error instanceof Error ? error.message : error);
        return { ok: false, failureReason: 'The card company could not be reached, or refused the request. Nothing was charged.' };
      }
    },
    async refund(request) {
      const result = await refundIntent({
        paymentIntentId: request.providerRef,
        amountCents: request.amountCents,
        metadata: request.metadata,
        idempotencyKey: request.idempotencyKey,
      });
      return result.ok ? { ok: true, providerRef: result.refundRef } : result;
    },
  };
}
