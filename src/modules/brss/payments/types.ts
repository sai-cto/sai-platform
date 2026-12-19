/**
 * What BRSS needs from a card processor, and nothing more. Two are built: `stripe` (its test mode
 * for the console's Test mode; its live mode for live data, behind the owner's switch: index.ts) and
 * `simulator` (pretend money for development, the tests and test data).
 *
 * No card number ever passes through here: new cards are typed on the processor's own page
 * (Stripe Checkout), and what comes back is a reference and what is printed on the card.
 */
import type { CardProvider } from '../schema';

export type CardOnFile = { methodRef: string; brand: string; last4: string; expMonth: number | null; expYear: number | null };

export type ChargeOutcome =
  | { status: 'succeeded'; ref: string; amountCents: number; card: CardOnFile | null }
  | { status: 'processing'; ref: string }
  | { status: 'failed'; ref: string | null; reason: string };

/** How a page on the processor (Checkout) stands. */
export type CheckoutState =
  | { state: 'open'; url: string | null }
  | { state: 'expired' }
  /** Payment page: paid (or refused). */
  | { state: 'complete'; outcome: ChargeOutcome }
  /** Card page (no charge): the card that was saved, if any. */
  | { state: 'saved'; card: CardOnFile | null };

export type CheckoutInput = {
  attemptId: string;
  customerRef: string;
  amountCents: number;
  description: string;
  /** Keep the card for later charges (fees, overdue storage). */
  saveCard: boolean;
  successUrl: string;
  cancelUrl: string;
};

export interface CardProcessor {
  name: CardProvider;
  /** The processor's customer for one of ours (made once; the key makes a repeat harmless). */
  createCustomer(input: { customerId: string; name: string; email: string | null }): Promise<string>;
  /** The processor's page where the card is typed and charged. */
  startCheckout(input: CheckoutInput): Promise<{ ref: string; url: string }>;
  /** The processor's page where a card is saved without charging it. */
  startCardSetup(input: { attemptId: string; customerRef: string; successUrl: string; cancelUrl: string }): Promise<{ ref: string; url: string }>;
  /**
   * A card typed on the customer website, in the processor's own fields inside our page: the browser
   * gives the card to the processor with `clientSecret` and we only hear the reference. Nothing is
   * charged; the bank's security-code, zip and address checks run here.
   */
  startTypedCard(input: { customerRef: string }): Promise<{ ref: string; clientSecret: string }>;
  /** The card that was typed, when it is good and belongs to this customer. */
  readTypedCard(input: { ref: string; customerRef: string }): Promise<{ ok: true; card: CardOnFile } | { ok: false; reason: string }>;
  readCheckout(ref: string): Promise<CheckoutState>;
  /** Closes a page nobody finished; false when it was already finished. */
  expireCheckout(ref: string): Promise<boolean>;
  /** Charges a saved card, the customer not there to answer their bank. Same key, same charge. */
  chargeSaved(input: { attemptId: string; key: string; customerRef: string; methodRef: string; amountCents: number; description: string }): Promise<ChargeOutcome>;
  /** Did an earlier try reach the processor, though its answer never reached us? */
  find(input: { attemptId: string; customerRef: string; since: Date }): Promise<ChargeOutcome | null>;
  refund(input: { ref: string; cents: number; key: string }): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Forgets a saved card at the processor, so it can never be charged again. */
  forget(methodRef: string): Promise<void>;
}

/** News from the processor, in our words: which attempt or payment to look at again. */
export type CardEvent = {
  id: string;
  type: string;
  kind: 'attempt' | 'refunded' | 'disputed' | 'ignored';
  attemptId: string | null;
  /** The charge (payment intent) it is about. */
  ref: string | null;
  /** For refunds: everything refunded on the charge so far. For disputes: the amount. */
  cents: number | null;
  reason: string | null;
};
