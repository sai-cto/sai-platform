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
  /** Our reference shown in the processor's own records ("<job number>/<invoice number>"). */
  invoiceNumber?: string;
  /** Credit, debit or prepaid (the card fee applies to credit cards only). */
  funding?: CardFunding;
  /** authorization = place a hold without capturing. */
  kind: 'charge' | 'authorization';
};

export type ChargeResult =
  | { ok: true; providerRef: string; cardBrand?: string; cardLast4?: string }
  /** pending: held for review, or no answer: the card may have been charged, so never just try again. */
  | { ok: false; failureReason: string; failureCode?: string; providerRef?: string; pending?: boolean };

export type RefundRequest = {
  providerRef: string;
  amountCents: number;
  /** What was already sent back on this payment (a void must cover all of it). */
  alreadyRefundedCents?: number;
  idempotencyKey: string;
  metadata?: Record<string, string>;
};
/** voided: cancelled before it settled, so the customer is never charged at all. */
export type RefundResult =
  | { ok: true; providerRef: string; voided?: boolean }
  /** unknown: the provider did not answer, so the refund may or may not have gone through. */
  | { ok: false; failureReason: string; unknown?: boolean };

export interface PaymentProvider {
  name: 'mock' | 'authorizenet';
  charge(request: ChargeRequest): Promise<ChargeResult>;
  refund(request: RefundRequest): Promise<RefundResult>;
}
