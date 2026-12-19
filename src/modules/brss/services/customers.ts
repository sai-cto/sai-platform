/** Customers: the person (a core customer row of this business) plus BRSS's own details. */
import { and, asc, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { withScope, type Scope } from '@/core/db/scope';
import { customers } from '@/core/db/schema/tenant';
import { NotFoundError, ValidationError } from '@/core/errors';
import { customerEntity } from '@/core/records/core-entities';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { AFFILIATIONS, COLLEGES, REFERRERS } from '../constants';
import { customerProfileEntity } from '../entities';
import { P } from '../permissions';
import { brssArticles, brssCustomerProfiles, brssOrders } from '../schema';
import { PAGE_SIZE, blankToNull, isUuid, likePattern, optionalOneOf } from './common';

export type CustomerFilters = { q?: string; page?: number; limit?: number };

export async function queryCustomers(s: Scope, f: CustomerFilters) {
  const conditions: (SQL | undefined)[] = [s.where(customers)];
  const term = f.q?.trim();
  if (term) {
    const pattern = likePattern(term);
    const digits = term.replace(/\D/g, '');
    conditions.push(or(ilike(sql`${customers.firstName} || ' ' || ${customers.lastName}`, pattern), ilike(customers.email, pattern), ilike(brssCustomerProfiles.netId, pattern), digits.length >= 4 ? ilike(sql`regexp_replace(coalesce(${customers.phone}, ''), '\\D', '', 'g')`, `%${digits}%`) : undefined));
  }
  const where = and(...conditions);
  const limit = f.limit ?? PAGE_SIZE;
  const rows = await s.db
    .select({ customer: customers, profile: brssCustomerProfiles, orders: sql<number>`(select count(*)::int from ${brssOrders} o where o.customer_id = ${customers.id} and o.archived_at is null and not o.awaiting_payment)` })
    .from(customers)
    .leftJoin(brssCustomerProfiles, and(eq(brssCustomerProfiles.customerId, customers.id), sql`${brssCustomerProfiles.archivedAt} is null`))
    .where(where)
    .orderBy(asc(customers.lastName), asc(customers.firstName), asc(customers.id))
    .limit(limit)
    .offset(((f.page ?? 1) - 1) * limit);
  const [count] = await s.db.select({ n: sql<number>`count(*)::int` }).from(customers).leftJoin(brssCustomerProfiles, and(eq(brssCustomerProfiles.customerId, customers.id), sql`${brssCustomerProfiles.archivedAt} is null`)).where(where);
  return { rows, total: count?.n ?? 0 };
}

export function listCustomers(ctx: BusinessContext, f: CustomerFilters) {
  return withScope(ctx, P.ordersRead, (s) => queryCustomers(s, f));
}

export function getCustomer(ctx: BusinessContext, id: string) {
  return withScope(ctx, P.ordersRead, async (s) => {
    if (!isUuid(id)) throw new NotFoundError();
    const [customer] = await s.db.select().from(customers).where(and(s.where(customers), eq(customers.id, id))).limit(1);
    if (!customer) throw new NotFoundError();
    const [profile] = await s.db.select().from(brssCustomerProfiles).where(and(s.where(brssCustomerProfiles), eq(brssCustomerProfiles.customerId, id))).limit(1);
    const orders = await s.db.select().from(brssOrders).where(and(s.where(brssOrders), eq(brssOrders.customerId, id), eq(brssOrders.awaitingPayment, false))).orderBy(desc(brssOrders.orderDate)).limit(200);
    const items = await s.db.select().from(brssArticles).where(and(s.where(brssArticles), eq(brssArticles.customerId, id))).orderBy(desc(brssArticles.articleNumber)).limit(300);
    return { customer, profile: profile ?? null, orders, items };
  });
}

export type CustomerForm = { firstName?: string; lastName?: string; email?: string; phone?: string; netId?: string; classYear?: string; major?: string; college?: string; affiliation?: string; referrer?: string; smsMarketingOptIn?: boolean; notes?: string };

function parse(raw: CustomerForm) {
  const firstName = blankToNull(raw.firstName, 80);
  const lastName = blankToNull(raw.lastName, 80);
  if (!firstName || !lastName) throw new ValidationError('Enter the first and last name.');
  const email = blankToNull(raw.email, 200)?.toLowerCase() ?? null;
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ValidationError('That email address does not look right.');
  const classYear = blankToNull(raw.classYear, 10);
  if (classYear && !/^(\d{4}|N\/A)$/.test(classYear)) throw new ValidationError('Class year is a year like 2028, or N/A.');
  return {
    person: { firstName, lastName, email, phone: blankToNull(raw.phone, 40), notes: blankToNull(raw.notes, 2000) },
    profile: { netId: blankToNull(raw.netId, 40)?.toLowerCase() ?? null, classYear, major: blankToNull(raw.major, 120), college: optionalOneOf(raw.college, COLLEGES, 'a college'), affiliation: optionalOneOf(raw.affiliation, AFFILIATIONS, 'an affiliation'), referrer: optionalOneOf(raw.referrer, REFERRERS, 'how they found us') },
  };
}

/** SMS marketing is opt-in only: the date, source and phone are stamped when the answer changes. */
function smsFields(before: { smsMarketingOptIn: boolean } | null, optIn: boolean, phone: string | null) {
  if (before && before.smsMarketingOptIn === optIn) return {};
  return { smsMarketingOptIn: optIn, smsConsentAt: new Date(), smsConsentSource: optIn ? 'Staff app: opted in (customer asked)' : 'Staff app: opted out', smsConsentPhone: optIn ? phone : null };
}

export function createCustomer(ctx: BusinessContext, raw: CustomerForm) {
  return withScope(ctx, P.customersManage, async (s) => {
    const { person, profile } = parse(raw);
    if (person.email) {
      const [same] = await s.db.select({ id: customers.id }).from(customers).where(and(s.where(customers), eq(sql`lower(${customers.email})`, person.email))).limit(1);
      if (same) throw new ValidationError('A customer with that email already exists. Search for them instead.');
    }
    const customer = await createRecord(s, customerEntity, { kind: 'person', ...person });
    await createRecord(s, customerProfileEntity, { customerId: customer.id, ...profile, ...smsFields(null, !!raw.smsMarketingOptIn, person.phone) });
    return customer;
  });
}

export function updateCustomer(ctx: BusinessContext, id: string, raw: CustomerForm) {
  return withScope(ctx, P.customersManage, async (s) => {
    if (!isUuid(id)) throw new NotFoundError();
    const { person, profile } = parse(raw);
    await updateRecord(s, customerEntity, id, person);
    const [existing] = await s.db.select().from(brssCustomerProfiles).where(and(s.where(brssCustomerProfiles), eq(brssCustomerProfiles.customerId, id))).limit(1);
    if (existing) await updateRecord(s, customerProfileEntity, existing.id, { ...profile, ...smsFields(existing, !!raw.smsMarketingOptIn, person.phone) });
    else await createRecord(s, customerProfileEntity, { customerId: id, ...profile, ...smsFields(null, !!raw.smsMarketingOptIn, person.phone) });
  });
}

/** For the "new order" customer picker. */
export function searchCustomers(ctx: BusinessContext, q: string) {
  return withScope(ctx, P.ordersRead, async (s) => (q.trim().length < 2 ? [] : (await queryCustomers(s, { q, limit: 12 })).rows));
}
