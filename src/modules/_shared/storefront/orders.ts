/**
 * An order placed on the business's website becomes the same thing an order from Shopify becomes: a
 * row in the module's orders, its customer, and the work that follows (beds to deliver, packages to
 * expect), through the module's own applyOrder.
 *
 * Test mode only. The checkout takes no money; the order still counts as paid, because only paid orders
 * become work. The console shows it as a test payment.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import { NotFoundError, ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { customerEntity } from '@/core/records/core-entities';
import { createRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { check } from '../kit/services';
import { lockImports, type Shop } from '../shop/sync';
import type { ShopOrder } from '../shop/tables';
import { likeJsonb } from '../shop/text';
import type { ShopAddress } from '../shop/types';
import { cartTotal, type PricedLine } from './cart';
import { MAX_ORDERS_A_DAY, requireRoomToday } from './limits';

const FIRST_NUMBER = 1001;

const needed = (label: string, max = 100) => z.string().trim().min(1, `Enter ${label}.`).max(max, `${label.charAt(0).toUpperCase()}${label.slice(1)} is too long.`);
const maybe = (max = 120) => z.string().trim().max(max, 'That is too long.').transform((v) => v || null);
const phone = z.string().trim().max(30, 'Enter a phone number.').refine((v) => v.replace(/\D/g, '').length >= 10, 'Enter a phone number with its area code.');

const buyerSchema = z.object({
  checkoutId: z.uuid('Please start the checkout again.'),
  email: z.string().trim().toLowerCase().max(200).regex(/^[^\s@?&]+@[^\s@?&]+\.[^\s@?&]+$/, 'Enter a valid email.'),
  firstName: needed('a first name'),
  lastName: needed('a last name'),
  phone,
});
const addressSchema = z.object({ address1: needed('an address', 200), address2: maybe(), city: needed('a city'), province: needed('a state', 40), zip: z.string().trim().regex(/^\d{5}(-\d{4})?$/, 'Enter a ZIP code.') });

export type Buyer = z.infer<typeof buyerSchema> & { address: z.infer<typeof addressSchema> | null };

/** Checks what the visitor typed at the checkout. Throws a ValidationError in words for them. */
export function readBuyer(fields: Record<string, string>, asksAddress: boolean): Buyer {
  const buyer = check(buyerSchema, fields);
  return { ...buyer, address: asksAddress ? check(addressSchema, fields) : null };
}

async function customerFor(s: Scope, buyer: Buyer): Promise<string> {
  const [known] = await s.db.select({ id: customers.id }).from(customers).where(and(s.where(customers), sql`lower(${customers.email}) = ${buyer.email}`)).orderBy(customers.createdAt).limit(1);
  if (known) return known.id;
  return (await createRecord(s, customerEntity, { kind: 'person', firstName: buyer.firstName, lastName: buyer.lastName, email: buyer.email, phone: buyer.phone })).id;
}

/** W1001, W1002, …: never one of Shopify's numbers. */
async function nextNumber(s: Scope, shop: Shop): Promise<string> {
  const t = shop.orders.table;
  const [{ last }] = await s.db.select({ last: sql<number | null>`max(substring(${t.orderNumber} from 2)::int)` }).from(t).where(and(s.where(t, 'include'), sql`${t.orderNumber} ~ '^W[0-9]{1,8}$'`));
  return `W${Math.max(FIRST_NUMBER, (last ?? 0) + 1)}`;
}

const addressOf = (buyer: Buyer): ShopAddress | null =>
  buyer.address && { name: `${buyer.firstName} ${buyer.lastName}`, company: null, address1: buyer.address.address1, address2: buyer.address.address2, city: buyer.address.city, province: buyer.address.province, zip: buyer.address.zip, phone: buyer.phone };

/** Saves the order and its work, and gives back its id. Pressing "Place order" twice makes one order. */
export async function placeOrder(ctx: BusinessContext, shop: Shop, buyer: Buyer, lines: PricedLine[], shippingMethod: string | null, now: Date = new Date()): Promise<string> {
  if (ctx.environment !== 'sandbox') throw new ValidationError('This website only takes test orders for now.');
  if (!lines.length) throw new ValidationError('Your cart is empty.');
  return withScope(ctx, shop.permission, async (s) => {
    const t = shop.orders.table;
    await requireRoomToday(s, t, MAX_ORDERS_A_DAY);
    await lockImports(s, shop);
    // One checkout page and one cart: pressing the button again is the same order, a new cart is a new one.
    const contents = createHash('sha256').update(JSON.stringify(lines.map((l) => [l.variant.id, l.quantity, l.answers]))).digest('hex').slice(0, 16);
    const mark = `checkout:${buyer.checkoutId}:${contents}`;
    const [again] = await s.db.select({ id: t.id }).from(t).where(and(s.where(t, 'include'), sql`${t.tags} @> ${JSON.stringify([mark])}::jsonb`)).limit(1);
    if (again) return again.id;
    const order = await createRecord(s, shop.orders, {
      orderNumber: await nextNumber(s, shop),
      readFrom: 'website',
      placedAt: now,
      totalCents: cartTotal(lines),
      customerId: await customerFor(s, buyer),
      buyerName: `${buyer.firstName} ${buyer.lastName}`,
      buyerEmail: buyer.email,
      buyerPhone: buyer.phone,
      shipTo: likeJsonb(addressOf(buyer)),
      shippingMethod,
      tags: [mark],
      lines: likeJsonb(lines.map((l) => ({ lineId: null, title: l.product.title, variant: l.variant.title, quantity: l.quantity, currentQuantity: l.quantity, netCents: l.totalCents, properties: l.answers }))),
    });
    await shop.applyOrder(s, order);
    return order.id;
  });
}

/** The thank-you page's order. Its address is the order's random id, which only the buyer was given. */
export async function websiteOrder(ctx: BusinessContext, shop: Shop, id: string): Promise<ShopOrder> {
  const t = shop.orders.table;
  const [row] = isUuid(id) ? await withScope(ctx, shop.orders.readPermission, (s) => s.db.select().from(t).where(and(s.where(t), eq(t.id, id), eq(t.readFrom, 'website'))).limit(1)) : [];
  if (!row) throw new NotFoundError('That order was not found.');
  return row;
}

/** "Log in": a visitor's own order, by its number and the email it was placed with. */
export async function findWebsiteOrder(ctx: BusinessContext, shop: Shop, number: string, email: string): Promise<string | null> {
  const t = shop.orders.table;
  const asked = `W${number.replace(/\D/g, '').slice(0, 8)}`;
  const [row] = await withScope(ctx, shop.orders.readPermission, (s) => s.db.select({ id: t.id }).from(t).where(and(s.where(t), eq(t.readFrom, 'website'), eq(t.orderNumber, asked), isNotNull(t.buyerEmail), eq(t.buyerEmail, email.trim().toLowerCase()))).orderBy(desc(t.placedAt)).limit(1));
  return row?.id ?? null;
}
