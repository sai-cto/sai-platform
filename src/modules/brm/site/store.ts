/** bigredmailroom.com's shop, on the console: what it sells and which pages it has. */
import type { Store } from '../../_shared/storefront/types';
import { messageEntity } from '../entities';
import { shop } from '../services/shopify';
import * as pages from './pages';
import { PRODUCTS } from './products';

export const store: Store = {
  name: 'Big Red Mailroom',
  shop,
  messages: messageEntity,
  products: PRODUCTS,
  // The order form asks for the dorm and room, so the checkout needs no address.
  asksAddress: false,
  shippingMethod: null,
  logo: { src: '/shop/brm/brm-logo.png', width: 65, height: 56 },
  ...pages,
};
