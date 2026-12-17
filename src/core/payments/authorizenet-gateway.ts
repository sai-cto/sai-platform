/**
 * Everything the platform asks Authorize.net to do, in the shape the business code needs.
 *
 * - Card numbers and security codes never reach this server: the customer types them into
 *   Authorize.net's hosted form (Accept.js "AcceptUI") in their browser, which hands back a
 *   one-time token (opaque data). We charge that token, then save the card as an Authorize.net
 *   customer profile (CIM). What we keep is the brand, last four digits, expiry, the name and
 *   billing address, and the profile ids a later charge is made with.
 * - Every transaction carries OUR numbers: the Authorize.net invoice number is
 *   "<job number>/<estimate or invoice number>", the description says what it is, and the
 *   merchant-defined fields (userFields) say which business, mode, job, estimate or invoice and
 *   customer it belongs to. The webhook and the daily reconciliation read them back.
 * - Refunds: before the day's batch settles a payment can only be VOIDED (all of it); after
 *   that it is REFUNDED (all or part). refundOrVoid() picks the right one.
 */
import crypto from 'node:crypto';
import { anetRequest, AnetUnreachableError, firstMessage, type AnetAccount, type AnetResponse, anetCredentials } from './authorizenet-api';
import { describeWithReference, metadataForReference, rememberPayment } from './references';
import type { BillingAddress, CardFunding, CardSummary } from './provider';

export { AnetUnreachableError } from './authorizenet-api';

// ---------------------------------------------------------------- small helpers

const dollars = (cents: number): string => (cents / 100).toFixed(2);
const toCents = (amount: unknown): number => Math.round(Number(amount ?? 0) * 100);
const clip = (text: string | null | undefined, max: number): string => (text ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, max);

const BRANDS: Record<string, string> = { visa: 'visa', mastercard: 'mastercard', americanexpress: 'amex', amex: 'amex', discover: 'discover', jcb: 'jcb', dinersclub: 'diners' };
export const brandKey = (cardType: string | null | undefined): string => BRANDS[(cardType ?? '').toLowerCase().replace(/[^a-z]/g, '')] ?? (cardType ?? 'card').toLowerCase();
const last4Of = (masked: string | null | undefined): string => (/(\d{4})$/.exec(masked ?? '')?.[1] ?? '');

/** Authorize.net allows 20 merchant-defined fields; ours are short "key = value" facts, no card data. */
function userFields(metadata: Record<string, string>) {
  return { userField: Object.entries(metadata).slice(0, 20).map(([name, value]) => ({ name: name.slice(0, 50), value: clip(value, 255) })) };
}

/** The merchant-defined fields on a transaction (present in Authorize.net's immediate answer only). */
function fieldsOf(transaction: Record<string, unknown>): Record<string, string> {
  const raw = (transaction.userFields as { userField?: unknown } | undefined)?.userField;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: Record<string, string> = {};
  for (const f of list as { name?: string; value?: string }[]) if (f?.name) out[f.name] = String(f.value ?? '');
  return out;
}

type Party = { firstName?: string; lastName?: string; address?: string; city?: string; state?: string; zip?: string; country?: string };

function billingOf(billTo: Party | undefined): { name: string | null; address: BillingAddress | null } {
  if (!billTo) return { name: null, address: null };
  const name = [billTo.firstName, billTo.lastName].filter(Boolean).join(' ').trim() || null;
  const has = billTo.address || billTo.city || billTo.zip;
  return {
    name,
    address: has ? { line1: billTo.address ?? null, line2: null, city: billTo.city ?? null, state: billTo.state ?? null, postalCode: billTo.zip ?? null, country: billTo.country ?? null } : null,
  };
}

// ---------------------------------------------------------------- what a payment came to

export type PaymentStatus = 'succeeded' | 'failed' | 'held';

