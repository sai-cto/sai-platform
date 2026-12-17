/**
 * Moving from AppFolio to the console, one lease at a time. A lease made here is always run here.
 * One that came from AppFolio is run there until a manager switches it: then the console bills it
 * from `billedHereFrom` on, its details are changed here only, and the importer leaves it alone
 * (scripts/sare-import/console-leases.ts). So no month is ever charged by both.
 */
type Origin = { afKey: string | null; billedHereFrom: string | null };

/** Is this lease changed and billed here, and no longer in AppFolio? */
export function runHere(lease: Origin): boolean {
  return lease.afKey === null || lease.billedHereFrom !== null;
}

/** Does the console charge this lease for this month ('YYYY-MM')? */
export function billedHere(lease: Origin, month: string): boolean {
  return lease.afKey === null || (lease.billedHereFrom !== null && lease.billedHereFrom <= month);
}
