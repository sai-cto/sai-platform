/** cornellbeds.com's shop, on the console: what it sells and which pages it has. */
import type { Store } from '../../_shared/storefront/types';
import { messageEntity } from '../entities';
import { shop } from '../services/shopify';
import * as pages from './pages';
import { PRODUCTS } from './products';

export const store: Store = {
  name: 'Cornell Bigger Beds',
  shop,
  messages: messageEntity,
  products: PRODUCTS,
  asksAddress: true,
  shippingMethod: 'Free installation',
  logo: { src: '/shop/cbb/logo.webp', width: 64, height: 64 },
  ...pages,
};