/** One Authorize.net transaction, reduced to what the platform needs. */
export type PaymentOutcome = {
  account: AnetAccount;
  /** Authorize.net's transaction id ('' when none was created). */
  id: string;
  status: PaymentStatus;
  amountCents: number;
  metadata: Record<string, string>;
  /** The customer profile and payment profile the card is saved under (CIM), when saved. */
  customerRef: string | null;
  paymentMethodRef: string | null;
  card: CardSummary | null;
  failureReason: string | null;
  failureCode: string | null;
  /** Cancelled in Authorize.net before it settled (reported as succeeded: it was charged, then voided). */
  voided?: boolean;
};

/** A sentence the customer or a manager can act on. */
export function declineMessage(code: string | null | undefined, text?: string | null): string {
  switch (code) {
    case '2':
    case '3':
    case '4':
    case '41':
    case '250':
    case '251':
      return 'The card was declined by the bank.';
    case '6':
    case '37':
    case '315':
      return 'The card number is not valid.';
    case '7':
    case '8':
    case '316':
    case '317':
      return 'The card was declined: it has expired or the expiry date is wrong.';
    case '27':
      return 'The card was declined: the billing address does not match the card.';
    case '44':
    case '45':
    case '65':
      return 'The card was declined: the security code or address does not match.';
    case '11':
      return 'This exact payment was just submitted. Wait two minutes before trying again, or use another card.';
    default:
      return text ? `The card was declined (${clip(text, 120)}).` : 'The card was declined.';
  }
}

type TransactionResponse = {
  responseCode?: string;
  transId?: string;
  accountNumber?: string;
  accountType?: string;
  errors?: { errorCode: string; errorText: string }[];
  messages?: { code: string; description: string }[];
};

function outcomeOfCharge(account: AnetAccount, response: AnetResponse, input: { amountCents: number; metadata: Record<string, string>; funding: CardFunding; billTo?: Party }): PaymentOutcome {
  const tr = (response.transactionResponse ?? {}) as TransactionResponse;
  const id = tr.transId && tr.transId !== '0' ? tr.transId : '';
  const brand = brandKey(tr.accountType);
  const last4 = last4Of(tr.accountNumber);
  const billing = billingOf(input.billTo);
  const card: CardSummary | null = last4 ? { brand, last4, expMonth: 0, expYear: 0, funding: input.funding, cardholderName: billing.name, billingAddress: billing.address } : null;
  const base = { account, id, amountCents: input.amountCents, metadata: input.metadata, customerRef: null, paymentMethodRef: null, card };
  if (tr.responseCode === '1') return { ...base, status: 'succeeded', failureReason: null, failureCode: null };
  if (tr.responseCode === '4') return { ...base, status: 'held', failureReason: null, failureCode: null };
  const error = tr.errors?.[0];
  const top = firstMessage(response);
  return { ...base, status: 'failed', failureCode: error?.errorCode ?? top.code ?? null, failureReason: declineMessage(error?.errorCode ?? null, error?.errorText ?? top.text) };
}

// ---------------------------------------------------------------- the customer pays on their page

/** What the hosted card form needs in the browser. Neither value is a secret. */
export async function acceptFormConfig(account: AnetAccount): Promise<{ apiLoginId: string; clientKey: string }> {
  const credentials = anetCredentials(account);
  if (!credentials) throw new AnetUnreachableError('Authorize.net is not set up.');
  const clientKey = await publicClientKey(account);
  return { apiLoginId: credentials.apiLoginId, clientKey };
}

const clientKeys = new Map<AnetAccount, { key: string; at: number }>();

/** The account's Public Client Key (Account › Settings › Manage Public Client Key), read once an hour. */
async function publicClientKey(account: AnetAccount): Promise<string> {
  const cached = clientKeys.get(account);
  if (cached && Date.now() - cached.at < 3_600_000) return cached.key;
  const response = await anetRequest(account, 'getMerchantDetailsRequest', {});
  const key = typeof response.publicClientKey === 'string' ? response.publicClientKey : '';
  if (response.messages.resultCode !== 'Ok' || !key)
    throw new AnetUnreachableError('Authorize.net has no Public Client Key: generate one under Account › Settings › Manage Public Client Key.');
  clientKeys.set(account, { key, at: Date.now() });
  return key;
}

