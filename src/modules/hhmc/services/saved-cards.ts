/**
 * Cards on file. The card is held by Authorize.net as a customer payment profile (CIM); a row
 * here has only what Authorize.net tells us about it (brand, last four digits, expiry, the name
 * and billing address the customer gave), whether the customer said it is a credit or debit card,
 * and Authorize.net's profile ids, which a later charge is made with. Never a card number, never
 * a security code. Rows from the Stripe days stay for the record and are never charged.
 *
 * - Everyone who can see a job sees one line: "Card on file: Visa •••• 4242".
 * - Managers (P.paymentMethodsRead) get the list under Data › Payment methods. The details are
 *   hidden until they press "Show payment details", and every such look is written to the
 *   activity log with who and when.
 */
import { and, desc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { logCardReveal } from '@/core/payments/payments';
import { customers } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import type { CardSummary } from '@/core/payments/provider';
import { MOCK_DECLINED_TOKEN } from '@/core/payments/mock-provider';
import { customerName } from '@/core/records/core-entities';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { paymentMethodEntity } from '../entities';
import { P } from '../permissions';
import { hhmcPaymentMethods } from '../schema';

export type SavedCard = typeof hhmcPaymentMethods.$inferSelect;

const BRANDS: Record<string, string> = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', discover: 'Discover', diners: 'Diners Club', jcb: 'JCB', unionpay: 'UnionPay' };

export function brandLabel(brand: string | null | undefined): string {
  const key = (brand ?? '').toLowerCase();
  return BRANDS[key] ?? (brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : 'Card');
}

/** "Visa •••• 4242": the only thing about a card that everyone on the job may see. */
export function cardLabel(card: { cardBrand: string | null; cardLast4: string | null }): string {
  return `${brandLabel(card.cardBrand)} •••• ${card.cardLast4 ?? '????'}`;
}

/** The card a "Charge remaining balance" would use: the one saved last (never an old Stripe card). */
export async function cardOnFile(s: Scope, customerId: string): Promise<SavedCard | null> {
  if (!isUuid(customerId)) return null;
  const [row] = await s.db
    .select()
    .from(hhmcPaymentMethods)
    .where(and(s.where(hhmcPaymentMethods), eq(hhmcPaymentMethods.customerId, customerId), ne(hhmcPaymentMethods.provider, 'stripe')))
    .orderBy(desc(hhmcPaymentMethods.isDefault), desc(hhmcPaymentMethods.createdAt))
    .limit(1);
  return row ?? null;
}

/** Just the label, for pages (customer, job, invoice). Null when there is no card on file. */
export async function cardOnFileLabel(ctx: BusinessContext, customerId: string): Promise<string | null> {
  return withScope(ctx, P.jobsRead, async (s) => {
    const card = await cardOnFile(s, customerId);
    return card ? cardLabel(card) : null;
  });
}

/** The stand-in "card" where no card processor is connected (local development, the demo site). */
export function mockCard(token: string | undefined): { provider: 'mock'; customerRef: string; paymentMethodRef: string; card: CardSummary } {
  return {
    provider: 'mock',
    customerRef: 'mock_customer',
    paymentMethodRef: token === MOCK_DECLINED_TOKEN ? MOCK_DECLINED_TOKEN : 'mock_card_4242',
    card: { brand: 'visa', last4: '4242', expMonth: 12, expYear: 2034, funding: 'credit', cardholderName: null, billingAddress: null },
  };
}

/**
 * Keeps the card just paid with as the customer's card on file. The same card saved again
 * replaces its earlier copy (archived, not deleted), so the list has one line per card.
 */
export async function saveCard(
  s: Scope,
  customerId: string,
  input: { provider: 'authorizenet' | 'mock'; customerRef: string; paymentMethodRef: string; card: CardSummary },
): Promise<SavedCard> {
  const { card } = input;
  const existing = await s.db
    .select()
    .from(hhmcPaymentMethods)
    .where(and(s.where(hhmcPaymentMethods, 'include'), eq(hhmcPaymentMethods.customerId, customerId)));
  const values = {
    cardholderName: card.cardholderName?.slice(0, 200) ?? null,
    billingLine1: card.billingAddress?.line1?.slice(0, 200) ?? null,
    billingLine2: card.billingAddress?.line2?.slice(0, 200) ?? null,
    billingCity: card.billingAddress?.city?.slice(0, 100) ?? null,
    billingState: card.billingAddress?.state?.slice(0, 100) ?? null,
    billingPostalCode: card.billingAddress?.postalCode?.slice(0, 20) ?? null,
    billingCountry: card.billingAddress?.country?.slice(0, 2) ?? null,
    cardBrand: card.brand.slice(0, 30),
    cardLast4: card.last4,
    expMonth: card.expMonth,
    expYear: card.expYear,
    funding: card.funding,
    isDefault: true,
  };
  const same = existing.find((row) => row.provider === input.provider && row.paymentRef === input.paymentMethodRef);
  for (const row of existing) {
    if (row === same || row.archivedAt) continue;
    const sameCard = row.cardBrand === values.cardBrand && row.cardLast4 === values.cardLast4 && row.expMonth === values.expMonth && row.expYear === values.expYear;
    if (sameCard) await archiveRecord(s, paymentMethodEntity, row.id);
    else if (row.isDefault) await updateRecord(s, paymentMethodEntity, row.id, { isDefault: false });
  }
  if (same && !same.archivedAt) return updateRecord(s, paymentMethodEntity, same.id, values);
  if (same) return same; // archived by a manager: left alone
  return createRecord(s, paymentMethodEntity, {
    customerId,
    provider: input.provider,
    customerRef: input.customerRef,
    paymentRef: input.paymentMethodRef,
    ...values,
  });
}

/** The Authorize.net customer profile this customer's cards are saved under, if there is one yet. */
export async function anetProfileFor(s: Scope, customerId: string): Promise<string | null> {
  const [known] = await s.db
    .select({ ref: hhmcPaymentMethods.customerRef })
    .from(hhmcPaymentMethods)
    .where(and(s.where(hhmcPaymentMethods, 'include'), eq(hhmcPaymentMethods.customerId, customerId), eq(hhmcPaymentMethods.provider, 'authorizenet'), isNotNull(hhmcPaymentMethods.customerRef)))
    .orderBy(desc(hhmcPaymentMethods.createdAt))
    .limit(1);
  return known?.ref ?? null;
}

/** Authorize.net's merchant customer id for a customer (20 characters at most): stable, not personal. */
export function merchantCustomerId(customer: Pick<typeof customers.$inferSelect, 'id'>): string {
  return `c${customer.id.replace(/-/g, '').slice(0, 19)}`;
}

// ---------------------------------------------------------------- managers: Data › Payment methods

export type CardListRow = { id: string; customerId: string; customer: string; label: string; savedAt: Date; isDefault: boolean };

/** The list, with nothing but the customer and "Visa •••• 4242". Managers only. */
export async function listSavedCards(ctx: BusinessContext): Promise<CardListRow[]> {
  if (ctx.link) throw new ForbiddenError(P.paymentMethodsRead);
  return withScope(ctx, P.paymentMethodsRead, async (s) => {
    const rows = await s.db.select().from(hhmcPaymentMethods).where(s.where(hhmcPaymentMethods)).orderBy(desc(hhmcPaymentMethods.createdAt)).limit(500);
    const ids = [...new Set(rows.map((r) => r.customerId))];
    const people = ids.length ? await s.db.select().from(customers).where(and(s.where(customers, 'include'), inArray(customers.id, ids))) : [];
    const names = new Map(people.map((c) => [c.id, customerName(c)]));
    return rows.map((r) => ({ id: r.id, customerId: r.customerId, customer: names.get(r.customerId) ?? 'Customer', label: cardLabel(r), savedAt: r.createdAt, isDefault: r.isDefault }));
  });
}

export type CardDetails = {
  cardholderName: string | null;
  billingAddress: string[];
  brand: string;
  last4: string;
  expiry: string;
  funding: string;
  processor: string;
  /** Authorize.net customer profile id (or the old Stripe customer id). */
  customerRef: string | null;
  /** Authorize.net payment profile id (or the old Stripe payment method id). */
  paymentRef: string | null;
};

/** "Show payment details": returns them and logs who looked, at what, and when. Managers only. */
export async function revealSavedCard(ctx: BusinessContext, id: string): Promise<CardDetails> {
  if (ctx.link) throw new ForbiddenError(P.paymentMethodsRead);
  return withScope(ctx, P.paymentMethodsRead, async (s) => {
    if (!isUuid(id)) throw new NotFoundError();
    const [row] = await s.db.select().from(hhmcPaymentMethods).where(and(s.where(hhmcPaymentMethods), eq(hhmcPaymentMethods.id, id))).limit(1);
    if (!row) throw new NotFoundError();
    const [customer] = await s.db.select().from(customers).where(and(s.where(customers, 'include'), eq(customers.id, row.customerId))).limit(1);
    await logCardReveal(s, { entityType: paymentMethodEntity.key, entityId: row.id, summary: `Viewed payment details of ${customer ? customerName(customer) : 'a customer'} (${cardLabel(row)})` });
    return {
      cardholderName: row.cardholderName,
      billingAddress: [row.billingLine1, row.billingLine2, [row.billingCity, row.billingState, row.billingPostalCode].filter(Boolean).join(', '), row.billingCountry].filter((line): line is string => Boolean(line)),
      brand: brandLabel(row.cardBrand),
      last4: row.cardLast4,
      expiry: `${String(row.expMonth).padStart(2, '0')}/${row.expYear}`,
      funding: row.funding === 'unknown' ? 'Not stated' : row.funding.charAt(0).toUpperCase() + row.funding.slice(1),
      processor: row.provider === 'authorizenet' ? 'Authorize.net' : row.provider === 'stripe' ? 'Stripe (no longer connected)' : 'Test card',
      customerRef: row.customerRef ?? row.stripeCustomerId,
      paymentRef: row.paymentRef ?? row.stripePaymentMethodId,
    };
  });
}
