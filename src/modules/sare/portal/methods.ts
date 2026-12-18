/** A resident's saved bank accounts and cards: adding, choosing the usual one, removing. */
import { and, desc, eq } from 'drizzle-orm';
import { afterCommit, withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import { P } from '../permissions';
import type { Resident } from './access';
import { portalUrl, rentProviderName } from './config';
import { paymentMethodEntity, portalAccountEntity } from './entities';
import { methodName, ownMethod, requirePayments, type PaymentMethod } from './payments';
import { rentProvider } from './providers';
import { testMethod } from './providers/simulator';
import { createCustomer, finishedSetup, methodSetupUrl } from './providers/stripe';
import type { SavedMethod } from './providers/types';
import { sareAutopays, sarePaymentMethods, sarePortalAccounts } from './schema';

const MAX_METHODS = 10;

async function saveMethod(s: Scope, accountId: string, method: SavedMethod): Promise<PaymentMethod> {
  const provider = rentProviderName(s.ctx.environment);
  const mine = await s.db.select().from(sarePaymentMethods).where(and(s.where(sarePaymentMethods), eq(sarePaymentMethods.accountId, accountId)));
  const same = mine.find((m) => m.provider === provider && m.methodRef === method.methodRef);
  if (same) return same; // the return page was opened twice
  if (mine.length >= MAX_METHODS) throw new ValidationError('Remove an account you no longer use first.');
  return createRecord(s, paymentMethodEntity, { accountId, provider, ...method, isDefault: !mine.some((m) => m.isDefault && m.provider === provider), authorizedAt: new Date() });
}

/** Test mode without Stripe: picks one of the pretend accounts. */
export async function addTestMethod(r: Resident, choice: string): Promise<PaymentMethod> {
  const settings = await requirePayments(r.ctx);
  if (rentProviderName(r.ctx.environment) !== 'simulator') throw new ValidationError('Test accounts are not available.');
  const method = testMethod(choice);
  if (method.kind !== 'bank' && !settings.acceptCards) throw new ValidationError('Cards aren’t accepted right now.');
  return withScope(r.ctx, P.billingWrite, (s) => saveMethod(s, r.account.id, method));
}

/** The address of Stripe's page where the resident adds a bank account or card. */
export async function stripeSetupUrl(r: Resident): Promise<string> {
  const settings = await requirePayments(r.ctx);
  if (rentProviderName(r.ctx.environment) !== 'stripe') throw new ValidationError('Stripe is not connected.');
  let customerRef = r.account.providerCustomerRef;
  if (!customerRef) {
    customerRef = await createCustomer(r.ctx.environment, { name: r.name, email: r.account.email, accountId: r.account.id });
    await withScope(r.ctx, P.portalWrite, (s) => updateRecord(s, portalAccountEntity, r.account.id, { providerCustomerRef: customerRef }));
  }
  return methodSetupUrl(r.ctx.environment, { customerRef, cards: settings.acceptCards, returnUrl: portalUrl('payments/methods/added'), cancelUrl: portalUrl('payments/methods') });
}

/** Back from Stripe's page: saves what was added there, if that page was this resident's. */
export async function finishStripeSetup(r: Resident, sessionId: string): Promise<PaymentMethod | null> {
  await requirePayments(r.ctx);
  if (rentProviderName(r.ctx.environment) !== 'stripe' || !/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) return null;
  const { customerRef, method } = await finishedSetup(r.ctx.environment, sessionId);
  if (!method || !customerRef || customerRef !== r.account.providerCustomerRef) return null;
  return withScope(r.ctx, P.billingWrite, (s) => saveMethod(s, r.account.id, method));
}

export function listMethods(r: Resident): Promise<PaymentMethod[]> {
  return withScope(r.ctx, P.moneyRead, (s) =>
    s.db.select().from(sarePaymentMethods).where(and(s.where(sarePaymentMethods), eq(sarePaymentMethods.accountId, r.account.id), eq(sarePaymentMethods.provider, rentProviderName(r.ctx.environment)))).orderBy(desc(sarePaymentMethods.isDefault), desc(sarePaymentMethods.createdAt)),
  );
}

export function makeDefault(r: Resident, methodId: string): Promise<string> {
  return withScope(r.ctx, P.billingWrite, async (s) => {
    // One at a time, so two clicks cannot leave two "usual" accounts.
    await s.db.select({ id: sarePortalAccounts.id }).from(sarePortalAccounts).where(and(s.where(sarePortalAccounts), eq(sarePortalAccounts.id, r.account.id))).for('update');
    const method = await ownMethod(s, r.account.id, methodId);
    const others = await s.db.select({ id: sarePaymentMethods.id }).from(sarePaymentMethods).where(and(s.where(sarePaymentMethods), eq(sarePaymentMethods.accountId, r.account.id), eq(sarePaymentMethods.isDefault, true)));
    for (const other of others) if (other.id !== method.id) await updateRecord(s, paymentMethodEntity, other.id, { isDefault: false });
    await updateRecord(s, paymentMethodEntity, method.id, { isDefault: true });
    return methodName(method);
  });
}

export function removeMethod(r: Resident, methodId: string): Promise<string> {
  return withScope(r.ctx, P.billingWrite, async (s) => {
    const method = await ownMethod(s, r.account.id, methodId);
    const used = await s.db.$count(sareAutopays, and(s.where(sareAutopays), eq(sareAutopays.methodId, method.id)));
    if (used > 0) throw new ValidationError('Autopay uses this account. Change or turn off autopay first.');
    await archiveRecord(s, paymentMethodEntity, method.id);
    if (method.isDefault) {
      const [next] = await s.db.select({ id: sarePaymentMethods.id }).from(sarePaymentMethods).where(and(s.where(sarePaymentMethods), eq(sarePaymentMethods.accountId, r.account.id), eq(sarePaymentMethods.provider, method.provider))).orderBy(desc(sarePaymentMethods.createdAt)).limit(1);
      if (next) await updateRecord(s, paymentMethodEntity, next.id, { isDefault: true });
    }
    afterCommit(s, () => rentProvider(method.provider, r.ctx.environment).forget(method.methodRef));
    return methodName(method);
  });
}