export type Opaque = { dataDescriptor: string; dataValue: string };

export function isOpaque(value: unknown): value is Opaque {
  const v = value as Opaque;
  return typeof v?.dataDescriptor === 'string' && /^COMMON\.ACCEPT\.INAPP\.PAYMENT$/.test(v.dataDescriptor) && typeof v.dataValue === 'string' && v.dataValue.length > 10 && v.dataValue.length < 8192;
}

export type ChargeOrder = {
  amountCents: number;
  /** "<job number>/<estimate or invoice number>": at most 20 characters. */
  invoiceNumber: string;
  description: string;
  metadata: Record<string, string>;
  /** Credit, debit or prepaid, as the customer said (Authorize.net does not tell us). */
  funding: CardFunding;
};

const DUPLICATE_WINDOW_SECONDS = '120';

/**
 * Charges the card the customer just typed into the hosted form (a one-time token). Declines
 * come back as status "failed" with the reason. Throws AnetUnreachableError when Authorize.net
 * cannot be reached (nothing was charged, or the duplicate check stops a retry from charging twice).
 */
export async function chargeToken(account: AnetAccount, input: ChargeOrder & { opaque: Opaque; customer: { id: string; email: string | null }; billTo: Party; customerIp: string | null }): Promise<PaymentOutcome> {
  const ref = await rememberPayment('authorizenet', input.metadata);
  const response = await anetRequest(account, 'createTransactionRequest', {
    refId: input.metadata.idempotency_key?.slice(-20),
    transactionRequest: {
      transactionType: 'authCaptureTransaction',
      amount: dollars(input.amountCents),
      payment: { opaqueData: input.opaque },
      order: { invoiceNumber: clip(input.invoiceNumber, 20), description: describeWithReference(clip(input.description, 255), ref) },
      customer: { type: 'individual', id: clip(input.customer.id, 20), ...(input.customer.email ? { email: clip(input.customer.email, 255) } : {}) },
      billTo: {
        firstName: clip(input.billTo.firstName, 50),
        lastName: clip(input.billTo.lastName, 50),
        address: clip(input.billTo.address, 60),
        city: clip(input.billTo.city, 40),
        state: clip(input.billTo.state, 40),
        zip: clip(input.billTo.zip, 20),
        country: clip(input.billTo.country || 'US', 60),
      },
      ...(input.customerIp && /^[0-9a-fA-F.:]{3,45}$/.test(input.customerIp) ? { customerIP: input.customerIp } : {}),
      transactionSettings: { setting: [{ settingName: 'duplicateWindow', settingValue: DUPLICATE_WINDOW_SECONDS }] },
      userFields: userFields(input.metadata),
    },
  });
  return outcomeOfCharge(account, response, { amountCents: input.amountCents, metadata: input.metadata, funding: input.funding, billTo: input.billTo });
}

/** Charges a card saved earlier (the customer is not present: a manager's "Charge remaining balance"). */
export async function chargeProfile(account: AnetAccount, input: ChargeOrder & { customerProfileId: string; paymentProfileId: string }): Promise<PaymentOutcome> {
  const ref = await rememberPayment('authorizenet', input.metadata);
  const response = await anetRequest(account, 'createTransactionRequest', {
    refId: input.metadata.idempotency_key?.slice(-20),
    transactionRequest: {
      transactionType: 'authCaptureTransaction',
      amount: dollars(input.amountCents),
      profile: { customerProfileId: input.customerProfileId, paymentProfile: { paymentProfileId: input.paymentProfileId } },
      order: { invoiceNumber: clip(input.invoiceNumber, 20), description: describeWithReference(clip(input.description, 255), ref) },
      transactionSettings: { setting: [{ settingName: 'duplicateWindow', settingValue: DUPLICATE_WINDOW_SECONDS }] },
      userFields: userFields(input.metadata),
    },
  });
  const outcome = outcomeOfCharge(account, response, input);
  return { ...outcome, customerRef: input.customerProfileId, paymentMethodRef: input.paymentProfileId };
}

// ---------------------------------------------------------------- saving the card (CIM)

