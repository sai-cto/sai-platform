/** The pages both websites share: cart, checkout, thank you, find my order, search. Styles: public/shop/shared/shop.css. */
import { formatPhone } from '@/ui/format';
import type { ShopOrder } from '../shop/tables';
import type { CartLine, PricedLine } from './cart';
import { MAX_QUANTITY, cartTotal } from './cart';
import { html, raw, usd, type Html } from './html';
import type { Store } from './types';

const answersOf = (answers: { key: string; value: string }[]): Html => html`${answers.map((a) => html`<span class="sf-answer">${a.key}: ${a.value}</span>`)}`;

const picture = (image: string | null): Html => (image ? html`<img class="sf-pic" src="${image}" alt="" width="100" height="100">` : html`<span class="sf-pic" aria-hidden="true"></span>`);

const alert = (problem: string | null): Html => (problem ? html`<p class="sf-alert" role="alert">${problem}</p>` : html``);

/** `cart`: the cart these buttons belong to, so an old page cannot change the wrong line. */
export function cartPage(lines: PricedLine[], cart: string): Html {
  return html`<section class="sf-wrap sf-cart">
  <div class="sf-carthead"><h1 class="sf-h1">Your cart</h1><a class="sf-link" href="/collections/all">Continue shopping</a></div>
  <ul class="sf-lines">${lines.map((l, at) => html`<li class="sf-line">
    ${picture(l.product.image)}
    <div class="sf-what"><a class="sf-name" href="/products/${l.product.handle}">${l.product.title}</a><span class="sf-answer">${usd(l.variant.priceCents)}</span><span class="sf-answer">${l.variant.title}</span>${answersOf(l.answers)}</div>
    <form class="sf-qty" method="post" action="/cart/change"><input type="hidden" name="cart" value="${cart}"><input type="hidden" name="line" value="${at}">
      <button name="quantity" value="${l.quantity - 1}" aria-label="One less of ${l.product.title}">−</button><span aria-label="Quantity">${l.quantity}</span><button name="quantity" value="${l.quantity + 1}" aria-label="One more of ${l.product.title}"${l.quantity >= MAX_QUANTITY ? raw(' disabled') : ''}>+</button>
      <button class="sf-remove" name="quantity" value="0">Remove</button></form>
    <span class="sf-price">${usd(l.totalCents)}</span></li>`)}</ul>
  <div class="sf-total"><p><span>Estimated total</span> <strong>${usd(cartTotal(lines))} USD</strong></p><p class="sf-small">Taxes, discounts and shipping calculated at checkout.</p><a class="sf-btn" href="/checkout">Check out</a></div>
</section>`;
}

type Fields = Record<string, string>;

const field = (fields: Fields, name: string, label: string, attributes: string): Html => html`<label class="ck-field"><span>${label}</span><input name="${name}" value="${fields[name] ?? ''}" maxlength="200" ${raw(attributes)}></label>`;

