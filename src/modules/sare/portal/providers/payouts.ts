/** What Stripe paid into our bank account, and what each payout was made of. Read only. */
import type Stripe from 'stripe';
import type { Environment } from '@/core/tenancy/context';
import type { PayoutItemKind, PayoutStatus } from '../schema';
import { idOf, stripeFor } from './stripe';

export type ProviderPayout = { ref: string; amountCents: number; status: PayoutStatus; automatic: boolean; sentAt: Date; arrivesOn: string; failureReason: string | null };
export type ProviderPayoutItem = { ref: string; kind: PayoutItemKind; grossCents: number; feeCents: number; netCents: number; paymentRef: string | null; description: string | null };

const KINDS: Partial<Record<string, PayoutItemKind>> = {
  charge: 'payment', payment: 'payment', refund: 'refund', payment_refund: 'refund', refund_failure: 'other',
  payment_failure_refund: 'return', payment_reversal: 'return', stripe_fee: 'fee',
};

const day = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

/** The payment a line is about: charges, refunds and disputes all name their payment intent. */
function paymentRefOf(source: Stripe.BalanceTransaction['source']): string | null {
  if (!source || typeof source === 'string' || !('payment_intent' in source)) return null;
  return idOf(source.payment_intent as string | { id: string } | null);
}

export function readItem(txn: Stripe.BalanceTransaction): ProviderPayoutItem {
  const dispute = typeof txn.source === 'object' && txn.source?.object === 'dispute';
  // A dispute (a bank payment sent back, or a chargeback) takes the money back; a win returns it.
  const kind = dispute && txn.amount < 0 ? 'return' : (KINDS[txn.type] ?? 'other');
  return { ref: txn.id, kind, grossCents: txn.amount, feeCents: txn.fee, netCents: txn.net, paymentRef: paymentRefOf(txn.source), description: txn.description };
}

export async function stripePayouts(environment: Environment, since: Date): Promise<ProviderPayout[]> {
  const out: ProviderPayout[] = [];
  for await (const p of stripeFor(environment).payouts.list({ created: { gte: Math.floor(since.getTime() / 1000) }, limit: 100 })) {
    out.push({ ref: p.id, amountCents: p.amount, status: p.status as PayoutStatus, automatic: p.automatic, sentAt: new Date(p.created * 1000), arrivesOn: day(p.arrival_date), failureReason: p.failure_message });
  }
  return out;
}

export async function stripePayoutItems(environment: Environment, payoutRef: string): Promise<ProviderPayoutItem[]> {
  const out: ProviderPayoutItem[] = [];
  for await (const txn of stripeFor(environment).balanceTransactions.list({ payout: payoutRef, limit: 100, expand: ['data.source'] })) {
    if (txn.type !== 'payout') out.push(readItem(txn)); // the payout itself is in its own list
  }
  return out;
}