/**
 * Saves the card a transaction was paid with as a customer profile (or adds it to the customer's
 * existing profile). Returns the ids and the card as Authorize.net holds it, or null when it
 * could not be saved (the payment itself stands).
 */
export async function saveCardFromTransaction(account: AnetAccount, input: { transId: string; customerProfileId: string | null; merchantCustomerId: string; email: string | null; funding: CardFunding }): Promise<{ customerProfileId: string; paymentProfileId: string; card: CardSummary } | null> {
  const ask = (customerProfileId: string | null) =>
    anetRequest(account, 'createCustomerProfileFromTransactionRequest', {
      transId: input.transId,
      ...(customerProfileId ? { customerProfileId } : { customer: { merchantCustomerId: clip(input.merchantCustomerId, 20), ...(input.email ? { email: clip(input.email, 255) } : {}) } }),
    });
  let response = await ask(input.customerProfileId);
  // The customer already has a profile we did not know about: "A duplicate record with ID 123 already exists."
  const duplicate = firstMessage(response).code === 'E00039' ? /ID (\d+)/.exec(firstMessage(response).text)?.[1] : undefined;
  if (duplicate) response = await ask(duplicate);
  let customerProfileId = typeof response.customerProfileId === 'string' ? response.customerProfileId : (duplicate ?? input.customerProfileId);
  const list = (response.customerPaymentProfileIdList as unknown[]) ?? [];
  let paymentProfileId = typeof list[0] === 'string' ? list[0] : null;
  // The same card was already saved under this profile: Authorize.net names it in the error.
  if (!paymentProfileId && firstMessage(response).code === 'E00039' && customerProfileId) {
    paymentProfileId = (await findPaymentProfileForTransaction(account, customerProfileId, input.transId)) ?? null;
  }
  if (response.messages.resultCode !== 'Ok' && !paymentProfileId) return null;
  if (!customerProfileId || !paymentProfileId) return null;
  customerProfileId = String(customerProfileId);
  const card = await paymentProfileCard(account, customerProfileId, paymentProfileId, input.funding);
  return card ? { customerProfileId, paymentProfileId, card } : null;
}

async function findPaymentProfileForTransaction(account: AnetAccount, customerProfileId: string, transId: string): Promise<string | null> {
  const details = await transactionDetails(account, transId);
  const last4 = details ? last4Of(details.payment?.creditCard?.cardNumber) : '';
  const profile = await anetRequest(account, 'getCustomerProfileRequest', { customerProfileId, unmaskExpirationDate: true });
  const profiles = ((profile.profile as { paymentProfiles?: { customerPaymentProfileId: string; payment?: { creditCard?: { cardNumber?: string } } }[] })?.paymentProfiles ?? []);
  return profiles.find((p) => last4Of(p.payment?.creditCard?.cardNumber) === last4)?.customerPaymentProfileId ?? null;
}

/** The saved card as Authorize.net holds it now: brand, last four, expiry, name and billing address. */
export async function paymentProfileCard(account: AnetAccount, customerProfileId: string, paymentProfileId: string, funding: CardFunding): Promise<CardSummary | null> {
  const response = await anetRequest(account, 'getCustomerPaymentProfileRequest', { customerProfileId, customerPaymentProfileId: paymentProfileId, unmaskExpirationDate: true });
  if (response.messages.resultCode !== 'Ok') return null;
  const profile = response.paymentProfile as { billTo?: Party; payment?: { creditCard?: { cardNumber?: string; expirationDate?: string; cardType?: string } } } | undefined;
  const cc = profile?.payment?.creditCard;
  const last4 = last4Of(cc?.cardNumber);
  if (!last4) return null;
  const [year, month] = /^(\d{4})-(\d{2})$/.exec(cc?.expirationDate ?? '')?.slice(1).map(Number) ?? [0, 0];
  const billing = billingOf(profile?.billTo);
  return { brand: brandKey(cc?.cardType), last4, expMonth: month, expYear: year, funding, cardholderName: billing.name, billingAddress: billing.address };
}

