/**
 * The payments interface. Business code calls takePayment()/refundPayment() in
 * payments.ts; those talk to a PaymentProvider. Swapping provider is a config change.
 *
 * Card details never reach our server: the browser gives them to the provider, and we
 * only ever see an opaque paymentMethodToken.
 */

/** What the provider tells us about a card. Never the number, never the security code. */
export type CardFunding = 'credit' | 'debit' | 'prepaid' | 'unknown';

export type BillingAddress = {
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
};

export type CardSummary = {
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  funding: CardFunding;
  cardholderName: string | null;
  billingAddress: BillingAddress | null;
};

export type ChargeRequest = {
  amountCents: number;
  currency: string;
  description: string;
  /** Same key = same charge. A retry can never charge twice. */
  idempotencyKey: string;
  /** Opaque reference to a card held by the provider. */
  paymentMethodToken?: string;
  /** The provider's own customer the card is saved under (needed to charge a saved card). */
  customerRef?: string;
  /** The customer is not present: a saved card charged by staff. */
  offSession?: boolean;
  /** Sent to the provider with the charge (business, job, estimate or invoice, customer). */
  metadata?: Record<string, string>;
  /** authorization = place a hold without capturing. */
  kind: 'charge' | 'authorization';
};

export type ChargeResult =
  | { ok: true; providerRef: string; cardBrand?: string; cardLast4?: string }
  | { ok: false; failureReason: string; failureCode?: string; providerRef?: string };

export type RefundRequest = {
  providerRef: string;
  amountCents: number;
  idempotencyKey: string;
  metadata?: Record<string, string>;
};
export type RefundResult = { ok: true; providerRef: string } | { ok: false; failureReason: string };

export interface PaymentProvider {
  name: 'mock' | 'stripe';
  charge(request: ChargeRequest): Promise<ChargeResult>;
  refund(request: RefundRequest): Promise<RefundResult>;
}
