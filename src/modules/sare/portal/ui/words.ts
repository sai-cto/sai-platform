/** How the portal says things: payment states, who a lease is for, what autopay does next. */
import { rentLines } from '../../billing-rules';
import type { ResidentLease } from '../access';
import { payerScope } from '../balance';
import type { RentPayment } from '../payments';
import type { Tone } from './kit';

export function paymentState(p: Pick<RentPayment, 'status' | 'refundedCents'>): { label: string; tone: Tone } {
  switch (p.status) {
    case 'created':
    case 'processing':
      return { label: 'On its way', tone: 'warn' };
    case 'succeeded':
      return p.refundedCents > 0 ? { label: 'Partly refunded', tone: 'plain' } : { label: 'Paid', tone: 'ok' };
    case 'failed':
      return { label: 'Didn’t go through', tone: 'bad' };
    case 'returned':
      return { label: 'Returned by bank', tone: 'bad' };
    case 'refunded':
      return { label: 'Refunded', tone: 'plain' };
  }
}

/** This person's part of the monthly rent: their own share when roommates pay separately. */
export function monthlyRent(lease: ResidentLease): number {
  const payer = payerScope(lease);
  if (!payer) return lease.rentCents;
  return rentLines(lease, lease.parties, lease.rentCents).filter((l) => l.personId === payer.personId).reduce((a, l) => a + l.amountCents, 0);
}

const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th'];
export const ordinal = (day: number): string => ORDINAL[day] ?? `${day}th`;
