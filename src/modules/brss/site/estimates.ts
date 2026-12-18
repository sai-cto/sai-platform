/**
 * Storage price estimates (BRSS_StorageEstimateService): the calculator on the Pricing page and the
 * "Estimated storage cost" range at checkout. Display only, nothing is charged from here. No price
 * is written here: each comes from the price list through storageLine() and computeAmounts(), the
 * functions the crew screen charges with at pickup.
 */
import type { Catalog } from '../services/catalog';
import type { BrssSettings } from '../settings';
import { billableWeight, computeAmounts, storageLine } from '../rules';
import type { ArticleType } from '../schema';

type ItemDef = { key: string; label: string; note: string; kind: 'box' | 'item'; type: ArticleType; /** The price-list product it stands for; null for the giant box, which is measured. */ product: string | null };

/** The site's items, in page order, each with the product that stands for its size. */
const ITEMS: ItemDef[] = [
  { key: 'boxSmall', label: 'Small box', note: '0 to 2 cu ft', kind: 'box', type: 'flat_rate_box', product: 'Small Red Box' },
  { key: 'boxLarge', label: 'Large box', note: '2 to 4 cu ft', kind: 'box', type: 'flat_rate_box', product: 'Big Red Box' },
  { key: 'boxGiant', label: 'Giant box', note: '4 to 6 cu ft, priced by size', kind: 'box', type: 'standard_box', product: null },
  { key: 'bag', label: 'Blue moving bag', note: 'Clothes and bedding', kind: 'box', type: 'non_boxed', product: 'Blue Moving Bag' },
  { key: 'itemSmall', label: 'Small', note: 'Microwave, desk fan, chair, shelves', kind: 'item', type: 'non_boxed', product: 'Microwave' },
  { key: 'itemMedium', label: 'Medium', note: 'Suitcase, mini fridge, TV, desk chair', kind: 'item', type: 'non_boxed', product: 'Mini Fridge' },
  { key: 'itemLarge', label: 'Large', note: 'Rug, instrument, skis, fridge combo', kind: 'item', type: 'non_boxed', product: 'Carpet/Rug' },
  { key: 'itemGiant', label: 'Giant', note: 'Dresser, mattress, desk, couch', kind: 'item', type: 'non_boxed', product: 'Couch' },
];
const ITEM = Object.fromEntries(ITEMS.map((item) => [item.key, item]));

const GIANT_BOX_CUBIC_FEET = { low: 4, high: 6 };
const INCHES = 12;
const MONTHS_PER_TERM = 4;

export type Term = { months: number; timeLength: string; termLength: string; example: string; label: string };
const term = (months: number, timeLength: string, example: string): Term => {
  const count = String(months / MONTHS_PER_TERM);
  const word = count === '1' ? 'term' : 'terms';
  return { months, timeLength, example, termLength: `${count} ${count === '1' ? 'Term' : 'Terms'}`, label: `${timeLength} (${count} ${word})` };
};
export const TERMS: Term[] = [term(4, '3–4 months', 'Summer'), term(6, '5–6 months', 'Semester'), term(8, '7–8 months', 'Summer & Semester')];

type Pricing = { catalog: Catalog; settings: BrssSettings };

/** One item for the term, in cents: the lower and the higher end. Null when it has no price. */
function priceOf(item: ItemDef, months: number, size: 'low' | 'high', { catalog, settings }: Pricing): number | null {
  const product = item.product ? (catalog.products.find((p) => p.name === item.product && p.isActive) ?? null) : null;
  if (item.product && !product) return null;
  const line = storageLine({
    type: item.type,
    billableWeight: item.product ? null : billableWeight({ weightLbs: 0, lengthIn: GIANT_BOX_CUBIC_FEET[size] * INCHES, widthIn: INCHES, heightIn: INCHES }, settings.dimensionalDivisor),
    product: product ? { id: product.id, name: product.name, priceCents: product.priceCents, isOther: product.role === 'other_non_boxed' } : null,
    otherStoragePriceCents: null,
    termMonths: months,
    termProducts: catalog.termProducts,
    overweightThresholdLbs: settings.overweightThresholdLbs,
  });
  return line && line.unitPriceCents > 0 ? line.unitPriceCents : null;
}

/** Everything the calculator on the Pricing page needs; an item without a price for every term is left out. */
export function calculatorData(pricing: Pricing) {
  return {
    taxPercent: pricing.settings.taxPercent,
    terms: TERMS,
    items: ITEMS.flatMap((item) => {
      const prices = TERMS.map(({ months }) => [priceOf(item, months, 'low', pricing), priceOf(item, months, 'high', pricing)] as const);
      if (prices.some(([low, high]) => low == null || high == null)) return [];
      return [{ key: item.key, label: item.label, note: item.note, kind: item.kind, prices: Object.fromEntries(TERMS.map(({ months }, i) => [months, prices[i].map((cents) => cents! / 100)])) }];
    }),
  };
}

export type Estimate = { term: Term; isRange: boolean; subtotal: [number, number]; tax: [number, number]; total: [number, number] };

/**
 * At checkout only the counts are known. Lowest: every box is small and every non-boxed item small;
 * highest: every box is a giant box and every non-boxed item giant. Null when it cannot be priced.
 */
export function bookingEstimate(months: number, boxes: number, nonBoxed: number, pricing: Pricing): Estimate | null {
  const chosen = TERMS.find((t) => t.months === months);
  if (!chosen || boxes + nonBoxed <= 0) return null;
  const sum = (box: string, item: string, size: 'low' | 'high') => {
    const boxPrice = boxes > 0 ? priceOf(ITEM[box], months, size, pricing) : 0;
    const itemPrice = nonBoxed > 0 ? priceOf(ITEM[item], months, size, pricing) : 0;
    return boxPrice == null || itemPrice == null ? null : boxPrice * boxes + itemPrice * nonBoxed;
  };
  const low = sum('boxSmall', 'itemSmall', 'low');
  const high = sum('boxGiant', 'itemGiant', 'high');
  if (low == null || high == null) return null;
  const [a, b] = [low, high].map((subtotalCents) => computeAmounts({ subtotalCents, taxPercent: pricing.settings.taxPercent }));
  return { term: chosen, isRange: low !== high, subtotal: [a.subtotalCents, b.subtotalCents], tax: [a.taxCents, b.taxCents], total: [a.totalCents, b.totalCents] };
}
