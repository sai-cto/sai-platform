/**
 * An order's units (beds, packages) as Shopify lists them, paired with the ones already saved, so
 * that reading the order again never swaps two units' work. A unit first takes the saved one that is
 * the same in every way `same` lists (strictest first), then any saved one left over. Unpaired
 * units are new; saved units left over have been removed from the order.
 *
 * When fewer are left on the order than are saved, the one given back is the one that goes: `keep`
 * says how strongly a saved unit is still the customer's (highest first). Two beds, one returned and
 * refunded, must never leave the other student's bed marked as refunded.
 */
export function pairUnits<I, E extends { ordinal: number }>(incoming: I[], existing: E[], same: ((i: I, e: E) => boolean)[], keep: (e: E) => number = () => 0): { pairs: { incoming: I; existing: E | null }[]; left: E[] } {
  const free = [...existing].sort((a, b) => keep(b) - keep(a) || a.ordinal - b.ordinal);
  const take = (test: (e: E) => boolean): E | null => {
    const at = free.findIndex(test);
    return at === -1 ? null : free.splice(at, 1)[0];
  };
  const start = incoming.map((unit) => ({ incoming: unit, existing: null as E | null }));
  const pairs = [...same, () => true].reduce((rows, test) => rows.map((row) => (row.existing ? row : { ...row, existing: take((e) => test(row.incoming, e)) })), start);
  return { pairs, left: free };
}
