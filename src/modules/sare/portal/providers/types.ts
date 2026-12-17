/**
 * What the portal needs from a payment processor, and nothing more. Two are built: `simulator`
 * (pretend money, no account anywhere) and `stripe` (Stripe's test mode). Going live with Stripe, or
 * with another processor, means one more file like those; nothing above this interface changes.
 */
import type { MethodKind, RentProviderName } from '../schema';

export type SavedMethod = { methodRef: string; kind: MethodKind; label: string; last4: string; expMonth: number | null; expYear: number | null };

export type ChargeInput = {
  paymentId: string;
  /** Sent again with the same key, the processor answers with the same charge. */
  key: string;
  totalCents: number;
  method: { ref: string; kind: MethodKind };
  customerRef: string | null;
  description: string;
  /** Is the resident there to answer their bank's question (3-D Secure)? Not for autopay. */
  present: boolean;
  returnUrl: string;
};

export type ChargeOutcome =
  | { status: 'processing' | 'succeeded'; ref: string }
  | { status: 'failed'; ref: string | null; reason: string }
  /** The resident's bank wants them to confirm on its own page first. */
  | { status: 'needs_action'; ref: string; url: string };

/** News from the processor, in our words. `ignored` is anything the portal has no use for. */
export type ProviderEvent = {
  id: string;
  rawType: string;
  kind: 'succeeded' | 'failed' | 'returned' | 'refunded' | 'ignored';
  ref: string | null;
  paymentId: string | null;
  /** What the processor says was charged, to compare with ours. */
  totalCents: number | null;
  reason: string | null;
};

export interface RentProvider {
  name: RentProviderName;
  charge(input: ChargeInput): Promise<ChargeOutcome>;
  /** Did an earlier try reach them, though its answer never reached us? Its reference, or null. */
  find(input: { paymentId: string; customerRef: string | null; since: Date }): Promise<string | null>;
  /** How an earlier charge stands now. */
  check(ref: string): Promise<ChargeOutcome>;
  /** Calls off a charge still waiting for the resident; false when it is too late. */
  cancel(ref: string): Promise<boolean>;
  refund(input: { ref: string; cents: number; key: string }): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Forgets a saved method at the processor, so it can never be charged again. */
  forget(methodRef: string): Promise<void>;
}
