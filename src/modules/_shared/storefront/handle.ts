/**
 * Everything the websites answer. The paths and the answers of /cart/add.js, /cart, /checkout and
 * /contact are the ones the sites had before, so their own pages and scripts work unchanged.
 */
import { NotFoundError, ValidationError } from '@/core/errors';
import { rateLimiter } from '@/core/http/public-door';
import type { ShopSiteApp } from '@/core/modules/contract';
import type { BusinessContext } from '@/core/tenancy/context';
import { check, emailField, textField } from '../kit/services';
import { z } from 'zod';
import { CART_COOKIE, addToCart, cartCount, changeLine, chosenVariant, priceCart, readCart, writeCart, type CartLine } from './cart';
import type { Html } from './html';
import { triesPerKey } from './limits';
import { saveMessage } from './messages';
import { findWebsiteOrder, placeOrder, readBuyer, websiteOrder } from './orders';
import { accountPage, cartPage, checkoutPage, newCheckout, problemPage, searchPage, thanksForSigningUp, thanksPage } from './pages';
import type { Store } from './types';

const MAX_BODY = 32_000;
const CART_DAYS = 14;
const TEN_MINUTES = 600_000;
const BUSY = 'Too many tries. Please wait a few minutes and try again.';

/** The sites use no inline scripts and nothing from other addresses. */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const HEADERS = { 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Robots-Tag': 'noindex' };

type Call = { request: Request; ctx: BusinessContext; origin: string; cart: CartLine[] };

const cookieOf = (request: Request, name: string): string | undefined =>
  (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

const cartCookie = (cart: CartLine[], origin: string): string => `${CART_COOKIE}=${writeCart(cart)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${cart.length ? CART_DAYS * 86_400 : 0}${origin.startsWith('https:') ? '; Secure' : ''}`;

const document = (page: Html, status = 200): Response => new Response(page.text, { status, headers: { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' } });
const json = (value: unknown, status = 200, cookie?: string): Response => new Response(JSON.stringify(value), { status, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
const go = (location: string, cookie?: string): Response => new Response(null, { status: 303, headers: { ...HEADERS, Location: location, ...(cookie ? { 'Set-Cookie': cookie } : {}) } });

/** The request's text, given up on as soon as it is too long. */
async function bodyText(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = (await reader?.read()) ?? { done: true, value: undefined };
    if (done || !value) return Buffer.concat(parts).toString('utf8');
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader?.cancel();
      throw new ValidationError('That is too long.');
    }
    parts.push(value);
  }
}
const formOf = async (request: Request): Promise<Record<string, string>> => Object.fromEntries(new URLSearchParams(await bodyText(request)));

/** "properties[Tracking Number]" → { 'Tracking Number': … } */
const inside = (fields: Record<string, string>, name: string): Record<string, string> =>
  Object.fromEntries(Object.entries(fields).flatMap(([key, value]) => (key.startsWith(`${name}[`) && key.endsWith(']') ? [[key.slice(name.length + 1, -1), value]] : [])));

const words = (error: unknown): string => {
  if (error instanceof ValidationError) return error.message;
  throw error;
};

const messageSchema = z.object({ name: textField('The name', 120), email: emailField.refine((v): v is string => Boolean(v), 'Enter your email.'), phone: textField('The phone number', 40), body: textField('The comment', 4000) });

const addSchema = z.union([z.object({ items: z.array(z.object({ id: z.number(), quantity: z.number().optional(), properties: z.unknown().optional() })).min(1).max(5) }), z.object({ id: z.number(), quantity: z.number().optional(), properties: z.unknown().optional() })]);

export function storefront(store: Store): ShopSiteApp {
  const tooManyOrders = rateLimiter(20, TEN_MINUTES);
  const tooManyMessages = rateLimiter(6, TEN_MINUTES);
  const tooManyLookups = rateLimiter(15, TEN_MINUTES);
  // Order numbers are easy to guess, so nobody gets to try many of them with one person's email.
  const tooManyForEmail = triesPerKey(5, 6 * TEN_MINUTES);
  const page = (call: Call, title: string, body: Html, status = 200) => document(store.page({ title, body, cartCount: cartCount(call.cart), path: new URL(call.request.url).pathname }), status);
  const missing = (call: Call) => page(call, `404 Not Found – ${store.name}`, store.notFound(), 404);
  const titled = (title: string) => `${title} – ${store.name}`;

  const contact = (call: Call, sent: boolean, problem: string | null, status = 200) => page(call, titled('Contact'), store.contact(sent, problem), status);

  async function show(call: Call, path: string[]): Promise<Response> {
    const [area = '', name = '', ...rest] = path;
    const query = new URL(call.request.url).searchParams;
    if (rest.length) return missing(call);
    if (!area) return page(call, store.name, store.home());
    if (area === 'products') {
      const product = store.products.find((p) => p.handle === name);
      return product ? page(call, titled(product.title), store.product(product)) : missing(call);
    }
    if (area === 'orders' && name) return page(call, titled('Order'), thanksPage(await websiteOrder(call.ctx, store.shop, name)));
    switch (path.join('/')) {
      case 'collections/all': return page(call, titled('Products'), store.collection(store.products, 'Products'));
      case 'pages/contact': return query.get('sent') === 'emails' ? page(call, titled('Subscribe'), thanksForSigningUp()) : contact(call, query.get('sent') === '1', null);
      case 'policies/privacy-policy': return page(call, titled('Privacy policy'), store.privacy());
      case 'cart': return page(call, titled('Your Shopping Cart'), call.cart.length ? cartPage(priceCart(call.cart, store.products), writeCart(call.cart)) : store.emptyCart());
      case 'checkout': return call.cart.length ? document(checkoutPage(store, priceCart(call.cart, store.products), newCheckout(), null)) : go('/cart');
      case 'account': return page(call, titled('Find your order'), accountPage({}, null));
      case 'search': return page(call, titled('Search'), searchPage(store, (query.get('q') ?? '').slice(0, 100)));
      case 'robots.txt': return new Response('User-agent: *\nDisallow: /\n', { headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });
      default: return missing(call);
    }
  }

  async function addFromScript(call: Call): Promise<Response> {
    try {
      const asked = addSchema.safeParse(JSON.parse(await bodyText(call.request)));
      if (!asked.success) throw new ValidationError('Could not add to cart. Please try again.');
      const items = 'items' in asked.data ? asked.data.items : [asked.data];
      const cart = items.reduce((all, item) => addToCart(all, store.products, item.id, item.quantity, item.properties), call.cart);
      return json({ items: items.map((i) => ({ id: i.id })) }, 200, cartCookie(cart, call.origin));
    } catch (error) {
      const description = error instanceof SyntaxError ? 'Could not add to cart. Please try again.' : words(error);
      return json({ status: 422, message: 'Cart Error', description }, 422);
    }
  }

  async function addFromForm(call: Call): Promise<Response> {
    const fields = await formOf(call.request);
    try {
      const cart = addToCart(call.cart, store.products, chosenVariant(store.products, fields), fields.quantity, inside(fields, 'properties'));
      return go(fields.checkout ? '/checkout' : '/cart', cartCookie(cart, call.origin));
    } catch (error) {
      return page(call, titled('Cart'), problemPage('That could not be added', words(error)), 422);
    }
  }

  async function checkOut(call: Call): Promise<Response> {
    const fields = await formOf(call.request);
    const lines = priceCart(call.cart, store.products);
    if (!lines.length) return go('/cart');
    try {
      if (tooManyOrders(call.request)) throw new ValidationError(BUSY);
      const id = await placeOrder(call.ctx, store.shop, readBuyer(fields, store.asksAddress), lines, store.shippingMethod);
      return go(`/orders/${id}`, cartCookie([], call.origin));
    } catch (error) {
      return document(checkoutPage(store, lines, { ...newCheckout(), ...fields }, words(error)), 422);
    }
  }

  async function write(call: Call): Promise<Response> {
    const fields = await formOf(call.request);
    const kind = fields.form_type === 'customer' ? 'subscriber' : 'question';
    try {
      if (tooManyMessages(call.request)) throw new ValidationError(BUSY);
      const message = check(messageSchema, { name: '', phone: '', body: '', ...inside(fields, 'contact') });
      if (kind === 'question' && !message.body) throw new ValidationError('Write your question first.');
      await saveMessage(call.ctx, store.messages, kind === 'subscriber' ? { kind, email: message.email.toLowerCase(), name: null, phone: null, body: null } : { kind, ...message });
      return go(`/pages/contact?sent=${kind === 'subscriber' ? 'emails' : '1'}`);
    } catch (error) {
      return contact(call, false, words(error), 422);
    }
  }

  async function lookUp(call: Call): Promise<Response> {
    const fields = await formOf(call.request);
    const refused = tooManyLookups(call.request) || tooManyForEmail((fields.email ?? '').trim().toLowerCase());
    const id = refused ? null : await findWebsiteOrder(call.ctx, store.shop, fields.number ?? '', fields.email ?? '');
    return id ? go(`/orders/${id}`) : page(call, titled('Find your order'), accountPage(fields, refused ? 'Too many tries. Please wait an hour and try again.' : 'We could not find that order. Check the email and the order number.'), refused ? 429 : 404);
  }

  async function act(call: Call, path: string): Promise<Response> {
    // Only the site's own pages may send forms here.
    const from = call.request.headers.get('origin');
    if (from && from !== call.origin) return json({ status: 403, description: 'Not allowed.' }, 403);
    switch (path) {
      case 'cart/add.js': return addFromScript(call);
      case 'cart/add': return addFromForm(call);
      case 'cart/change': {
        const fields = await formOf(call.request);
        // From a page opened before the cart changed: show the cart as it is now, change nothing.
        const cart = fields.cart === writeCart(call.cart) ? changeLine(call.cart, Number(fields.line), Number(fields.quantity) || 0) : call.cart;
        return go('/cart', cartCookie(cart, call.origin));
      }
      case 'checkout': return checkOut(call);
      case 'contact': return write(call);
      case 'account': return lookUp(call);
      default: return missing(call);
    }
  }

  return {
    async handle(request, path, { ctx, origin }) {
      const call: Call = { request, ctx, origin, cart: readCart(cookieOf(request, CART_COOKIE), store.products) };
      try {
        return request.method === 'POST' ? await act(call, path.join('/')) : await show(call, path);
      } catch (error) {
        if (error instanceof NotFoundError) return missing(call);
        if (error instanceof ValidationError) return page(call, store.name, store.notFound(), 400);
        throw error;
      }
    },
  };
}