// ---------------------------------------------------------------- reading transactions back

type Details = {
  transId: string;
  refTransId?: string;
  transactionType?: string;
  transactionStatus?: string;
  responseCode?: number | string;
  authAmount?: number | string;
  settleAmount?: number | string;
  submitTimeUTC?: string;
  order?: { invoiceNumber?: string; description?: string };
  payment?: { creditCard?: { cardNumber?: string; expirationDate?: string; cardType?: string } };
  billTo?: Party;
  profile?: { customerProfileId?: string; customerPaymentProfileId?: string };
  userFields?: unknown;
  batch?: { settlementTimeUTC?: string };
};

export async function transactionDetails(account: AnetAccount, transId: string): Promise<Details | null> {
  if (!/^\d{1,20}$/.test(transId)) return null;
  const response = await anetRequest(account, 'getTransactionDetailsRequest', { transId });
  if (response.messages.resultCode !== 'Ok') return null;
  return (response.transaction as Details) ?? null;
}

const SUCCEEDED = new Set(['capturedPendingSettlement', 'settledSuccessfully', 'authorizedPendingCapture', 'approvedReview', 'refundPendingSettlement', 'refundSettledSuccessfully']);
const HELD = new Set(['FDSPendingReview', 'FDSAuthorizedPendingReview', 'underReview']);

/** A transaction as an outcome (for the webhook), with OUR metadata read from its userFields. */
export async function loadPayment(account: AnetAccount, transId: string): Promise<PaymentOutcome | null> {
  const t = await transactionDetails(account, transId);
  if (!t) return null;
  // Our fields: from the reference in the description (Authorize.net does not return them later).
  const metadata = { ...fieldsOf(t as unknown as Record<string, unknown>), ...(await metadataForReference(t.order?.description)) };
  const status: PaymentStatus = SUCCEEDED.has(t.transactionStatus ?? '') || t.transactionStatus === 'voided' ? 'succeeded' : HELD.has(t.transactionStatus ?? '') ? 'held' : 'failed';
  const billing = billingOf(t.billTo);
  const last4 = last4Of(t.payment?.creditCard?.cardNumber);
  const funding = (['credit', 'debit', 'prepaid'] as const).find((f) => f === metadata.funding) ?? 'unknown';
  return {
    account,
    id: t.transId,
    status,
    amountCents: toCents(t.authAmount),
    metadata,
    customerRef: t.profile?.customerProfileId ?? null,
    paymentMethodRef: t.profile?.customerPaymentProfileId ?? null,
    card: last4 ? { brand: brandKey(t.payment?.creditCard?.cardType), last4, expMonth: 0, expYear: 0, funding, cardholderName: billing.name, billingAddress: billing.address } : null,
    failureReason: status === 'failed' ? declineMessage(String(t.responseCode ?? ''), t.transactionStatus) : null,
    failureCode: status === 'failed' ? (t.transactionStatus ?? null) : null,
    ...(t.transactionStatus === 'voided' ? { voided: true } : {}),
  };
}

/** settledTransactions looks back 31 days at most. */
const SETTLED_LOOKBACK_MS = 30 * 86_400_000;

/**
 * After a lost answer (a crash or timeout): the approved or held transaction a retry would
 * duplicate, if any. `chargedAt` also searches what settled since then (it leaves the unsettled
 * list overnight). Null means Authorize.net answered and has no such charge; when it cannot or
 * will not say, this throws AnetUnreachableError, so "no answer" is never read as "not charged".
 */
