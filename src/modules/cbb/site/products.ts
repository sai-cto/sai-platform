/** What cornellbeds.com sells. */
import type { Product } from '../../_shared/storefront/types';

const SHEETS = 'Sheets ($0.00)';
const FULL = 'Full XL (54" X 80" X 10")';
const MID = 'Mid Size (46" X 80" X 10")';
const bed = (id: number, term: string, size: string, dollars: number) => ({ id, title: `${term} / ${size} / ${SHEETS}`, options: [term, size, SHEETS], priceCents: dollars * 100 });

/** Prices and terms. The order form on the home page has the same list: public/shop/cbb/home.js (checked by site.test.ts). */
export const PRODUCTS: Product[] = [
  {
    handle: 'cornell-bigger-bed',
    title: 'Cornell Bigger Bed',
    options: ['Term', 'Size', 'Accessories'],
    variants: [bed(42768534929498, `Full Year '26 - '27`, FULL, 395), bed(42768534962266, `Full Year '26 - '27`, MID, 335), bed(42975662014554, `Fall Term '26`, FULL, 275), bed(42975662047322, `Fall Term '26`, MID, 245)],
    answers: [],
    required: [],
    image: '/shop/cbb/setup.gif',
  },
];
