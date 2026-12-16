/**
 * Authorize.net as a PaymentProvider (takePayment / refundPayment).
 *
 * charge() here is the staff-side charge of a card saved earlier as an Authorize.net customer
 * profile (the customer is not present): paymentMethodToken is the payment profile id and
 * customerRef the customer profile id. A customer paying on their own page goes through the
 * hosted card form instead (chargeToken in the gateway, recorded with recordProviderPayment).
 *
 * Authorize.net has no idempotency keys. A retry cannot charge twice because (1) takePayment
 * holds a lock on our key and finds an earlier row, and (2) when Authorize.net's answer is lost,
 * we look for an approved transaction carrying the same key before reporting a failure; its
 * duplicate-transaction window refuses an identical charge within two minutes.
 */
import type { AnetAccount } from './authorizenet-api';
import { AnetUnreachableError, chargeProfile, findRecentCharge, refundOrVoid } from './authorizenet-gateway';
import type { PaymentProvider } from './provider';

export const HELD_REASON = 'Authorize.net is holding this payment for review.';
export const NO_ANSWER_REASON = 'Authorize.net did not answer, so it is not known yet whether the card was charged.';

export function createAuthorizeNetProvider(account: AnetAccount): PaymentProvider {
  return {
    name: 'authorizenet',
    async charge(request) {
      if (request.kind !== 'charge') return { ok: false, failureReason: 'Card holds are not set up.' };
      if (!request.paymentMethodToken || !request.customerRef) return { ok: false, failureReason: 'There is no saved card to charge.' };
      const metadata = request.metadata ?? {};
      const invoiceNumber = request.invoiceNumber ?? '';
      try {
        const outcome = await chargeProfile(account, {
          amountCents: request.amountCents,
          invoiceNumber,
          description: request.description,
          metadata,
          funding: request.funding ?? 'unknown',
          customerProfileId: request.customerRef,
          paymentProfileId: request.paymentMethodToken,
        });
        if (outcome.status === 'succeeded') return { ok: true, providerRef: outcome.id, cardBrand: outcome.card?.brand, cardLast4: outcome.card?.last4 };
        if (outcome.status === 'held')
          return { ok: false, pending: true, failureReason: HELD_REASON, failureCode: 'held', providerRef: outcome.id || undefined };
        return { ok: false, failureReason: outcome.failureReason ?? 'The card was declined.', failureCode: outcome.failureCode ?? undefined, providerRef: outcome.id || undefined };
      } catch (error) {
        if (!(error instanceof AnetUnreachableError)) throw error;
        console.error('Authorize.net charge: no answer:', error.message);
        // The charge may have gone through before the answer was lost: look for it.
        const found = metadata.idempotency_key ? await findRecentCharge(account, invoiceNumber, metadata.idempotency_key).catch(() => null) : null;
        if (found?.status === 'held') return { ok: false, pending: true, failureReason: HELD_REASON, failureCode: 'held', providerRef: found.id };
        if (found) return { ok: true, providerRef: found.id, cardBrand: found.card?.brand, cardLast4: found.card?.last4 };
        return { ok: false, pending: true, failureReason: NO_ANSWER_REASON };
      }
    },
    async refund(request) {
      try {
        const result = await refundOrVoid(account, { transId: request.providerRef, amountCents: request.amountCents, alreadyRefundedCents: request.alreadyRefundedCents ?? 0, metadata: request.metadata });
        return result.ok ? { ok: true, providerRef: result.ref, voided: result.voided } : { ok: false, failureReason: result.failureReason };
      } catch (error) {
        if (!(error instanceof AnetUnreachableError)) throw error;
        // The request may have reached Authorize.net before the answer was lost: never "nothing was refunded".
        console.error('Authorize.net refund: no answer:', error.message);
        return { ok: false, unknown: true, failureReason: 'Authorize.net did not answer, so it is not known yet whether the refund went through.' };
      }
    },
  };
}
