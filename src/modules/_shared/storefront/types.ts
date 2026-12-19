/** A business's website: what it sells and how its pages look. The rest (cart, checkout, orders) is shared. */
import type { Shop } from '../shop/sync';
import type { Html } from './html';
import type { MessageEntity } from './messages';

export type Variant = { id: number; /** "Small", or `Full Year / Full XL / Sheets`. */ title: string; options: string[]; priceCents: number };

export type Product = {
  handle: string;
  title: string;
  options: string[];
  variants: Variant[];
  /** The answers its order form collects, by name. Anything else a browser sends is dropped. */
  answers: string[];
  /** Answers it cannot be bought without. */
  required: string[];
  image: string | null;
};

export type PageInfo = { title: string; body: Html; cartCount: number; path: string };

export type Store = {
  name: string;
  shop: Shop;
  messages: MessageEntity;
  products: Product[];
  /** Something is delivered to an address the checkout asks for; otherwise the order form already asked where. */
  asksAddress: boolean;
  shippingMethod: string | null;
  logo: { src: string; width: number; height: number };
  /** A whole document: the site's own header and footer around `body`. */
  page: (page: PageInfo) => Html;
  home: () => Html;
  product: (product: Product) => Html;
  collection: (products: Product[], heading: string) => Html;
  contact: (sent: boolean, problem: string | null) => Html;
  privacy: () => Html;
  emptyCart: () => Html;
  notFound: () => Html;
};
