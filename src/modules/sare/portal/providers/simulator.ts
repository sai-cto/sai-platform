/**
 * A pretend payment processor for test data: no account, no keys, no network and no money. Nobody
 * types a bank account or card number; they pick one of the accounts below, each with a known
 * ending, so every path (cleared, returned, declined) can be shown and tested.
 *
 * A bank payment stays "processing", as a real one does for about four business days, until a
 * manager presses Clear or Return under Resident portal in the console (test mode only).
 */
import { createHash, randomUUID } from 'node:crypto';
import { ValidationError } from '@/core/errors';
import type { MethodKind } from '../schema';
import type { RentProvider, SavedMethod } from './types';

export type TestChoice = { key: string; kind: MethodKind; label: string; last4: string; note: string };

export const TEST_METHODS: TestChoice[] = [
  { key: 'bank', kind: 'bank', label: 'Example Credit Union', last4: '6789', note: 'Clears after a few days' },
  { key: 'bank-short', kind: 'bank', label: 'Example Savings Bank', last4: '1111', note: 'Comes back: not enough money' },
  { key: 'credit', kind: 'credit', label: 'Visa', last4: '4242', note: 'Goes through' },
  { key: 'debit', kind: 'debit', label: 'Visa debit', last4: '5556', note: 'Goes through, no fee' },
  { key: 'declined', kind: 'credit', label: 'Mastercard', last4: '0002', note: 'Is declined' },
];

const CARD_EXPIRY = { month: 12, year: 2030 };

export function testMethod(choice: string): SavedMethod {
  const found = TEST_METHODS.find((m) => m.key === choice);
  if (!found) throw new ValidationError('Choose one of the test accounts.');
  const card = found.kind !== 'bank';
  return { methodRef: `sim_${found.key}_${randomUUID()}`, kind: found.kind, label: found.label, last4: found.last4, expMonth: card ? CARD_EXPIRY.month : null, expYear: card ? CARD_EXPIRY.year : null };
}

/** Will the bank send this account's payments back? */
export function comesBack(methodRef: string): boolean {
  return methodRef.startsWith('sim_bank-short_');
}

const refFor = (key: string) => `sim_pay_${createHash('sha256').update(key).digest('hex').slice(0, 24)}`;

export const simulator: RentProvider = {
  name: 'simulator',
  async charge({ key, method }) {
    const ref = refFor(key);
    if (!method.ref.startsWith('sim_')) return { status: 'failed', ref: null, reason: 'This account was saved with another payment provider. Add it again.' };
    if (method.kind === 'bank') return { status: 'processing', ref };
    if (method.ref.startsWith('sim_declined_')) return { status: 'failed', ref, reason: 'Your card was declined. Try another card or a bank account.' };
    return { status: 'succeeded', ref };
  },
  // Nothing gets lost on the way here, so there is never an earlier try to find.
  async find() {
    return null;
  },
  // Only bank payments stay open here, until a manager clears or returns them.
  async check(ref) {
    return { status: 'processing', ref };
  },
  async cancel() {
    return false;
  },
  async refund() {
    return { ok: true };
  },
  async forget() {},
};
