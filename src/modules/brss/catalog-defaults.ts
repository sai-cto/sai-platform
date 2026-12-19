/**
 * What the price list needs to know that Salesforce kept in its settings: which product plays
 * which part in the pricing rules. Used by the importer (by Salesforce product id) and by the
 * demo data (by name). Prices here are the live prices on 2026-12-06.
 */
import type { ProductFamily, ProductRole } from './schema';

/** Salesforce product id (first 15 characters) → the part it plays. From BRSS_HierarchySettings__c. */
export const ROLE_BY_SF_PRODUCT: Record<string, ProductRole> = {
  '01t61000001Vp1O': 'insurance',
  '01t4N000004jzeE': 'late_reschedule',
  '01t4N000004jze9': 'late_cancel', // also the no-show fee: see NO_SHOW_SHARES_LATE_CANCEL
  '01t4N000004FZbC': 'peak_fee',
  '01t61000001Vp1d': 'packing',
  '01t61000001Vp1k': 'packing_peak',
  '01t61000001Vp1a': 'other_non_boxed',
  '01t61000001Vp1b': 'ship_to_home',
  '01t61000001Vp1i': 'ship_to_cornell',
  '01t61000001Vp1j': 'flat_rate_cornell',
  '01t61000001Vp1f': 'flat_rate_third_party',
  '01tPo00000apD3J': 'overdue_storage',
  '01t61000001Vp0g': 'prearrival',
  '01t4N000004jshQ': 'supplies_delivery',
  '01t61000001Vp1T': 'tip',
};

export type DefaultProduct = { name: string; family: ProductFamily; price: number; nonBoxed?: boolean; role?: ProductRole; description?: string };

/**
 * Fees the business charges that had no product in Salesforce (crews used "Misc. Fee" or the
 * $25 "Oversize/Overweight Charge"). Added to the price list as fees a person adds by hand;
 * a manager can change the prices on the Price list page.
 */
export const EXTRA_FEES: DefaultProduct[] = [
  { name: 'Overweight item (per storage term)', family: 'Misc', price: 35, description: 'An item over the weight limit: charged once for each storage term.' },
  { name: 'Oversize item (per storage term)', family: 'Misc', price: 50, description: 'An item over the size limit: charged once for each storage term.' },
  { name: 'Shrink-wrap', family: 'Misc', price: 10 },
  { name: '2-person item', family: 'Misc', price: 15, description: 'An item that takes two people to carry.' },
  { name: 'Returned check fee', family: 'Misc', price: 20 },
  { name: 'No-show fee', family: 'Misc', price: 65, role: 'no_show', description: 'Charged when the crew arrives and the customer is not there.' },
];

