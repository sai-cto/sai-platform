/** bigredmailroom.com's pages. The home page is the site's own (content/home.html); the others are rebuilt to look the same. */
import { contentFile } from '../../_shared/storefront/content';
import { html, usd, type Html } from '../../_shared/storefront/html';
import { icons } from '../../_shared/storefront/icons';
import type { PageInfo, Product } from '../../_shared/storefront/types';
import { PRODUCTS } from './products';

const I = icons(1.7);
const NAV = [{ href: '/', label: 'Home' }, { href: '/pages/contact', label: 'Contact' }];

export function page({ title, body, cartCount, path }: PageInfo): Html {
  const nav = NAV.map((n) => html`<a href="${n.href}"${path === n.href ? html` aria-current="page"` : null}>${n.label}</a>`);
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<link rel="icon" href="/shop/brm/brm-logo.png"><link rel="stylesheet" href="/shop/brm/fonts.css"><link rel="stylesheet" href="/shop/shared/shop.css"><link rel="stylesheet" href="/shop/brm/site.css">${path === '/' ? html`<link rel="stylesheet" href="/shop/brm/home.css">` : null}</head>
<body><a class="sf-skip" href="#MainContent">Skip to content</a>
<header class="hd"><div class="hd-left"><details class="hd-menu"><summary aria-label="Menu">${I.menuShort}</summary><nav aria-label="Menu">${nav}</nav></details><a class="hd-logo" href="/"><img src="/shop/brm/brm-logo.png" alt="Big Red Mailroom" width="65" height="56"></a><nav class="hd-nav" aria-label="Main">${nav}</nav></div>
<details class="hd-search"><summary aria-label="Search">${I.search}</summary><form action="/search" role="search"><input type="search" name="q" placeholder="Search" aria-label="Search" maxlength="100"></form></details><a class="hd-icon" href="/account" aria-label="Find your order">${I.person}</a><a class="hd-icon" href="/cart" aria-label="Cart">${I.bag}${cartCount ? html`<b>${cartCount}</b>` : null}</a></header>
<main id="MainContent">${body}</main>
<footer class="ft"><span>© 2026 <a href="/">Big Red Mailroom</a></span><a href="/policies/privacy-policy">Terms and Policies</a></footer>
<script src="/shop/shared/shop.js" defer></script>${path === '/' ? html`<script src="/shop/brm/home.js" defer></script>` : null}</body></html>`;
}

export const home = (): Html => contentFile('brm', 'home');

const cards = (products: Product[]): Html => html`<ul class="cards">${products.map((p) => html`<li><a href="/products/${p.handle}"><span class="card-box">${p.title}</span><span class="card-name">${p.title}</span><span class="card-price">${usd(p.variants[0].priceCents)}</span></a></li>`)}</ul>`;
/** The full service comes first in the old site's lists. */
const listed = (products: Product[]): Product[] => [...products].reverse();
const more = (title: string, without?: string): Html => html`<section class="more"><h3>${title}</h3>${cards(listed(PRODUCTS.filter((p) => p.handle !== without)))}</section>`;

export function product(p: Product): Html {
  const first = p.variants[0];
  const choices = p.options.map((label, at) => ({ label, values: [...new Set(p.variants.map((v) => v.options[at]))] }));
  return html`<section class="pd"><h1>${p.title}</h1><p class="pd-price" data-price>${usd(first.priceCents)}</p><hr>
<form method="post" action="/cart/add" data-product="${JSON.stringify(p.variants.map((v) => ({ id: v.id, options: v.options, price: usd(v.priceCents) })))}"><input type="hidden" name="id" value="${first.id}">
${choices.map((c, at) => html`<fieldset><legend>${c.label}</legend><div class="pd-sizes">${c.values.map((value) => html`<label><input type="radio" name="option${at}" value="${value}"${value === first.options[at] ? html` checked` : null}><span>${value}</span></label>`)}</div></fieldset>`)}
<label class="pd-track">Carrier tracking number <i>*</i><input name="properties[Tracking Number]" required maxlength="120" autocomplete="off" placeholder="e.g. 1Z999AA10123456784"></label><p class="pd-help">Enter the tracking number for the package you are shipping to our office.</p>
<label class="pd-agree"><input type="checkbox" name="properties[Agreed to ship to office]" value="Yes" required><span>I confirm I will ship my package to 409 College Ave, Ithaca, NY, 14850, and I have entered the correct tracking number.</span></label>
<div class="pd-buttons"><span class="pd-qty" data-stepper><button type="button" data-step="-1" aria-label="Decrease quantity">−</button><input name="quantity" type="number" min="1" max="20" value="1" aria-label="Quantity"><button type="button" data-step="1" aria-label="Increase quantity">+</button></span><button class="sf-btn">${I.bag}Add to cart</button></div><button class="sf-btn pd-now" name="checkout" value="1">Buy it now</button></form>
${/full-service/.test(p.handle) ? html`<p class="pd-text">Tired of waiting a week for RPCC to process your package? Sick of waiting in a long line to collect your mail? Big Red Mailroom streamlines the whole process. Ship your package to us directly, and we will schedule a same-day delivery window and bring your package to your room for you, without any of the hassle.</p>` : null}</section>${more('You may also like', p.handle)}`;
}

export const collection = (products: Product[], heading: string): Html => html`<section class="cl">${heading ? html`<h1>${heading}</h1>` : null}<p class="cl-count">${products.length} ${products.length === 1 ? 'item' : 'items'}</p>${cards(listed(products))}</section>`;

export const contact = (sent: boolean, problem: string | null): Html => html`<section class="ct"><h1>Contact</h1><form method="post" action="/contact"><input type="hidden" name="form_type" value="contact">
${sent ? html`<p class="sf-note" role="status">Thanks for contacting us. We'll get back to you as soon as possible.</p>` : null}${problem ? html`<p class="sf-alert" role="alert">${problem}</p>` : null}
<div class="ct-row"><input name="contact[name]" placeholder="Name" aria-label="Name" autocomplete="name" maxlength="120"><input type="email" name="contact[email]" placeholder="Email" aria-label="Email" autocomplete="email" maxlength="200" required></div><input type="tel" name="contact[phone]" placeholder="Phone" aria-label="Phone" autocomplete="tel" maxlength="40"><textarea name="contact[body]" placeholder="Comment" aria-label="Comment" maxlength="4000" required></textarea><button class="sf-btn">Submit</button></form></section>`;

export const privacy = (): Html => html`<section class="pl">${contentFile('brm', 'privacy')}</section>`;

export const emptyCart = (): Html => html`<section class="em"><h1>Your cart is empty</h1><p>Have an account? <a href="/account">Log in</a> to check out faster.</p><a class="sf-btn" href="/collections/all">Continue shopping</a></section>${more('You may also like')}`;

export const notFound = (): Html => html`<section class="em"><h1>Page not found</h1><p>The link may be incorrect, or the page has been removed.</p><a class="sf-btn" href="/collections/all">Continue shopping</a></section>${more('Discover something new')}`;