export async function findRecentCharge(account: AnetAccount, invoiceNumber: string, idempotencyKey: string, chargedAt?: Date): Promise<PaymentOutcome | null> {
  const response = await anetRequest(account, 'getUnsettledTransactionListRequest', { sorting: { orderBy: 'submitTimeUTC', orderDescending: true }, paging: { limit: 1000, offset: 1 } });
  if (response.messages.resultCode !== 'Ok') throw new AnetUnreachableError(`Authorize.net refused the transaction list (${firstMessage(response).code}).`);
  const unsettled = ((response.transactions as { transId: string; invoiceNumber?: string }[]) ?? []).filter((x) => x.invoiceNumber === invoiceNumber);
  const unsettledMatch = await chargeWithKey(account, unsettled.map((x) => x.transId), idempotencyKey);
  if (unsettledMatch || !chargedAt) return unsettledMatch;
  const now = Date.now();
  const from = new Date(Math.max(Math.min(chargedAt.getTime(), now), now - SETTLED_LOOKBACK_MS));
  const settled = (await settledTransactions(account, from, new Date(now))).filter((x) => x.type === 'charge' && x.invoiceNumber === invoiceNumber);
  return chargeWithKey(account, settled.map((x) => x.transId), idempotencyKey);
}

async function chargeWithKey(account: AnetAccount, transIds: string[], idempotencyKey: string): Promise<PaymentOutcome | null> {
  for (const transId of transIds) {
    const found = await loadPayment(account, transId);
    if (!found) throw new AnetUnreachableError('Authorize.net lists a charge but did not give its details.');
    if (found.metadata.idempotency_key === idempotencyKey && found.status !== 'failed') return found;
  }
  return null;
}

// ---------------------------------------------------------------- refunds and voids

/**
 * The refunds and void Authorize.net holds against one charge (to check a refund whose answer
 * was lost): a void of the charge itself, and refund transactions pointing at it in the unsettled
 * list and the batches of the last few days. Throws AnetUnreachableError when it cannot be asked.
 */
export async function refundsOf(account: AnetAccount, transId: string, days = 5): Promise<{ ref: string; amountCents: number; reason: string | null }[]> {
  const t = await transactionDetails(account, transId);
  if (!t) return [];
  if (t.transactionStatus === 'voided') return [{ ref: `void:${transId}`, amountCents: toCents(t.authAmount), reason: 'Voided in Authorize.net before it settled' }];
  const invoiceNumber = t.order?.invoiceNumber ?? '';
  const unsettled = await anetRequest(account, 'getUnsettledTransactionListRequest', { sorting: { orderBy: 'submitTimeUTC', orderDescending: true }, paging: { limit: 1000, offset: 1 } });
  const candidates = ((unsettled.transactions as { transId: string; transactionStatus?: string; invoiceNumber?: string }[]) ?? [])
    .filter((x) => /^refund/.test(x.transactionStatus ?? '') && (x.invoiceNumber ?? '') === invoiceNumber)
    .map((x) => x.transId);
  const now = Date.now();
  for (const x of await settledTransactions(account, new Date(now - days * 86_400_000), new Date(now)))
    if (x.type === 'refund' && x.invoiceNumber === invoiceNumber) candidates.push(x.transId);
  const out: { ref: string; amountCents: number; reason: string | null }[] = [];
  for (const id of [...new Set(candidates)]) {
    const r = await transactionDetails(account, id);
    if (r?.refTransId === transId) out.push({ ref: id, amountCents: toCents(r.settleAmount ?? r.authAmount), reason: fieldsOf(r as unknown as Record<string, unknown>).reason || null });
  }
  return out;
}

export type RefundOutcome = { ok: true; ref: string; voided: boolean } | { ok: false; failureReason: string };

const UNSETTLED = new Set(['capturedPendingSettlement', 'authorizedPendingCapture', 'FDSPendingReview', 'FDSAuthorizedPendingReview', 'underReview', 'approvedReview']);

/**
 * Sends money back. Before the batch settles (usually overnight) the whole transaction is voided:
 * the customer is never charged. Afterwards it is refunded (all or part) to the same card.
 * A partial amount before settlement is refused with an explanation.
 */
