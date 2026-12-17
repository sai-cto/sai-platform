/**
 * A stand-in for Authorize.net's JSON API (no network): enough of createTransactionRequest
 * (charge a token or a saved profile, void, refund), customer profiles, transaction details,
 * unsettled and settled lists and merchant details for the integration tests. Card numbers here
 * are Authorize.net's published TEST numbers; tokens are made-up strings.
 */
import crypto from 'node:crypto';
import { setAnetFetch } from '@/core/payments/authorizenet-api';

/** Test card kinds: approved, or declined by the bank. */
export type FakeCard = 'visa' | 'mastercard' | 'declined';
const CARDS: Record<FakeCard, { number: string; type: string }> = {
  visa: { number: '4111111111111111', type: 'Visa' },
  mastercard: { number: '5424000000000015', type: 'MasterCard' },
  declined: { number: '4000000000000002', type: 'Visa' },
};

type Txn = {
  transId: string;
  refTransId?: string;
  type: 'charge' | 'refund';
  status: string;
  amount: number;
  invoiceNumber: string;
  description: string;
  card: { number: string; type: string };
  userFields: { name: string; value: string }[];
  billTo?: Record<string, string>;
  profile?: { customerProfileId: string; customerPaymentProfileId: string };
  submitted: Date;
  batchId?: string;
  settledAt?: string;
};

type Profile = { id: string; merchantCustomerId: string; email?: string; payments: { id: string; card: { number: string; type: string }; billTo?: Record<string, string> }[] };

export const FAKE_KEYS = {
  AUTHORIZENET_SANDBOX_API_LOGIN_ID: 'fakeLogin01',
  AUTHORIZENET_SANDBOX_TRANSACTION_KEY: 'F'.repeat(16),
  AUTHORIZENET_SANDBOX_SIGNATURE_KEY: 'AB'.repeat(64),
};

