/** What bigredmailroom.com sells. */
import type { Product } from '../../_shared/storefront/types';

/** What the form on the home page collects. The console reads the same names from Shopify's orders. */
const FORM = ['Package size', 'Carrier', 'Tracking number', 'Dorm / building', 'Room number', 'Waiver agreed'];
/** What the product pages collect. */
const PRODUCT_PAGE = ['Tracking Number', 'Agreed to ship to office'];

/** Prices. The home page shows them too: content/home.html (checked by site.test.ts). */
export const PRODUCTS: Product[] = [
  {
    handle: 'same-day-package-delivery',
    title: 'Same Day Package Delivery',
    options: ['Box Size'],
    variants: [[53108323451194, 'Small', 8], [53108323483962, 'Medium', 10], [53108323516730, 'Large', 14], [53108323549498, 'Oversized', 20]].map(([id, title, dollars]) => ({ id: Number(id), title: String(title), options: [String(title)], priceCents: Number(dollars) * 100 })),
    answers: [...FORM, ...PRODUCT_PAGE],
    required: [],
    image: null,
  },
  {
    handle: 'full-service-same-day-package-delivery',
    title: 'Full Service Same-Day Package Delivery',
    options: ['Small', 'Medium', 'Oversized'],
    variants: [{ id: 52950450733370, title: '12" x 12" x 12" or smaller / 18" x 18" x 18" or smaller / Greater than 24" x 24" x 24" AND over 50lbs', options: ['12" x 12" x 12" or smaller', '18" x 18" x 18" or smaller', 'Greater than 24" x 24" x 24" AND over 50lbs'], priceCents: 1200 }],
    answers: PRODUCT_PAGE,
    required: PRODUCT_PAGE,
    image: null,
  },
];
