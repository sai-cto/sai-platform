/**
 * Which dedication a form answer belongs to (matching.test.ts). Buyers type their own order
 * number, so: first the order number, then, if that finds nothing, the parent's email when it
 * points at exactly one dedication still waiting for its form. Anything less certain is left for a
 * person to match by hand.
 */
export type MatchTarget = { id: string; orderNumber: string; ordinal: number; buyerEmail: string | null; canceledInShopify: boolean };
export type Match = { dedicationId: string; matchedBy: 'order' | 'email' };

export function matchResponse(response: { orderNumber: string | null; email: string | null }, dedications: MatchTarget[], answered: ReadonlySet<string>): Match | null {
  const active = dedications.filter((d) => !d.canceledInShopify);
  const sameOrder = active.filter((d) => d.orderNumber === response.orderNumber).sort((a, b) => a.ordinal - b.ordinal);
  if (sameOrder.length) {
    // A second answer for an order with two dedications is for the other one; after that, a
    // further answer is a correction and goes to the first.
    const target = sameOrder.find((d) => !answered.has(d.id)) ?? sameOrder[0];
    return { dedicationId: target.id, matchedBy: 'order' };
  }
  if (!response.email) return null;
  const waiting = active.filter((d) => d.buyerEmail === response.email && !answered.has(d.id));
  return waiting.length === 1 ? { dedicationId: waiting[0].id, matchedBy: 'email' } : null;
}