export function installFakeAnet() {
  const tokens = new Map<string, { number: string; type: string }>();
  const txns = new Map<string, Txn>();
  const profiles = new Map<string, Profile>();
  let next = 60_000_000_000;
  let unreachableOnce = false;
  /** Requests (by name, or '*') that fail as if Authorize.net could not be reached. */
  const down = new Set<string>();
  /** The next refund or void goes through, but its answer is lost. */
  let loseRefundAnswer = false;
  /** The next charge is held by the fraud review. */
  let holdOnce = false;
  const calls: string[] = [];
  const id = () => String(++next);
  const ok = (extra: Record<string, unknown> = {}) => ({ ...extra, messages: { resultCode: 'Ok', message: [{ code: 'I00001', text: 'Successful.' }] } });
  const err = (code: string, text: string, extra: Record<string, unknown> = {}) => ({ ...extra, messages: { resultCode: 'Error', message: [{ code, text }] } });
  const last4 = (n: string) => `XXXX${n.slice(-4)}`;
  const listFields = (u: unknown) => {
    const raw = (u as { userField?: { name: string; value: string }[] })?.userField;
    return Array.isArray(raw) ? raw : [];
  };

  function txResponse(t: Txn, code: '1' | '2' | '4', errors?: { errorCode: string; errorText: string }[]) {
    const body = { transactionResponse: { responseCode: code, transId: code === '2' ? '0' : t.transId, accountNumber: last4(t.card.number), accountType: t.card.type, ...(errors ? { errors } : { messages: [{ code: '1', description: 'This transaction has been approved.' }] }) } };
    return code !== '2' ? ok(body) : err('E00027', 'The transaction was unsuccessful.', body);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a fake reading loosely shaped Authorize.net JSON
  function handle(name: string, r: Record<string, any>): unknown {
    calls.push(name);
    switch (name) {
      case 'getMerchantDetailsRequest':
        return ok({ publicClientKey: 'fakePublicClientKey123' });
      case 'createTransactionRequest': {
        const tr = r.transactionRequest;
        if (tr.transactionType === 'voidTransaction') {
          const t = txns.get(tr.refTransId);
          if (!t || t.status !== 'capturedPendingSettlement') return err('E00027', 'Cannot void.', { transactionResponse: { responseCode: '3', errors: [{ errorCode: '16', errorText: 'The transaction cannot be found.' }] } });
          t.status = 'voided';
          return ok({ transactionResponse: { responseCode: '1', transId: t.transId } });
        }
        if (tr.transactionType === 'refundTransaction') {
          const t = txns.get(tr.refTransId);
          if (!t || t.status !== 'settledSuccessfully') return err('E00027', 'Cannot refund.', { transactionResponse: { responseCode: '3', errors: [{ errorCode: '54', errorText: 'The referenced transaction does not meet the criteria for issuing a credit.' }] } });
          if (tr.payment?.creditCard?.cardNumber !== t.card.number.slice(-4)) return err('E00027', 'Card mismatch.', { transactionResponse: { responseCode: '3', errors: [{ errorCode: '5', errorText: 'Card mismatch' }] } });
          const refund: Txn = { transId: id(), refTransId: t.transId, type: 'refund', status: 'refundPendingSettlement', amount: Number(tr.amount), invoiceNumber: tr.order?.invoiceNumber ?? '', description: tr.order?.description ?? '', card: t.card, userFields: listFields(tr.userFields), submitted: new Date() };
          txns.set(refund.transId, refund);
          if (loseRefundAnswer) {
            loseRefundAnswer = false;
            throw new Error('socket hang up');
          }
          return ok({ transactionResponse: { responseCode: '1', transId: refund.transId } });
        }
        // authCaptureTransaction
        let card: { number: string; type: string } | undefined;
        let profile: Txn['profile'];
        if (tr.payment?.opaqueData) {
          card = tokens.get(tr.payment.opaqueData.dataValue);
          if (!card) return err('E00114', 'Invalid OTS Token.');
          tokens.delete(tr.payment.opaqueData.dataValue); // one use only
        } else if (tr.profile) {
          const p = profiles.get(tr.profile.customerProfileId);
          const pay = p?.payments.find((x) => x.id === tr.profile.paymentProfile.paymentProfileId);
          if (!pay) return err('E00040', 'The record cannot be found.');
          card = pay.card;
          profile = { customerProfileId: p!.id, customerPaymentProfileId: pay.id };
        }
        if (!card) return err('E00003', 'No payment.');
        const t: Txn = { transId: id(), type: 'charge', status: 'capturedPendingSettlement', amount: Number(tr.amount), invoiceNumber: tr.order?.invoiceNumber ?? '', description: tr.order?.description ?? '', card, userFields: listFields(tr.userFields), billTo: tr.billTo, profile, submitted: new Date() };
        if (card.number === CARDS.declined.number) {
          t.status = 'declined';
          txns.set(t.transId, t);
          return txResponse(t, '2', [{ errorCode: '2', errorText: 'This transaction has been declined.' }]);
        }
        if (holdOnce) {
          holdOnce = false;
          t.status = 'FDSPendingReview';
        }
        txns.set(t.transId, t);
        if (unreachableOnce) {
          unreachableOnce = false;
          throw new Error('socket hang up');
        }
        return txResponse(t, t.status === 'FDSPendingReview' ? '4' : '1');
      }
      case 'createCustomerProfileFromTransactionRequest': {
        const t = txns.get(r.transId);
        if (!t) return err('E00040', 'The record cannot be found.');
        let p = r.customerProfileId ? profiles.get(r.customerProfileId) : [...profiles.values()].find((x) => x.merchantCustomerId === r.customer?.merchantCustomerId);
        if (!r.customerProfileId && p) return err('E00039', `A duplicate record with ID ${p.id} already exists.`);
        if (!p) {
          p = { id: id(), merchantCustomerId: r.customer?.merchantCustomerId, email: r.customer?.email, payments: [] };
          profiles.set(p.id, p);
        }
        const same = p.payments.find((x) => x.card.number === t.card.number);
        if (same) return err('E00039', 'A duplicate customer payment profile already exists.', { customerProfileId: p.id });
        const pay = { id: id(), card: t.card, billTo: t.billTo };
        p.payments.push(pay);
        return ok({ customerProfileId: p.id, customerPaymentProfileIdList: [pay.id] });
      }
      case 'getCustomerProfileRequest': {
        const p = profiles.get(r.customerProfileId);
        if (!p) return err('E00040', 'The record cannot be found.');
        return ok({ profile: { customerProfileId: p.id, paymentProfiles: p.payments.map((x) => ({ customerPaymentProfileId: x.id, payment: { creditCard: { cardNumber: last4(x.card.number) } } })) } });
      }
      case 'getCustomerPaymentProfileRequest': {
        const pay = profiles.get(r.customerProfileId)?.payments.find((x) => x.id === r.customerPaymentProfileId);
        if (!pay) return err('E00040', 'The record cannot be found.');
        return ok({ paymentProfile: { customerPaymentProfileId: pay.id, billTo: pay.billTo, payment: { creditCard: { cardNumber: last4(pay.card.number), expirationDate: r.unmaskExpirationDate ? '2030-12' : 'XXXX', cardType: pay.card.type } } } });
      }
      case 'getTransactionDetailsRequest': {
        const t = txns.get(r.transId);
        if (!t) return err('E00040', 'The record cannot be found.');
        return ok({
          transaction: {
            transId: t.transId,
            refTransId: t.refTransId,
            transactionType: t.type === 'refund' ? 'refundTransaction' : 'authCaptureTransaction',
            transactionStatus: t.status,
            responseCode: t.status === 'declined' ? 2 : 1,
            authAmount: t.amount,
            settleAmount: t.amount,
            order: { invoiceNumber: t.invoiceNumber, description: t.description },
            payment: { creditCard: { cardNumber: last4(t.card.number), expirationDate: 'XXXX', cardType: t.card.type } },
            billTo: t.billTo,
            profile: t.profile,
            // Like the real API: merchant-defined fields are NOT returned here (only in the immediate answer).
          },
        });
      }
      case 'getUnsettledTransactionListRequest':
        return ok({ transactions: [...txns.values()].filter((t) => /Pending/.test(t.status)).reverse().map((t) => ({ transId: t.transId, invoiceNumber: t.invoiceNumber, transactionStatus: t.status, settleAmount: t.amount })) });
      case 'getSettledBatchListRequest': {
        const from = new Date(r.firstSettlementDate).getTime();
        const to = new Date(r.lastSettlementDate).getTime();
        const batches = [...new Set([...txns.values()].filter((t) => t.batchId && new Date(t.settledAt!).getTime() >= from && new Date(t.settledAt!).getTime() <= to).map((t) => `${t.batchId}|${t.settledAt}`))];
        if (!batches.length) return err('E00011', 'No records found.');
        return ok({ batchList: batches.map((b) => ({ batchId: b.split('|')[0], settlementTimeUTC: b.split('|')[1] })) });
      }
      case 'getTransactionListRequest':
        return ok({ transactions: [...txns.values()].filter((t) => t.batchId === r.batchId).map((t) => ({ transId: t.transId, transactionStatus: t.status, invoiceNumber: t.invoiceNumber, settleAmount: t.amount })) });
      default:
        return err('E00003', `Fake does not know ${name}`);
    }
  }

  setAnetFetch(async (_url, init) => {
    const body = JSON.parse(init.body) as Record<string, Record<string, unknown>>;
    const [name] = Object.keys(body);
    const request = body[name];
    const auth = request.merchantAuthentication as { name: string; transactionKey: string };
    if (auth?.name !== FAKE_KEYS.AUTHORIZENET_SANDBOX_API_LOGIN_ID || auth.transactionKey !== FAKE_KEYS.AUTHORIZENET_SANDBOX_TRANSACTION_KEY)
      return { ok: true, status: 200, text: async () => `﻿${JSON.stringify(err('E00007', 'User authentication failed due to invalid authentication values.'))}` };
    if (down.has('*') || down.has(name)) throw new Error('connect ETIMEDOUT');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see handle()
    const answer = handle(name, request as Record<string, any>);
    return { ok: true, status: 200, text: async () => `﻿${JSON.stringify(answer)}` };
  });

  return {
    calls,
    /** What the hosted card form would give the browser for this card. */
    token(card: FakeCard = 'visa') {
      const value = `fake-${crypto.randomUUID()}`;
      tokens.set(value, CARDS[card]);
      return { dataDescriptor: 'COMMON.ACCEPT.INAPP.PAYMENT', dataValue: value };
    },
    txn: (transId: string) => txns.get(transId),
    all: () => [...txns.values()],
    /** Authorize.net settles the day's batch: every captured charge and pending refund is settled. */
    settle(at: Date) {
      const batchId = id();
      for (const t of txns.values()) {
        if (t.status === 'capturedPendingSettlement') t.status = 'settledSuccessfully';
        else if (t.status === 'refundPendingSettlement') t.status = 'refundSettledSuccessfully';
        else continue;
        t.batchId = batchId;
        t.settledAt = at.toISOString().slice(0, 19) + 'Z';
      }
    },
    /** A charge made in Authorize.net's own website (or by Movegistics): no fields of ours. */
    foreignCharge(amount: number) {
      const t: Txn = { transId: id(), type: 'charge', status: 'capturedPendingSettlement', amount, invoiceNumber: 'MG-12345', description: 'Movegistics', card: CARDS.visa, userFields: [], submitted: new Date() };
      txns.set(t.transId, t);
      return t.transId;
    },
    /** Authorize.net cannot be reached for these requests ('*' = all) until up() is called. */
    outage(...names: string[]) {
      for (const n of names.length ? names : ['*']) down.add(n);
    },
    up() {
      down.clear();
    },
    /** The next refund goes through but its answer is lost on the way back. */
    loseNextRefundAnswer() {
      loseRefundAnswer = true;
    },
    /** The next charge is held for review; set its txn(...).status to decide it. */
    holdNext() {
      holdOnce = true;
    },
    /** The next charge goes through but its answer is lost on the way back. */
    loseNextAnswer() {
      unreachableOnce = true;
    },
    /** A notification as Authorize.net would POST it, signed with the sandbox Signature Key. */
    notification(eventType: string, transId: string, notificationId = crypto.randomUUID()) {
      const body = JSON.stringify({ notificationId, eventType, eventDate: new Date().toISOString(), webhookId: 'wh-1', payload: { responseCode: 1, entityName: 'transaction', id: transId } });
      const signature = `sha512=${crypto.createHmac('sha512', FAKE_KEYS.AUTHORIZENET_SANDBOX_SIGNATURE_KEY).update(body).digest('hex').toUpperCase()}`;
      return { body, signature };
    },
    uninstall() {
      setAnetFetch(undefined);
    },
  };
}
