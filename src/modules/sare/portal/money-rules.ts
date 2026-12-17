/**
 * The money rules of paying rent online, as plain functions (no database). Money is integer cents.
 *
 * A payment pays the oldest open charge first, as AppFolio is set up to do; what is left over waits
 * as credit for the next charge.
 */
import type { MethodKind } from './schema';

export type OpenCharge = { id: string; day: string; amountCents: number; paidCents: number };
export type AllocationPart = { chargeId: string; amountCents: number };

const open = (c: OpenCharge) => c.amountCents - c.paidCents;
const oldestFirst = (a: OpenCharge, b: OpenCharge) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id);

/** Spreads an amount over the open charges, oldest first. */
export function allocate(charges: OpenCharge[], cents: number): { parts: AllocationPart[]; leftCents: number } {
  let left = cents;
  const parts: AllocationPart[] = [];
  for (const charge of charges.filter((c) => c.amountCents > 0 && open(c) > 0).sort(oldestFirst)) {
    if (left <= 0) break;
    const part = Math.min(left, open(charge));
    parts.push({ chargeId: charge.id, amountCents: part });
    left -= part;
  }
  return { parts, leftCents: left };
}

/** Uses open credits (negative charges) on open charges, oldest first. Returns the new paid amounts. */
export function netCredits(charges: OpenCharge[]): { id: string; paidCents: number }[] {
  const credits = charges.filter((c) => c.amountCents < 0 && open(c) < 0).sort(oldestFirst);
  const available = credits.reduce((sum, c) => sum - open(c), 0);
  const { parts, leftCents } = allocate(charges, available);
  if (!parts.length) return [];
  let used = available - leftCents;
  const spent = credits.flatMap((credit) => {
    const part = Math.min(used, -open(credit));
    used -= part;
    return part > 0 ? [{ id: credit.id, paidCents: credit.paidCents - part }] : [];
  });
  const byId = new Map(charges.map((c) => [c.id, c]));
  return [...spent, ...parts.map((p) => ({ id: p.chargeId, paidCents: byId.get(p.chargeId)!.paidCents + p.amountCents }))];
}

export type FeeRules = { cardFeePercent: number; cardFeeFixedCents: number; bankFeeCents: number };

/** The card networks' ceiling for a credit card surcharge in the US. */
export const MAX_SURCHARGE_PERCENT = 3;

/**
 * What paying costs the resident on top of the rent. A credit card's fee is what the card costs us
 * (the fee itself is charged to the card too, hence the division) and never above the networks' 3%.
 * New York does not allow more than our cost either (GBL § 518). Debit cards may not be surcharged.
 */
export function processingFee(kind: MethodKind, amountCents: number, rules: FeeRules): number {
  if (kind === 'debit') return 0;
  if (kind === 'bank') return rules.bankFeeCents;
  const rate = rules.cardFeePercent / 100;
  const cost = Math.floor((amountCents * rate + rules.cardFeeFixedCents) / (1 - rate));
  return Math.min(cost, Math.floor((amountCents * MAX_SURCHARGE_PERCENT) / 100));
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** The fee in a few words, beside each way to pay. */
export function cardRuleText(kind: MethodKind, rules: FeeRules): string {
  if (kind === 'bank') return rules.bankFeeCents > 0 ? `${dollars(rules.bankFeeCents)} fee` : 'No fee';
  if (kind === 'debit') return 'No fee';
  return `Card fee, at most ${MAX_SURCHARGE_PERCENT}%`;
}