/** A working price list for demo data (test mode and local development). */
export const DEMO_PRODUCTS: DefaultProduct[] = [
  { name: 'Door to Door 1/2 Term Standard', family: 'Storage', price: 0.65 },
  { name: 'Door to Door 1/2 Term Overweight', family: 'Storage', price: 0.65 },
  { name: 'Door to Door 1 Term Standard', family: 'Storage', price: 1.3 },
  { name: 'Door to Door 1 Term Overweight', family: 'Storage', price: 1.3 },
  { name: 'Door to Door 1.5 Terms Standard', family: 'Storage', price: 1.95 },
  { name: 'Door to Door 1.5 Terms Overweight', family: 'Storage', price: 1.95 },
  { name: 'Door to Door 2 Terms Standard', family: 'Storage', price: 2.6 },
  { name: 'Door to Door 2 Terms Overweight', family: 'Storage', price: 2.6 },
  { name: 'AC Unit', family: 'Storage', price: 18.75, nonBoxed: true },
  { name: 'Bed Frames', family: 'Storage', price: 37.5, nonBoxed: true },
  { name: 'Bicycle', family: 'Storage', price: 14, nonBoxed: true },
  { name: 'Blue Moving Bag', family: 'Storage', price: 16.25, nonBoxed: true },
  { name: 'Carpet/Rug', family: 'Storage', price: 25, nonBoxed: true },
  { name: 'Couch', family: 'Storage', price: 37.5, nonBoxed: true },
  { name: 'Desk Chair', family: 'Storage', price: 18.75, nonBoxed: true },
  { name: 'Microwave', family: 'Storage', price: 11.25, nonBoxed: true },
  { name: 'Mini Fridge', family: 'Storage', price: 18.75, nonBoxed: true },
  { name: 'Television', family: 'Storage', price: 18.75, nonBoxed: true },
  { name: 'Other', family: 'Storage', price: 0, nonBoxed: true, role: 'other_non_boxed' },
  { name: 'Big Red Box', family: 'Flat Rate Box', price: 12.25 },
  { name: 'Small Red Box', family: 'Flat Rate Box', price: 9.75 },
  { name: 'Ship to Home (per box)', family: 'Shipping', price: 18.75, role: 'ship_to_home' },
  { name: 'Std Box Shipping To Cornell', family: 'Shipping', price: 0, role: 'ship_to_cornell' },
  { name: 'Ship To Cornell Box - Cornell Account', family: 'Pre-Arrival', price: 15, role: 'flat_rate_cornell' },
  { name: 'Ship To Cornell Box - Non Cornell Account', family: 'Pre-Arrival', price: 25, role: 'flat_rate_third_party' },
  { name: '* Supplies Delivery', family: 'Supplies', price: 15, role: 'supplies_delivery' },
  { name: 'Bubble Wrap (Supplies)', family: 'Supplies', price: 7.69, description: '3/16" x 12" x 60"' },
  { name: 'Large Box (Supplies)', family: 'Supplies', price: 5, description: '17" x 17" x 17"' },
  { name: 'Tape (Supplies)', family: 'Supplies', price: 3 },
  { name: 'Insurance', family: 'Misc', price: 0, role: 'insurance' },
  { name: 'Gratuity', family: 'Misc', price: 0, role: 'tip' },
  { name: 'Peak Fee', family: 'Misc', price: 25, role: 'peak_fee' },
  { name: 'Late Reschedule/Late Booking (<48 hrs)', family: 'Misc', price: 25, role: 'late_reschedule' },
  { name: 'Missed Appt/Late Cancellation (<48 hrs)', family: 'Misc', price: 65, role: 'late_cancel' },
  { name: 'Packing Service', family: 'Misc', price: 125, role: 'packing' },
  { name: 'Packing Service (Peak)', family: 'Misc', price: 175, role: 'packing_peak' },
  { name: 'Overdue Storage', family: 'Misc', price: 0, role: 'overdue_storage' },
  { name: 'Oversize/Overweight Charge', family: 'Misc', price: 25 },
  { name: 'Large/Fragile Item Handling', family: 'Misc', price: 15 },
  { name: 'Misc. Fee', family: 'Misc', price: 25 },
  { name: 'Luggage Fee (Shipping Only)', family: 'Misc', price: 14 },
  ...EXTRA_FEES,
];

/** Storage term (months) → the per-pound product, as in Salesforce's term table. */
export const DEMO_TERMS: { months: number; standard: string; overweight: string }[] = [
  { months: 2, standard: 'Door to Door 1/2 Term Standard', overweight: 'Door to Door 1/2 Term Overweight' },
  { months: 4, standard: 'Door to Door 1 Term Standard', overweight: 'Door to Door 1 Term Overweight' },
  { months: 6, standard: 'Door to Door 1.5 Terms Standard', overweight: 'Door to Door 1.5 Terms Overweight' },
  { months: 8, standard: 'Door to Door 2 Terms Standard', overweight: 'Door to Door 2 Terms Overweight' },
];

/** A few zip prefixes for demo data (the real table has 136 rows and is imported). */
export const DEMO_ZIP_ZONES: { low: string; high: string; zone: number }[] = [
  { low: '100', high: '149', zone: 2 },
  { low: '150', high: '199', zone: 3 },
  { low: '200', high: '299', zone: 4 },
  { low: '300', high: '399', zone: 5 },
  { low: '600', high: '629', zone: 4 },
  { low: '750', high: '799', zone: 7 },
  { low: '900', high: '961', zone: 8 },
  { low: '980', high: '994', zone: 8 },
];