export async function refundOrVoid(account: AnetAccount, input: { transId: string; amountCents: number; alreadyRefundedCents: number; metadata?: Record<string, string> }): Promise<RefundOutcome> {
  const t = await transactionDetails(account, input.transId);
  if (!t) return { ok: false, failureReason: 'Authorize.net does not know this payment.' };
  const status = t.transactionStatus ?? '';
  const paid = toCents(t.settleAmount ?? t.authAmount);
  if (status === 'voided') return { ok: false, failureReason: 'This payment was already voided.' };
  if (UNSETTLED.has(status)) {
    if (input.amountCents + input.alreadyRefundedCents !== paid || input.alreadyRefundedCents > 0)
      return { ok: false, failureReason: `This payment has not settled yet (that usually happens overnight), so only the whole \$${dollars(paid)} can be cancelled now. Refund part of it tomorrow, or cancel all of it.` };
    const response = await anetRequest(account, 'createTransactionRequest', { transactionRequest: { transactionType: 'voidTransaction', refTransId: input.transId } });
    const tr = (response.transactionResponse ?? {}) as TransactionResponse;
    if (tr.responseCode === '1') return { ok: true, ref: `void:${input.transId}`, voided: true };
    return { ok: false, failureReason: tr.errors?.[0]?.errorText ?? firstMessage(response).text ?? 'The payment could not be voided.' };
  }
  if (status !== 'settledSuccessfully') return { ok: false, failureReason: `This payment cannot be refunded (Authorize.net status: ${status || 'unknown'}).` };
  const last4 = last4Of(t.payment?.creditCard?.cardNumber);
  const response = await anetRequest(account, 'createTransactionRequest', {
    transactionRequest: {
      transactionType: 'refundTransaction',
      amount: dollars(input.amountCents),
      payment: { creditCard: { cardNumber: last4, expirationDate: 'XXXX' } },
      refTransId: input.transId,
      order: { invoiceNumber: clip(t.order?.invoiceNumber, 20), description: clip(`Refund: ${t.order?.description ?? ''}`, 255) },
      ...(input.metadata ? { userFields: userFields(input.metadata) } : {}),
    },
  });
  const tr = (response.transactionResponse ?? {}) as TransactionResponse;
  if (tr.responseCode === '1' && tr.transId) return { ok: true, ref: tr.transId, voided: false };
  return { ok: false, failureReason: tr.errors?.[0]?.errorText ?? firstMessage(response).text ?? 'The refund failed.' };
}

// ---------------------------------------------------------------- settled transactions (reconciliation)

export type SettledTransaction = { transId: string; status: string; invoiceNumber: string; amountCents: number; settledAt: string; type: 'charge' | 'refund' | 'void' };

/** Every transaction in the batches that settled between `from` and `to` (at most 31 days). */
export async function settledTransactions(account: AnetAccount, from: Date, to: Date): Promise<SettledTransaction[]> {
  const batches = await anetRequest(account, 'getSettledBatchListRequest', { includeStatistics: false, firstSettlementDate: from.toISOString().slice(0, 19) + 'Z', lastSettlementDate: to.toISOString().slice(0, 19) + 'Z' });
  if (batches.messages.resultCode !== 'Ok') {
    // E00011 / no batches in that window.
    if (/E000(11|59)/.test(firstMessage(batches).code)) return [];
    throw new AnetUnreachableError(`Authorize.net refused the batch list (${firstMessage(batches).code}).`);
  }
  const out: SettledTransaction[] = [];
  for (const batch of (batches.batchList as { batchId: string; settlementTimeUTC: string }[]) ?? []) {
    for (let page = 1; page <= 50; page++) {
      const r = await anetRequest(account, 'getTransactionListRequest', { batchId: batch.batchId, sorting: { orderBy: 'submitTimeUTC', orderDescending: false }, paging: { limit: 1000, offset: page } });
      const list = (r.transactions as { transId: string; transactionStatus: string; invoiceNumber?: string; settleAmount: number }[]) ?? [];
      for (const t of list)
        out.push({
          transId: t.transId,
          status: t.transactionStatus,
          invoiceNumber: t.invoiceNumber ?? '',
          amountCents: toCents(t.settleAmount),
          settledAt: batch.settlementTimeUTC,
          type: /^refund/.test(t.transactionStatus) ? 'refund' : t.transactionStatus === 'voided' ? 'void' : 'charge',
        });
      if (list.length < 1000) break;
    }
  }
  return out;
}

