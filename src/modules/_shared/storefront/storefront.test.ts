import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { PRODUCTS as PACKAGES } from '../../brm/site/products';
import { PRODUCTS as BEDS } from '../../cbb/site/products';
import { addToCart, cartCount, cartTotal, changeLine, priceCart, readCart, writeCart } from './cart';
import { html, raw } from './html';
import { triesPerKey } from './limits';

const small = PACKAGES[0].variants[0].id;
const form = { 'Package size': 'Small — 12″', Carrier: 'UPS', 'Tracking number': '1Z999AA10123456784', 'Dorm / building': 'Balch Hall', 'Room number': '212', 'Waiver agreed': 'Yes' };

describe('the cart', () => {
  test('keeps what was typed, drops what was not asked, and never takes a price from the browser', () => {
    const cart = addToCart([], PACKAGES, small, 1, { ...form, price: '0.01', Extra: 'x'.repeat(5000) });
    expect(cart).toEqual([{ v: small, q: 1, a: form }]);
    expect(priceCart(readCart(writeCart(cart), PACKAGES), PACKAGES)).toMatchObject([{ totalCents: 800, quantity: 1 }]);
  });
  test('the same thing counts up, another package is another line', () => {
    const twice = addToCart(addToCart([], BEDS, BEDS[0].variants[0].id, 1, {}), BEDS, BEDS[0].variants[0].id, 2, undefined);
    expect([twice.length, cartCount(twice), cartTotal(priceCart(twice, BEDS))]).toEqual([1, 3, 118500]);
    const two = addToCart(addToCart([], PACKAGES, small, 1, form), PACKAGES, small, 1, { ...form, 'Room number': '300' });
    expect(two).toHaveLength(2);
    expect(changeLine(two, 0, 0)).toEqual([two[1]]);
    expect(changeLine(two, 1, 999)[1].q).toBe(20);
  });
  test('refuses things that are not for sale, missing answers and a cart too big for a cookie', () => {
    expect(() => addToCart([], PACKAGES, 1, 1, form)).toThrow('not available');
    expect(() => addToCart([], PACKAGES, PACKAGES[1].variants[0].id, 1, {})).toThrow('Tracking Number');
    const huge = Object.fromEntries(Object.keys(form).map((k) => [k, 'y'.repeat(200)]));
    expect(() => [1, 2, 3, 4, 5].reduce((cart, n) => addToCart(cart, PACKAGES, small, 1, { ...huge, Carrier: `${n}${'y'.repeat(190)}` }), [] as ReturnType<typeof addToCart>)).toThrow('full');
  });
  test('a broken or made-up cookie is an empty cart', () => {
    expect(readCart('not-a-cart', PACKAGES)).toEqual([]);
    expect(readCart(Buffer.from('[{"v":1,"q":1,"a":{}}]').toString('base64url'), PACKAGES)).toEqual([]);
    expect(readCart(Buffer.from(`[{"v":${small},"q":-4,"a":{}}]`).toString('base64url'), PACKAGES)).toEqual([]);
  });
});

test('nothing a visitor types becomes markup', () => {
  expect(html`<p title="${'"><script>'}">${'<b>&'}${raw('<i>ok</i>')}${[1, null, false, 'a']}</p>`.text).toBe('<p title="&quot;&gt;&lt;script&gt;">&lt;b&gt;&amp;<i>ok</i>1a</p>');
});

describe('the home pages sell what the checkout charges', () => {
  test('Cornell Bigger Beds', () => {
    const script = fs.readFileSync('public/shop/cbb/home.js', 'utf8');
    const listed = JSON.parse(/var variants = (\[[\s\S]*?\]);/.exec(script)![1]) as { id: number; title: string; price: number }[];
    expect(listed.map((v) => [v.id, v.title, v.price])).toEqual(BEDS[0].variants.map((v) => [v.id, v.title, v.priceCents]));
  });
  test('Big Red Mailroom', () => {
    const page = fs.readFileSync('src/modules/brm/site/content/home.html', 'utf8');
    const listed = [...page.matchAll(/value="(\w+)" data-variant="(\d+)"[^>]*data-price="\$(\d+)"/g)].map((m) => [Number(m[2]), m[1], Number(m[3]) * 100]);
    expect(listed).toEqual(PACKAGES[0].variants.map((v) => [v.id, v.title, v.priceCents]));
    for (const name of ['Package size', 'Carrier', 'Tracking number', 'Dorm / building', 'Room number', 'Waiver agreed']) expect(fs.readFileSync('public/shop/brm/home.js', 'utf8')).toContain(`'${name}'`);
  });
});

test('tries are counted per key and forgotten after a while', () => {
  const refuse = triesPerKey(2, 1000);
  expect([refuse('a', 0), refuse('a', 1), refuse('a', 2), refuse('b', 2), refuse('a', 1500)]).toEqual([false, false, true, false, false]);
});
