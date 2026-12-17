/** Does a payout add up, line by line, with the payments in the portal and the bank? No database. */
import { formatMoney } from '@/ui/format';
import type { PayoutItemKind, PayoutStatus, RentPaymentStatus } from './schema';

export type PayoutFacts = { amountCents: number; status: PayoutStatus; automatic: boolean; arrivesOn: string; failureReason: string | null; bankSeenOn: string | null; bankAmountCents: number | null };
export type PaymentFacts = { number: string; amountCents: number; feeCents: number; refundedCents: number; status: RentPaymentStatus };
/** `wentBack`: the same payment was also taken back, in this payout or another one. */
export type ItemFacts = { kind: PayoutItemKind; grossCents: number; netCents: number; payment: PaymentFacts | null; wentBack: boolean };

/** Banks post a deposit a day or two after it was due; after that it is late. */
const LATE_AFTER_DAYS = 3;
/** The bank confirmed the money came in, whatever happened to it since. */
export const CONFIRMED: RentPaymentStatus[] = ['succeeded', 'refunded', 'returned'];

function itemProblem({ kind, grossCents, payment, wentBack }: ItemFacts): string | null {
  if (kind === 'fee' || kind === 'other') return null;
  // A bank payment that failed can show up coming in and going out again, even in two payouts: nothing was kept.
  if (payment?.status === 'failed' && wentBack) return null;
  const amount = formatMoney(Math.abs(grossCents));
  if (!payment) return `${kind === 'payment' ? 'A payment' : kind === 'refund' ? 'A refund' : 'A returned payment'} of ${amount} is not one of the portal’s.`;
  const charged = payment.amountCents + payment.feeCents;
  if (kind === 'payment' && grossCents !== charged) return `${payment.number}: the payout has ${amount}, the portal ${formatMoney(charged)}.`;
  if (kind === 'payment' && !CONFIRMED.includes(payment.status)) return `${payment.number}: the money was paid out, but the portal does not show the payment as received.`;
  if (kind === 'refund' && payment.refundedCents === 0) return `${payment.number}: ${amount} was refunded at Stripe, not here. Its lease still shows it as paid.`;
  if (kind === 'return' && payment.status !== 'returned') return `${payment.number}: the bank took ${amount} back, but the portal still shows it as paid.`;
  return null;
}

/** Everything about a payout that somebody has to look at; empty when it all adds up. */
export function payoutProblems(p: PayoutFacts, items: ItemFacts[]): string[] {
  const out: string[] = [];
  if (p.status === 'failed' || p.status === 'canceled') out.push(`It did not reach the bank${p.failureReason ? `: ${p.failureReason}` : ''}. Stripe keeps the money and sends it again with a later payout.`);
  const net = items.reduce((sum, i) => sum + i.netCents, 0);
  if (!p.automatic) out.push('It was sent by hand at Stripe, which does not say which payments are in it. Use Stripe’s automatic payouts.');
  else if (net !== p.amountCents) out.push(`Its lines add up to ${formatMoney(net)}, not ${formatMoney(p.amountCents)}. Check again tomorrow: Stripe may still be adding lines.`);
  out.push(...items.map(itemProblem).filter((x) => x !== null));
  if (p.bankAmountCents !== null && p.bankAmountCents !== p.amountCents) out.push(`The bank shows ${formatMoney(p.bankAmountCents)}, Stripe sent ${formatMoney(p.amountCents)}.`);
  return out;
}

/** on_the_way: not due yet · check: look for it at the bank · late: it should be there by now · seen: found there. */
export type PayoutPlace = 'on_the_way' | 'check' | 'late' | 'seen' | 'failed';

export function placeOf(p: PayoutFacts, today: string, daysBetween: (from: string, to: string) => number): PayoutPlace {
  if (p.status === 'failed' || p.status === 'canceled') return 'failed';
  if (p.bankSeenOn) return 'seen';
  if (p.arrivesOn > today) return 'on_the_way';
  return daysBetween(p.arrivesOn, today) > LATE_AFTER_DAYS ? 'late' : 'check';
}