// ---------------------------------------------------------------- webhook

/** What an Authorize.net webhook means to the platform. Anything else is acknowledged and ignored. */
export type ProviderEvent =
  | { kind: 'payment_succeeded' | 'payment_failed'; payment: PaymentOutcome }
  | { kind: 'refunded'; account: AnetAccount; paymentRef: string; metadata: Record<string, string>; refunds: { ref: string; amountCents: number; reason: string | null }[] };

export type WebhookNotification = { notificationId: string; eventType: string; payload: { id?: string; entityName?: string; invoiceNumber?: string; authAmount?: number } };

function hmac(key: Buffer | string, body: string): Buffer {
  return crypto.createHmac('sha512', key).update(body, 'utf8').digest();
}

/**
 * Checks the X-ANET-Signature header ("sha512=<HMAC of the body with the Signature Key>") against
 * the sandbox and live keys. Returns the account it came from, or null when it matches neither.
 */
export function verifyWebhookSignature(body: string, header: string | null): AnetAccount | null {
  const given = /^sha512=([0-9a-fA-F]{128})$/.exec((header ?? '').trim())?.[1];
  if (!given) return null;
  const sent = Buffer.from(given, 'hex');
  for (const account of ['sandbox', 'production'] as const) {
    const key = anetCredentials(account)?.signatureKey;
    if (!key) continue;
    // Authorize.net's examples use the key text as is; hex-decoded is accepted too.
    for (const k of [key, Buffer.from(key, 'hex')]) if (crypto.timingSafeEqual(hmac(k, body), sent)) return account;
  }
  return null;
}

export function parseNotification(body: string): WebhookNotification | null {
  try {
    const n = JSON.parse(body) as WebhookNotification;
    if (typeof n?.notificationId !== 'string' || typeof n.eventType !== 'string') return null;
    // Authorize.net's test ping has no payload: answered (and ignored) like any event not about a payment.
    return { ...n, payload: n.payload && typeof n.payload === 'object' ? n.payload : {} } as WebhookNotification;
  } catch {
    return null;
  }
}

const CHARGE_EVENTS = new Set(['net.authorize.payment.authcapture.created', 'net.authorize.payment.capture.created', 'net.authorize.payment.priorAuthCapture.created', 'net.authorize.payment.fraud.approved']);

/** Reads the transaction behind a notification from Authorize.net (the notification itself is only a pointer). */
export async function readNotification(account: AnetAccount, n: WebhookNotification): Promise<ProviderEvent | null> {
  const id = String(n.payload.id ?? '');
  if (!/^\d{1,20}$/.test(id)) return null;
  if (CHARGE_EVENTS.has(n.eventType)) {
    const payment = await loadPayment(account, id);
    return payment && payment.status === 'succeeded' ? { kind: 'payment_succeeded', payment } : null;
  }
  if (n.eventType === 'net.authorize.payment.fraud.declined') {
    const payment = await loadPayment(account, id);
    return payment ? { kind: 'payment_failed', payment: { ...payment, status: 'failed', failureReason: 'The payment was declined by the fraud review.' } } : null;
  }
  if (n.eventType === 'net.authorize.payment.void.created') {
    const payment = await loadPayment(account, id);
    if (!payment) return null;
    return { kind: 'refunded', account, paymentRef: id, metadata: payment.metadata, refunds: [{ ref: `void:${id}`, amountCents: payment.amountCents, reason: 'Voided in Authorize.net before it settled' }] };
  }
  if (n.eventType === 'net.authorize.payment.refund.created') {
    const refund = await transactionDetails(account, id);
    if (!refund?.refTransId) return null;
    const original = await loadPayment(account, refund.refTransId);
    if (!original) return null;
    const reason = fieldsOf(refund as unknown as Record<string, unknown>).reason || 'Refunded in Authorize.net';
    return { kind: 'refunded', account, paymentRef: refund.refTransId, metadata: original.metadata, refunds: [{ ref: id, amountCents: toCents(refund.settleAmount ?? refund.authAmount), reason }] };
  }
  return null;
}