/** A whole document of its own, like every store's checkout: only the logo, the form and the order. */
export function checkoutPage(store: Store, lines: PricedLine[], fields: Fields, problem: string | null): Html {
  const total = usd(cartTotal(lines));
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Checkout – ${store.name}</title><link rel="stylesheet" href="/shop/shared/shop.css"></head>
<body class="ck"><header class="ck-head"><a href="/"><img src="${store.logo.src}" width="${store.logo.width}" height="${store.logo.height}" alt="${store.name}"></a><a class="ck-cart" href="/cart">Cart</a></header>
<main class="ck-main">
<form class="ck-form" method="post" action="/checkout">
  <p class="ck-test"><strong>Test checkout.</strong> No payment is taken and nothing will be delivered.</p>
  ${alert(problem)}
  <input type="hidden" name="checkoutId" value="${fields.checkoutId ?? ''}">
  <h2>Contact</h2>
  ${field(fields, 'email', 'Email', 'type="email" autocomplete="email" required')}
  <h2>${store.asksAddress ? 'Delivery' : 'Your details'}</h2>
  <div class="ck-row">${field(fields, 'firstName', 'First name', 'autocomplete="given-name" required')}${field(fields, 'lastName', 'Last name', 'autocomplete="family-name" required')}</div>
  ${store.asksAddress ? html`${field(fields, 'address1', 'Address', 'autocomplete="address-line1" required')}${field(fields, 'address2', 'Apartment, suite, etc. (optional)', 'autocomplete="address-line2"')}<div class="ck-row">${field(fields, 'city', 'City', 'autocomplete="address-level2" required')}${field(fields, 'province', 'State', 'autocomplete="address-level1" required')}${field(fields, 'zip', 'ZIP code', 'autocomplete="postal-code" inputmode="numeric" required')}</div>` : null}
  ${field(fields, 'phone', 'Phone', 'type="tel" autocomplete="tel" required')}
  ${store.shippingMethod ? html`<h2>Shipping method</h2><p class="ck-box"><span>${store.shippingMethod}</span><strong>FREE</strong></p>` : null}
  <h2>Payment</h2>
  <p class="ck-box"><span>Test payment, no card needed</span></p>
  <button class="ck-pay">Place order</button>
  <p class="ck-foot"><a href="/policies/privacy-policy">Privacy policy</a></p>
</form>
<aside class="ck-side" aria-label="Order summary"><ul>${lines.map((l) => html`<li><span class="ck-pic">${picture(l.product.image)}<b>${l.quantity}</b></span><span class="sf-what"><strong>${l.product.title}</strong><span class="sf-answer">${l.variant.title}</span>${answersOf(l.answers)}</span><span>${usd(l.totalCents)}</span></li>`)}</ul>
  <dl><div><dt>Subtotal</dt><dd>${total}</dd></div>${store.asksAddress ? html`<div><dt>Shipping</dt><dd>FREE</dd></div>` : null}<div class="ck-sum"><dt>Total</dt><dd><small>USD</small> ${total}</dd></div></dl></aside>
</main></body></html>`;
}

/** A fresh checkout's hidden id: what makes pressing the button twice one order. */
export const newCheckout = (): Fields => ({ checkoutId: crypto.randomUUID() });

export function thanksPage(order: ShopOrder): Html {
  const to = order.shipTo;
  return html`<section class="sf-wrap sf-narrow"><p class="sf-small">Order #${order.orderNumber}</p><h1 class="sf-h1">Thank you, ${order.buyerName?.split(' ')[0] ?? ''}!</h1>
  <p class="sf-note" role="status">Your test order is confirmed. No payment was taken. Keep the order number to find it again.</p>
  <ul class="sf-lines">${order.lines.map((l) => html`<li class="sf-line"><div class="sf-what"><span class="sf-name">${l.title}${l.quantity > 1 ? ` × ${l.quantity}` : ''}</span><span class="sf-answer">${l.variant}</span>${answersOf(l.properties)}</div><span class="sf-price">${usd(l.netCents)}</span></li>`)}</ul>
  <p class="sf-sum"><span>Total</span> <strong>${usd(order.totalCents)} USD</strong></p>
  <dl class="sf-facts"><div><dt>Contact</dt><dd>${order.buyerName}<br>${order.buyerEmail}<br>${order.buyerPhone ? formatPhone(order.buyerPhone) : ''}</dd></div>${to ? html`<div><dt>Delivery address</dt><dd>${to.address1}${to.address2 ? html`<br>${to.address2}` : null}<br>${to.city}, ${to.province} ${to.zip}</dd></div>` : null}</dl>
  <a class="sf-btn" href="/">Continue shopping</a></section>`;
}

export const problemPage = (title: string, problem: string): Html => html`<section class="sf-wrap sf-narrow"><h1 class="sf-h1">${title}</h1>${alert(problem)}<a class="sf-btn" href="/cart">Go to your cart</a></section>`;

export const thanksForSigningUp = (): Html => html`<section class="sf-wrap sf-narrow"><h1 class="sf-h1">Thanks for subscribing</h1><a class="sf-btn" href="/">Continue shopping</a></section>`;

export const accountPage = (fields: Fields, problem: string | null): Html => html`<section class="sf-wrap sf-narrow"><h1 class="sf-h1">Find your order</h1><p>Enter the email you ordered with and your order number.</p>${alert(problem)}
  <form method="post" action="/account" class="sf-form"><label>Email<input type="email" name="email" autocomplete="email" maxlength="200" required value="${fields.email ?? ''}"></label><label>Order number<input name="number" maxlength="20" required placeholder="W1001" value="${fields.number ?? ''}"></label><button class="sf-btn">Find my order</button></form></section>`;

export const searchPage = (store: Store, query: string): Html => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? store.products.filter((p) => words.every((w) => `${p.title} ${p.variants.map((v) => v.title).join(' ')}`.toLowerCase().includes(w))) : [];
  return html`<section class="sf-wrap"><h1 class="sf-h1">Search results</h1><form class="sf-form sf-search" action="/search"><label>Search<input type="search" name="q" maxlength="100" value="${query}"></label><button class="sf-btn">Search</button></form>${query && !found.length ? html`<p>No results found for “${query}”. Check the spelling or use a different word.</p>` : null}</section>${found.length ? store.collection(found, '') : null}`;
};

export type { CartLine };
