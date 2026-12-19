/** cornellbeds.com's pages. The home page is the site's own (content/home.html); the others are rebuilt to look the same. */
import { contentFile } from '../../_shared/storefront/content';
import { html, usd, type Html } from '../../_shared/storefront/html';
import { icons } from '../../_shared/storefront/icons';
import type { PageInfo, Product } from '../../_shared/storefront/types';

const I = icons(1.1);
const CARDS = ['American Express', 'Apple Pay', 'Diners Club', 'Discover', 'Google Pay', 'JCB', 'Mastercard', 'Visa'];
const NAV = [{ href: '/', label: 'Rent Now' }, { href: '/pages/contact', label: 'Contact Us' }];

export function page({ title, body, cartCount, path }: PageInfo): Html {
  const nav = NAV.map((n) => html`<a href="${n.href}"${path === n.href ? html` aria-current="page"` : null}>${n.label}</a>`);
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<link rel="icon" href="/shop/cbb/logo.webp"><link rel="preload" href="/shop/fonts/assistant.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/shop/cbb/fonts.css"><link rel="stylesheet" href="/shop/shared/shop.css"><link rel="stylesheet" href="/shop/cbb/site.css">${path === '/' ? html`<link rel="stylesheet" href="/shop/cbb/home.css">` : null}</head>
<body><a class="sf-skip" href="#MainContent">Skip to content</a>
<header class="hd"><div class="hd-in pw">
  <details class="hd-menu"><summary aria-label="Menu">${I.menu}</summary><nav aria-label="Menu">${nav}<a href="/account">Log in</a></nav></details>
  <a class="hd-logo" href="/"><img src="/shop/cbb/logo.webp" alt="Cornell Bigger Beds" width="90" height="90"></a>
  <nav class="hd-nav" aria-label="Main">${nav}</nav>
  <div class="hd-icons"><details class="hd-search"><summary aria-label="Search">${I.search}</summary><form action="/search" role="search"><input type="search" name="q" placeholder="Search" aria-label="Search" maxlength="100"><button aria-label="Search">${I.search}</button></form></details><a class="hd-account" href="/account" aria-label="Log in">${I.person}</a><a href="/cart" aria-label="Cart">${I.satchel}${cartCount ? html`<b>${cartCount}</b>` : null}</a></div>
</div></header>
<main id="MainContent">${body}</main>
<footer class="ft"><div class="ft-news"><h2>Subscribe to our emails</h2><form method="post" action="/contact"><input type="hidden" name="form_type" value="customer"><input type="email" name="contact[email]" placeholder="Email" aria-label="Email" autocomplete="email" maxlength="200" required><button aria-label="Subscribe">${I.arrow}</button></form></div>
<div class="ft-end"><ul class="ft-cards" aria-label="Payment methods">${CARDS.map((name) => html`<li><img src="/shop/shared/pay/${name.toLowerCase().replace(/ /g, '-')}.svg" alt="${name}" width="38" height="24"></li>`)}</ul><p class="ft-small pw">© 2026, <a href="/">Cornell Bigger Beds</a><span aria-hidden="true"> · </span><a href="/policies/privacy-policy">Privacy policy</a></p></div></footer>
<script src="/shop/shared/shop.js" defer></script>${path === '/' ? html`<script src="/shop/cbb/home.js" defer></script>` : null}</body></html>`;
}

export const home = (): Html => contentFile('cbb', 'home');

const PICTURES = ['setup.gif', 'full-xl.jpg', 'room.jpg', 'velcro.jpg', 'cover.jpg', 'before.jpg', 'after.jpg', 'mid-size.jpg'];
const ALTS = ['The bed being set up', 'Full XL: 60% bigger', 'A Cornell Bigger Bed in a styled dorm room', 'Slats attach by velcro', 'Allergy-proof, waterproof cover', 'Before', 'After', 'Mid size: 33% bigger'];

export function product(p: Product): Html {
  const first = p.variants[0];
  const choices = p.options.map((label, at) => ({ label, values: [...new Set(p.variants.map((v) => v.options[at]))] }));
  return html`<section class="pd pw"><div><div class="pd-pics">${PICTURES.map((file, i) => html`<a href="/shop/cbb/${file}" target="_blank" rel="noopener"><img src="/shop/cbb/${file}" alt="${ALTS[i]}"${i ? html` loading="lazy"` : null}></a>`)}</div><div class="pd-slide"><button type="button" data-slide="-1" aria-label="Previous picture">‹</button><span data-slide-at>1/${PICTURES.length}</span><button type="button" data-slide="1" aria-label="Next picture">›</button></div></div>
<div class="pd-info"><p class="pd-vendor">Cornell Bigger Beds</p><h1>${p.title}</h1><p class="pd-price"><span data-price>${usd(first.priceCents)}</span> USD</p>
<form method="post" action="/cart/add" data-product="${JSON.stringify(p.variants.map((v) => ({ id: v.id, options: v.options, price: usd(v.priceCents) })))}"><input type="hidden" name="id" value="${first.id}">
${choices.map((c, at) => html`<fieldset><legend>${c.label}</legend><div class="pd-pills">${c.values.map((value) => html`<label class="pd-pill"><input type="radio" name="option${at}" value="${value}"${value === first.options[at] ? html` checked` : null}><span>${value}</span></label>`)}</div></fieldset>`)}
<div class="pd-qty"><label for="quantity">Quantity</label><span data-stepper><button type="button" data-step="-1" aria-label="Decrease quantity">−</button><input id="quantity" name="quantity" type="number" min="1" max="20" value="1"><button type="button" data-step="1" aria-label="Increase quantity">+</button></span></div>
<button class="pd-add">Add to cart</button><button class="pd-buy" name="checkout" value="1">Buy it now</button></form>
<div class="pd-text">${contentFile('cbb', 'description')}</div></div></section>`;
}

export const collection = (products: Product[], heading: string): Html => html`<section class="pw cl">${heading ? html`<h1 class="sf-h1">${heading}</h1>` : null}<p class="cl-count">${products.length} ${products.length === 1 ? 'product' : 'products'}</p><ul class="cl-grid">${products.map((p) => html`<li><a href="/products/${p.handle}"><img src="${p.image}" alt=""><span class="cl-name">${p.title}</span><span class="cl-price">From ${usd(Math.min(...p.variants.map((v) => v.priceCents)))} USD</span></a></li>`)}</ul></section>`;

export const contact = (sent: boolean, problem: string | null): Html => html`<section class="ct pw"><h1>Contact Us</h1><form method="post" action="/contact"><input type="hidden" name="form_type" value="contact">
${sent ? html`<p class="sf-note" role="status">Thanks for contacting us. We'll get back to you as soon as possible.</p>` : null}${problem ? html`<p class="sf-alert" role="alert">${problem}</p>` : null}
<div class="ct-row"><input name="contact[name]" placeholder="Name" aria-label="Name" autocomplete="name" maxlength="120"><input type="email" name="contact[email]" placeholder="Email *" aria-label="Email" autocomplete="email" maxlength="200" required></div><input type="tel" name="contact[phone]" placeholder="Phone number" aria-label="Phone number" autocomplete="tel" maxlength="40"><textarea name="contact[body]" placeholder="Comment" aria-label="Comment" maxlength="4000" rows="3" required></textarea><button class="sf-btn">Send</button></form></section>`;

export const privacy = (): Html => html`<section class="pl">${contentFile('cbb', 'privacy')}</section>`;

export const emptyCart = (): Html => html`<section class="em"><h1>Your cart is empty</h1><a class="sf-btn" href="/collections/all">Continue shopping</a><h2>Have an account?</h2><p><a href="/account">Log in</a> to check out faster.</p></section>`;

export const notFound = (): Html => html`<section class="em em-404"><p>404</p><h1>Page not found</h1><a class="sf-btn" href="/collections/all">Continue shopping</a></section>`;
