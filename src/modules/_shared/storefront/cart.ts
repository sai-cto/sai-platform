/**
 * The visitor's cart, in a cookie: which variants, how many, and the answers typed on the order
 * form. Never a price: prices come from the store's own list each time, so nobody can set their own.
 */
import { z } from 'zod';
import { ValidationError } from '@/core/errors';
import type { Product, Variant } from './types';

export const CART_COOKIE = 'shop_cart';
export const MAX_QUANTITY = 20;
const MAX_LINES = 10;
const MAX_ANSWER = 200;
/** Browsers drop cookies over 4 KB. */
const MAX_COOKIE = 3600;

const lineSchema = z.object({ v: z.number().int(), q: z.number().int().min(1).max(MAX_QUANTITY), a: z.record(z.string(), z.string().max(MAX_ANSWER)) });
export type CartLine = z.infer<typeof lineSchema>;
export type PricedLine = { product: Product; variant: Variant; quantity: number; answers: { key: string; value: string }[]; totalCents: number };

export const findVariant = (products: Product[], id: number): { product: Product; variant: Variant } | null => {
  for (const product of products) for (const variant of product.variants) if (variant.id === id) return { product, variant };
  return null;
};

/** Which variant a product page's form means: the choices themselves, since only a script keeps its hidden id up to date. */
export function chosenVariant(products: Product[], fields: Record<string, string>): number {
  const id = Number(fields.id);
  const product = findVariant(products, id)?.product;
  return product?.variants.find((v) => v.options.every((option, at) => fields[`option${at}`] === option))?.id ?? id;
}

export function readCart(cookie: string | undefined, products: Product[]): CartLine[] {
  if (!cookie) return [];
  try {
    const parsed = z.array(lineSchema).max(MAX_LINES).safeParse(JSON.parse(Buffer.from(cookie, 'base64url').toString('utf8')));
    return parsed.success ? parsed.data.filter((line) => findVariant(products, line.v)) : [];
  } catch {
    return [];
  }
}

export const writeCart = (cart: CartLine[]): string => (cart.length ? Buffer.from(JSON.stringify(cart), 'utf8').toString('base64url') : '');

const sameAnswers = (a: CartLine, b: CartLine): boolean => JSON.stringify(Object.entries(a.a).sort()) === JSON.stringify(Object.entries(b.a).sort());

/** The cart with one more line. The same thing with the same answers only counts up. */
export function addToCart(cart: CartLine[], products: Product[], id: unknown, quantity: unknown, given: unknown): CartLine[] {
  const found = findVariant(products, Number(id));
  if (!found) throw new ValidationError('This item is not available right now. Please contact us.');
  const typed = z.record(z.string(), z.unknown()).safeParse(given ?? {});
  const answers = Object.fromEntries(
    found.product.answers.flatMap((key): [string, string][] => {
      const value = typed.success && typeof typed.data[key] === 'string' ? (typed.data[key] as string).trim().slice(0, MAX_ANSWER) : '';
      return value ? [[key, value]] : [];
    }),
  );
  const missing = found.product.required.find((key) => !answers[key]);
  if (missing) throw new ValidationError(`Please fill in: ${missing}.`);
  const count = Math.max(1, Math.min(MAX_QUANTITY, Math.trunc(Number(quantity)) || 1));
  const line: CartLine = { v: found.variant.id, q: count, a: answers };
  const at = cart.findIndex((l) => l.v === line.v && sameAnswers(l, line));
  const next = at === -1 ? [...cart, line] : cart.map((l, i) => (i === at ? { ...l, q: Math.min(MAX_QUANTITY, l.q + count) } : l));
  if (next.length > MAX_LINES || writeCart(next).length > MAX_COOKIE) throw new ValidationError('Your cart is full. Please check out first.');
  return next;
}

/** A line's new quantity; 0 takes it out. */
export const changeLine = (cart: CartLine[], at: number, quantity: number): CartLine[] =>
  quantity <= 0 ? cart.filter((_, i) => i !== at) : cart.map((l, i) => (i === at ? { ...l, q: Math.min(MAX_QUANTITY, Math.trunc(quantity)) } : l));

export const priceCart = (cart: CartLine[], products: Product[]): PricedLine[] =>
  cart.flatMap((line) => {
    const found = findVariant(products, line.v);
    return found ? [{ ...found, quantity: line.q, answers: found.product.answers.flatMap((key) => (line.a[key] ? [{ key, value: line.a[key] }] : [])), totalCents: found.variant.priceCents * line.q }] : [];
  });

export const cartTotal = (lines: PricedLine[]): number => lines.reduce((sum, l) => sum + l.totalCents, 0);
export const cartCount = (cart: CartLine[]): number => cart.reduce((sum, l) => sum + l.q, 0);
