/**
 * BRSS card payments (Part 2), against the real database with a FAKE Stripe client: nothing
 * leaves this machine and no card is charged. What is checked:
 *   - card payments run in Test mode only; live mode records payments as before
 *   - a new card is typed on Stripe's page; the lines are marked paid only once Stripe confirms
 *   - a saved card is charged at once, a retry never charges twice, a refusal changes nothing
 *   - an answer lost on the way is found again by the catch-up, and webhooks settle the same way
 *   - refunds go back through Stripe; Salesforce and hand-recorded payments are only recorded
 *   - late fees and overdue storage go on the saved card where the switches are on
 *   - crew may charge a card only for their own visit today, and may not refund or manage cards
 * Fake people only (example.com).
 */
import Stripe from 'stripe';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { withScope } from '@/core/db/scope';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import { runPublicIntake, runWebhookIntake } from '@/core/intake/intake';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { cardAttemptEntity, orderEntity, savedCardEntity } from '@/modules/brss/entities';
import { cardSetup, LIVE_MODE_REASON } from '@/modules/brss/payments';
import { normalizeCardEvent, setStripeForTests } from '@/modules/brss/payments/stripe';
import { P } from '@/modules/brss/permissions';
import { addDays } from '@/modules/brss/rules';
import { brssCardAttempts, brssIssues } from '@/modules/brss/schema';
import { cancelAppointment, createAppointment } from '@/modules/brss/services/appointments';
import { setAppointmentCrew } from '@/modules/brss/services/crew-assignments';
import { getCatalog } from '@/modules/brss/services/catalog';
import { today } from '@/modules/brss/services/common';
import { answerPacking, assertCanOpenVisit, payVisitByCard, visitCardOptions } from '@/modules/brss/services/crew';
import { addOrderLine, createOrder, getOrderDetail, manualProducts, recordPayment } from '@/modules/brss/services/orders';
import {
  cancelCardAttempt,
  cardOptions,
  catchUpCardAttempts,
  chargeFeeIfSwitchedOn,
  chargeOverdueStorage,
  customerCards,
  finishCardReturn,
  handleCardEvent,
  officeAccess,
  payByCard,
  refundPayment,
  removeSavedCard,
  startSavingCard,
} from '@/modules/brss/services/payments';
import { saveSettings } from '@/modules/brss/services/settings';
import { USERS, ctxFor } from './helpers';

// ---- a fake Stripe: just enough of the API, with the customer's actions as helpers ----------------

type Intent = { id: string; status: string; amount: number; amount_received: number; customer: string; metadata: Record<string, string>; payment_method: object; created: number };
function fakeStripe() {
  let n = 0;
  const run = Date.now().toString(36);
  const id = (prefix: string) => `${prefix}_fake${run}x${(n += 1)}`;
  const byKey = new Map<string, unknown>();
  const once = <T>(key: string | undefined, make: () => T): T => {
    if (key && byKey.has(key)) return byKey.get(key) as T;
    const made = make();
    if (key) byKey.set(key, made);
    return made;
  };
  // Which test card a payment method is goes by its name's start only: the rest is a random tag
  // (time in base 36), which can itself contain "mc" or other letters.
  const card = (pm: string) => ({ id: pm, type: 'card', card: { brand: 'visa', last4: pm.startsWith('pm_card_mc_') ? '4444' : '4242', exp_month: 12, exp_year: 2031 } });
  const sessions = new Map<string, { id: string; mode: string; status: string; url: string; amount: number; metadata: Record<string, string>; payment_intent: Intent | null; setup_intent: object | null }>();
  const intents: Intent[] = [];
  const refunds: { payment_intent: string; amount: number }[] = [];
  const state = { failNextCharge: false, loseNextAnswer: false, refunds, intents, sessions, detached: [] as string[] };
  const client = {
    customers: { create: async (_p: object, o?: { idempotencyKey?: string }) => once(o?.idempotencyKey, () => ({ id: id('cus') })) },
    checkout: {
      sessions: {
        create: async (p: { mode: string; line_items?: { price_data: { unit_amount: number } }[]; metadata: Record<string, string> }, o?: { idempotencyKey?: string }) =>
          once(o?.idempotencyKey, () => {
            const s = { id: id('cs'), mode: p.mode, status: 'open', url: `https://checkout.stripe.test/${n}`, amount: p.line_items?.[0]?.price_data.unit_amount ?? 0, metadata: p.metadata, payment_intent: null, setup_intent: null };
            sessions.set(s.id, s);
            return s;
          }),
        retrieve: async (sid: string) => {
          const s = sessions.get(sid);
          if (!s) throw new Stripe.errors.StripeInvalidRequestError({ message: 'No such session', type: 'invalid_request_error' } as never);
          return { ...s };
        },
        expire: async (sid: string) => {
          const s = sessions.get(sid)!;
          if (s.status !== 'open') throw new Stripe.errors.StripeInvalidRequestError({ message: 'Only open sessions can be expired.', type: 'invalid_request_error' } as never);
          s.status = 'expired';
          return { ...s };
        },
      },
    },
    paymentIntents: {
      create: async (p: { amount: number; customer: string; payment_method: string; metadata: Record<string, string> }, o?: { idempotencyKey?: string }) => {
        if (state.failNextCharge) {
          state.failNextCharge = false;
          throw new Stripe.errors.StripeConnectionError({ message: 'offline', type: 'api_error' } as never);
        }
        if (p.payment_method.startsWith('pm_card_decline_')) throw new Stripe.errors.StripeCardError({ message: 'Your card was declined.', type: 'card_error' } as never);
        const intent = once(o?.idempotencyKey, () => {
          const made: Intent = { id: id('pi'), status: 'succeeded', amount: p.amount, amount_received: p.amount, customer: p.customer, metadata: p.metadata, payment_method: card(p.payment_method), created: Math.floor(Date.now() / 1000) };
          intents.push(made);
          return made;
        });
        if (state.loseNextAnswer) {
          state.loseNextAnswer = false;
          throw new Stripe.errors.StripeConnectionError({ message: 'connection reset', type: 'api_error' } as never);
        }
        return intent;
      },
      list: (p: { customer: string }) => ({
        async *[Symbol.asyncIterator]() {
          for (const intent of intents.filter((i) => i.customer === p.customer)) yield intent;
        },
      }),
    },
    refunds: {
      create: async (p: { payment_intent: string; amount: number }, o?: { idempotencyKey?: string }) =>
        once(o?.idempotencyKey, () => {
          refunds.push(p);
          return { id: id('re'), status: 'succeeded' };
        }),
    },
    paymentMethods: { detach: async (pm: string) => void state.detached.push(pm) },
  };
  /** The customer pays on Stripe's page. */
  const pay = (url: string, pm = `pm_card_visa_${tag()}`) => {
    const s = [...sessions.values()].find((x) => x.url === url)!;
    s.status = 'complete';
    if (s.mode === 'setup') s.setup_intent = { status: 'succeeded', payment_method: card(pm) };
    else {
      s.payment_intent = { id: id('pi'), status: 'succeeded', amount: s.amount, amount_received: s.amount, customer: '', metadata: s.metadata, payment_method: card(pm), created: 0 };
    }
    return s;
  };
  return { client: client as unknown as Stripe, state, pay };
}

// ---- setup --------------------------------------------------------------------------------------

const TEST_KEY = ['sk', 'test', 'fakefakefake'].join('_');
let stripe = fakeStripe();
const saved = { key: process.env.BRSS_STRIPE_SECRET_KEY, processor: process.env.BRSS_CARD_PROCESSOR };

beforeAll(() => {
  process.env.BRSS_STRIPE_SECRET_KEY = TEST_KEY;
  process.env.BRSS_CARD_PROCESSOR = 'stripe';
});
afterEach(() => {
  stripe = fakeStripe();
  setStripeForTests(stripe.client);
});
afterAll(() => {
  setStripeForTests(undefined);
  if (saved.key === undefined) delete process.env.BRSS_STRIPE_SECRET_KEY;
  else process.env.BRSS_STRIPE_SECRET_KEY = saved.key;
  if (saved.processor === undefined) delete process.env.BRSS_CARD_PROCESSOR;
  else process.env.BRSS_CARD_PROCESSOR = saved.processor;
});
setStripeForTests(stripe.client);

const admin = () => ctxFor(USERS.brssAdmin, 'brss', 'sandbox');
const liveAdmin = () => ctxFor(USERS.brssAdmin, 'brss', 'live');
/** A crew member a manager has let into test mode ("Use test mode" in People and access). */
async function crew(): Promise<BusinessContext> {
  const live = await ctxFor(USERS.brssStaff, 'brss', 'live');
  return { ...live, environment: 'sandbox', permissions: new Set([...live.permissions, 'business.sandbox.use']) };
}

let counter = 0;
const tag = () => `${Date.now().toString(36)}c${(counter += 1)}`;
const key = () => `card-${tag()}`;

async function orderWithCharge(ctx: BusinessContext, dollars = '40') {
  const t = tag();
  const order = await createOrder(ctx, { firstName: 'Card', lastName: `Test${t}`, email: `brss.card.${t}@example.com`, types: ['storage'], storageTermMonths: '4' });
  const product = manualProducts(await getCatalog(ctx)).find((p) => p.priceCents > 0);
  if (!product) throw new Error('No demo product to charge');
  await addOrderLine(ctx, order.id, { productId: product.id, price: dollars, quantity: '1' });
  return getOrderDetail(ctx, order.id);
}

async function saveCardFor(ctx: BusinessContext, customerId: string, methodRef = `pm_card_visa_${tag()}`) {
  return withScope(ctx, P.paymentsWrite, (s) => createRecord(s, savedCardEntity, { customerId, provider: 'stripe', methodRef, brand: 'Visa', last4: '4242', expMonth: 12, expYear: 2031 }));
}

const attemptOf = (ctx: BusinessContext, id: string) => withScope(ctx, P.paymentsRead, async (s) => (await s.db.select().from(brssCardAttempts).where(and(s.where(brssCardAttempts, 'include'), eq(brssCardAttempts.id, id))))[0]);
const noVisit = async () => {
  throw new NotFoundError();
};

// ---- where card payments may run ------------------------------------------------------------------

describe('BRSS cards: where they may run', () => {
  it('runs in Test mode only, never on live data, and refuses a live key or a missing one', async () => {
    expect(cardSetup('live', { BRSS_STRIPE_SECRET_KEY: TEST_KEY } as never)).toEqual({ ok: false, reason: LIVE_MODE_REASON });
    expect(cardSetup('sandbox', { BRSS_STRIPE_SECRET_KEY: ['sk', 'live', 'x'].join('_') } as never)).toMatchObject({ ok: false, reason: expect.stringMatching(/not a test key/) });
    expect(cardSetup('sandbox', { BRSS_CARD_PROCESSOR: 'stripe' } as never)).toMatchObject({ ok: false, reason: expect.stringMatching(/missing/) });
    expect(cardSetup('sandbox', { NODE_ENV: 'production' } as never)).toMatchObject({ ok: false });
    expect(cardSetup('sandbox', { NODE_ENV: 'test' } as never)).toMatchObject({ ok: true, processor: { name: 'simulator' } });
    expect(cardSetup('sandbox', { BRSS_STRIPE_SECRET_KEY: TEST_KEY } as never)).toMatchObject({ ok: true, processor: { name: 'stripe' } });

    const live = await liveAdmin();
    const d = await orderWithCharge(live);
    await expect(payByCard(live, officeAccess(d.order.id), { key: key() })).rejects.toThrow(LIVE_MODE_REASON);
    expect(await cardOptions(live, d.order.id)).toMatchObject({ available: false, reason: LIVE_MODE_REASON });
    // Recording a payment taken another way works as before.
    const paid = await recordPayment(live, d.order.id, { method: 'cash', key: key() });
    expect(paid.payment).toMatchObject({ method: 'cash', provider: null });
  });
});

// ---- the office --------------------------------------------------------------------------------------

describe('BRSS cards: a new card on Stripe’s page (office)', () => {
  it('marks nothing paid until Stripe confirms, holds other payments meanwhile, and records once', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const due = d.due.totalCents;
    const result = await payByCard(ctx, officeAccess(d.order.id), { key: key(), saveCard: true, tip: '5' });
    expect(result.status).toBe('redirect');
    const url = result.status === 'redirect' ? result.url : '';
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    const session = [...stripe.state.sessions.values()][0];
    expect(session).toMatchObject({ mode: 'payment', amount: due + 500 });
    const attemptId = session.metadata.brssAttemptId;
    expect(await attemptOf(ctx, attemptId)).toMatchObject({ status: 'waiting', amountCents: due + 500, tipCents: 500, saveCard: true });

    // Nothing is paid yet, and no other payment can be taken while the page is open.
    let now = await getOrderDetail(ctx, d.order.id);
    expect(now.payments).toHaveLength(0);
    expect(now.lines.every((l) => l.status !== 'paid')).toBe(true);
    await expect(recordPayment(ctx, d.order.id, { method: 'cash', key: key() })).rejects.toThrow(/open on Stripe’s page/);
    await expect(payByCard(ctx, officeAccess(d.order.id), { key: key() })).rejects.toThrow(/open on Stripe’s page/);
    // Back too early: still open, and the button goes back to Stripe's page.
    expect((await finishCardReturn(ctx, attemptId, { cancelled: false, canOpenVisit: noVisit })).result).toEqual({ status: 'redirect', url });

    // The customer pays; the browser comes back. Read from Stripe, never from the address bar.
    stripe.pay(url);
    const back = await finishCardReturn(ctx, attemptId, { cancelled: false, canOpenVisit: noVisit });
    expect(back.result).toMatchObject({ status: 'paid', totalCents: due + 500, repeated: false });
    now = await getOrderDetail(ctx, d.order.id);
    expect(now.payments).toHaveLength(1);
    expect(now.payments[0]).toMatchObject({ method: 'card', provider: 'stripe', cardBrand: 'Visa', cardLast4: '4242', amountCents: due + 500, tipCents: 500 });
    expect(now.payments[0].stripeChargeRef).toMatch(/^pi_/);
    expect(now.lines.every((l) => l.status === 'paid')).toBe(true);
    expect(now.order.paidCents).toBe(due + 500);
    // The card was saved for later charges (brand and last four only).
    expect((await customerCards(ctx, d.order.customerId!)).cards).toMatchObject([{ brand: 'Visa', last4: '4242', provider: 'stripe' }]);

    // Coming back again, and the webhook arriving too, change nothing.
    expect((await finishCardReturn(ctx, attemptId, { cancelled: false, canOpenVisit: noVisit })).result).toMatchObject({ status: 'paid', repeated: true });
    expect(await handleCardEvent(ctx, normalizeCardEvent({ id: `evt_${tag()}`, type: 'checkout.session.completed', livemode: false, data: { object: { metadata: { brssAttemptId: attemptId }, payment_intent: 'pi_x' } } } as never))).toBe('paid');
    expect((await getOrderDetail(ctx, d.order.id)).payments).toHaveLength(1);
    // What was asked of Stripe stays on the books.
    await expect(withScope(ctx, P.paymentsWrite, (s) => archiveRecord(s, cardAttemptEntity, attemptId))).rejects.toThrow(/stays as the record/);
  });

  it('closes the page when the customer walks away; nothing is charged', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const result = await payByCard(ctx, officeAccess(d.order.id), { key: key() });
    expect(result.status).toBe('redirect');
    expect(await cancelCardAttempt(ctx, d.order.id)).toMatchObject({ status: 'failed' });
    const now = await getOrderDetail(ctx, d.order.id);
    expect(now.payments).toHaveLength(0);
    // The order takes payments again.
    expect((await recordPayment(ctx, d.order.id, { method: 'check', reference: '1001', key: key() })).payment.method).toBe('check');
  });

  it('“Cancel” on Stripe’s page closes it; a page paid in the meantime is recorded instead', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const r = await payByCard(ctx, officeAccess(d.order.id), { key: key() });
    const url = r.status === 'redirect' ? r.url : '';
    const attemptId = [...stripe.state.sessions.values()][0].metadata.brssAttemptId;
    stripe.pay(url);
    const back = await finishCardReturn(ctx, attemptId, { cancelled: true, canOpenVisit: noVisit });
    expect(back.result.status).toBe('paid');
  });
});

describe('BRSS cards: a saved card (office)', () => {
  it('is charged at once; the same key never charges twice; only the customer’s own card', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx, '25');
    const card = await saveCardFor(ctx, d.order.customerId!);
    const k = key();
    const first = await payByCard(ctx, officeAccess(d.order.id), { key: k, savedCardId: card.id });
    expect(first).toMatchObject({ status: 'paid', totalCents: d.due.totalCents, repeated: false });
    expect(await payByCard(ctx, officeAccess(d.order.id), { key: k, savedCardId: card.id })).toMatchObject({ status: 'paid', repeated: true });
    expect(stripe.state.intents).toHaveLength(1);
    expect(stripe.state.intents[0]).toMatchObject({ amount: d.due.totalCents, metadata: { brssAttemptId: expect.any(String) } });
    expect((await getOrderDetail(ctx, d.order.id)).payments).toHaveLength(1);

    // Another customer's card cannot be charged on this order.
    const other = await orderWithCharge(ctx, '10');
    await expect(payByCard(ctx, officeAccess(other.order.id), { key: key(), savedCardId: card.id })).rejects.toThrow(/not saved for this customer/);
  });

  it('a refused card changes nothing, and the next try takes a new key', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const card = await saveCardFor(ctx, d.order.customerId!, `pm_card_decline_${tag()}`);
    expect(await payByCard(ctx, officeAccess(d.order.id), { key: key(), savedCardId: card.id })).toEqual({ status: 'failed', reason: 'Your card was declined.' });
    const now = await getOrderDetail(ctx, d.order.id);
    expect(now.payments).toHaveLength(0);
    expect(now.lines.every((l) => l.status !== 'paid')).toBe(true);
    expect((await cardOptions(ctx, d.order.id)).recent[0]).toMatchObject({ status: 'failed', failureReason: 'Your card was declined.' });
    expect((await recordPayment(ctx, d.order.id, { method: 'cash', key: key() })).payment.method).toBe('cash');
  });

  it('an answer lost on the way is found at Stripe, never charged twice', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const card = await saveCardFor(ctx, d.order.customerId!);
    stripe.state.loseNextAnswer = true;
    const k = key();
    expect(await payByCard(ctx, officeAccess(d.order.id), { key: k, savedCardId: card.id })).toEqual({ status: 'unknown' });
    expect((await getOrderDetail(ctx, d.order.id)).payments).toHaveLength(0);
    await expect(recordPayment(ctx, d.order.id, { method: 'cash', key: key() })).rejects.toThrow(/waiting for Stripe’s answer/);
    // The retry (same form key) asks Stripe again with the same key: the same charge comes back.
    expect(await payByCard(ctx, officeAccess(d.order.id), { key: k, savedCardId: card.id })).toMatchObject({ status: 'paid' });
    expect(stripe.state.intents).toHaveLength(1);
  });

  it('the catch-up settles a charge nobody heard back about, from what Stripe has', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const card = await saveCardFor(ctx, d.order.customerId!);
    stripe.state.loseNextAnswer = true;
    await payByCard(ctx, officeAccess(d.order.id), { key: key(), savedCardId: card.id });
    const later = new Date(Date.now() + 15 * 60_000);
    expect(await catchUpCardAttempts(ctx, later)).toMatch(/settled [1-9]/);
    expect((await getOrderDetail(ctx, d.order.id)).payments).toHaveLength(1);
    expect(stripe.state.intents).toHaveLength(1);
  });

  it('the catch-up gives up on a charge that never reached Stripe, without sending it', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const card = await saveCardFor(ctx, d.order.customerId!);
    stripe.state.failNextCharge = true;
    expect(await payByCard(ctx, officeAccess(d.order.id), { key: key(), savedCardId: card.id })).toEqual({ status: 'unknown' });
    await catchUpCardAttempts(ctx, new Date(Date.now() + 15 * 60_000));
    expect(stripe.state.intents).toHaveLength(0);
    expect((await cardOptions(ctx, d.order.id)).open).toBeNull();
    expect((await getOrderDetail(ctx, d.order.id)).payments).toHaveLength(0);
  });
});

describe('BRSS cards: saving and removing a card', () => {
  it('saves a card on Stripe’s page without charging, and removes it here and at Stripe', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const customerId = d.order.customerId!;
    const r = await startSavingCard(ctx, customerId, key());
    expect(r.status).toBe('redirect');
    const url = r.status === 'redirect' ? r.url : '';
    const pm = `pm_card_mc_${tag()}`;
    stripe.pay(url, pm);
    const attemptId = [...stripe.state.sessions.values()][0].metadata.brssAttemptId;
    const back = await finishCardReturn(ctx, attemptId, { cancelled: false, canOpenVisit: noVisit });
    expect(back.attempt).toMatchObject({ purpose: 'save_card', status: 'succeeded' });
    const cards = (await customerCards(ctx, customerId)).cards;
    expect(cards).toMatchObject([{ brand: 'Visa', last4: '4444' }]);
    expect(stripe.state.intents).toHaveLength(0);
    await removeSavedCard(ctx, cards[0].id);
    expect(stripe.state.detached).toEqual([pm]);
    expect((await customerCards(ctx, customerId)).cards).toHaveLength(0);
  });
});

describe('BRSS cards: the webhook door (/api/public/hooks/brss/card-events)', () => {
  const SECRET = ['whsec', 'doortest'].join('_');
  const post = (event: object, secret = SECRET, hook = 'card-events', businessSlug = 'brss') => {
    const payload = JSON.stringify(event);
    const headers = new Headers({ 'stripe-signature': Stripe.webhooks.generateTestHeaderString({ payload, secret }) });
    return runWebhookIntake({ businessSlug, hook, payload, headers });
  };
  const saved = process.env.BRSS_STRIPE_WEBHOOK_SECRET;
  beforeAll(() => {
    process.env.BRSS_STRIPE_WEBHOOK_SECRET = SECRET;
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.BRSS_STRIPE_WEBHOOK_SECRET;
    else process.env.BRSS_STRIPE_WEBHOOK_SECRET = saved;
  });

  it('records a signed test-mode event in Test mode, and refuses anything unsigned, forged or live', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx, '30');
    const card = await saveCardFor(ctx, d.order.customerId!);
    const paid = await payByCard(ctx, officeAccess(d.order.id), { key: key(), savedCardId: card.id });
    if (paid.status !== 'paid') throw new Error('not paid');
    const refunded = (livemode = false) => ({ id: `evt_${tag()}`, type: 'charge.refunded', livemode, data: { object: { payment_intent: paid.payment.stripeChargeRef, amount_refunded: 700 } } });

    expect(await post(refunded(), ['whsec', 'forged'].join('_'))).toBe('refused');
    expect(await post(refunded(true))).toBe('refused');
    const unsigned = JSON.stringify(refunded());
    expect(await runWebhookIntake({ businessSlug: 'brss', hook: 'card-events', payload: unsigned, headers: new Headers() })).toBe('refused');
    expect((await getOrderDetail(ctx, d.order.id)).payments[0].refundedCents).toBe(0);

    expect(await post(refunded())).toBe('done');
    expect((await getOrderDetail(ctx, d.order.id)).payments[0].refundedCents).toBe(700);
  });

  it('answers only for a declared webhook: not for other intakes, other businesses or the plain intake door', async () => {
    const event = { id: `evt_${tag()}`, type: 'customer.created', livemode: false, data: { object: {} } };
    await expect(post(event, SECRET, 'nothing-here')).rejects.toThrow(NotFoundError);
    await expect(post(event, SECRET, 'website-lead', 'hhmc')).rejects.toThrow(NotFoundError); // an intake, but not a webhook
    await expect(post(event, SECRET, 'card-events', 'hhmc')).rejects.toThrow(NotFoundError);
    await expect(post(event, SECRET, 'card-events', 'no-such-business')).rejects.toThrow(NotFoundError);
    // The webhook never runs without its signature check.
    await expect(runPublicIntake({ businessSlug: 'brss', environment: 'sandbox', key: 'brss.card-events', body: normalizeCardEvent(event as never) })).rejects.toThrow(NotFoundError);
  });
});

describe('BRSS cards: refunds', () => {
  it('refunds through Stripe once, never more than was paid; hand-recorded payments are only recorded', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx, '30');
    const card = await saveCardFor(ctx, d.order.customerId!);
    const paid = await payByCard(ctx, officeAccess(d.order.id), { key: key(), savedCardId: card.id });
    if (paid.status !== 'paid') throw new Error('not paid');
    await expect(refundPayment(ctx, d.order.id, paid.payment.id, { amount: String(paid.totalCents / 100 + 1) })).rejects.toThrow(/more than is left/);
    expect(await refundPayment(ctx, d.order.id, paid.payment.id, { amount: '10', notes: 'Damaged box' })).toEqual({ throughProcessor: true, cents: 1000 });
    expect(stripe.state.refunds).toEqual([{ payment_intent: paid.payment.stripeChargeRef, amount: 1000, metadata: { source: 'brss-console' } }]);
    let now = await getOrderDetail(ctx, d.order.id);
    expect(now.payments[0]).toMatchObject({ refundedCents: 1000 });
    expect(now.payments[0].refundNotes).toContain('through Stripe');

    // A refund made in Stripe's own dashboard shows here through the webhook, once.
    const event = { id: `evt_${tag()}`, type: 'charge.refunded', livemode: false, data: { object: { payment_intent: paid.payment.stripeChargeRef, amount_refunded: 1500 } } };
    expect(await handleCardEvent(ctx, normalizeCardEvent(event as never))).toBe('refund recorded');
    expect(await handleCardEvent(ctx, normalizeCardEvent(event as never))).toBe('already handled');
    now = await getOrderDetail(ctx, d.order.id);
    expect(now.payments[0].refundedCents).toBe(1500);

    const cash = await orderWithCharge(ctx, '12');
    const recorded = await recordPayment(ctx, cash.order.id, { method: 'cash', key: key() });
    expect(await refundPayment(ctx, cash.order.id, recorded.payment.id, { amount: '2' })).toEqual({ throughProcessor: false, cents: 200 });
    expect(stripe.state.refunds).toHaveLength(1);
  });

  it('a dispute raises an issue for the managers', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const card = await saveCardFor(ctx, d.order.customerId!);
    const paid = await payByCard(ctx, officeAccess(d.order.id), { key: key(), savedCardId: card.id });
    if (paid.status !== 'paid') throw new Error('not paid');
    const event = { id: `evt_${tag()}`, type: 'charge.dispute.created', livemode: false, data: { object: { payment_intent: paid.payment.stripeChargeRef, amount: paid.totalCents, reason: 'product_not_received' } } };
    expect(await handleCardEvent(ctx, normalizeCardEvent(event as never))).toBe('issue raised');
    const issues = await withScope(ctx, P.ordersRead, (s) => s.db.select().from(brssIssues).where(and(s.where(brssIssues), eq(brssIssues.recordRef, d.order.orderNumber))));
    expect(issues[0].message).toMatch(/disputed a card payment.*product not received/);
  });
});

describe('BRSS cards: late fees and overdue storage on the saved card', () => {
  it('charges a late-change fee to the saved card only where the switch is on', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    await saveCardFor(ctx, d.order.customerId!);
    const soon = await createAppointment(ctx, d.order.id, { type: 'supplies', day: addDays(today(), 1), timeWindow: '9 AM - 11 AM', region: 'North Campus', building: 'Risley', room: '1', override: true });
    const cancelled = await cancelAppointment(ctx, soon.id, {});
    expect(cancelled.feeLineId).toBeTruthy();
    // Off (the default): the fee stays unpaid.
    expect(await chargeFeeIfSwitchedOn(ctx, P.appointmentsManage, cancelled.orderId, cancelled.feeLineId)).toBeNull();
    await saveSettings(ctx, { chargeFeesToSavedCard: true });
    try {
      const message = await chargeFeeIfSwitchedOn(ctx, P.appointmentsManage, cancelled.orderId, cancelled.feeLineId);
      expect(message).toMatch(/charged to the saved card/);
      const now = await getOrderDetail(ctx, d.order.id);
      const fee = now.lines.find((l) => l.id === cancelled.feeLineId)!;
      expect(fee.status).toBe('paid');
      // Only the fee: the earlier charge is still unpaid.
      expect(now.lines.filter((l) => l.status !== 'paid')).toHaveLength(1);
      // Asked again (a retry), nothing more is charged.
      expect(await chargeFeeIfSwitchedOn(ctx, P.appointmentsManage, cancelled.orderId, cancelled.feeLineId)).toMatch(/charged/);
      expect(stripe.state.intents).toHaveLength(1);

      // No saved card: it stays unpaid and says why.
      const bare = await orderWithCharge(ctx);
      const visitB = await createAppointment(ctx, bare.order.id, { type: 'supplies', day: addDays(today(), 1), timeWindow: '9 AM - 11 AM', region: 'North Campus', building: 'Risley', room: '1', override: true });
      const late = await cancelAppointment(ctx, visitB.id, {});
      expect(await chargeFeeIfSwitchedOn(ctx, P.appointmentsManage, late.orderId, late.feeLineId)).toMatch(/not charged to a card \(no saved card.*stays unpaid/);
      const after = await getOrderDetail(ctx, bare.order.id);
      expect(after.lines.find((l) => l.id === late.feeLineId)?.status).not.toBe('paid');
    } finally {
      await saveSettings(ctx, { chargeFeesToSavedCard: false });
    }
  });

  it('charges the monthly overdue storage fee to the saved card once a month, and raises an issue without a card', async () => {
    const ctx = await admin();
    const t = tag();
    const order = await createOrder(ctx, { firstName: 'Over', lastName: `Due${t}`, email: `brss.overdue.${t}@example.com`, types: ['storage'], storageTermMonths: '4' });
    const ended = addDays(today(), -20); // storage ended 20 days ago: past the 14-day grace period
    await withScope(ctx, P.ordersWrite, (s) => updateRecord(s, orderEntity, order.id, { storageEffectiveDate: addDays(ended, -120), storageExpirationDate: ended }));
    // $200 paid on the order: the monthly fee is a quarter, $50, plus tax.
    const product = manualProducts(await getCatalog(ctx)).find((p) => p.priceCents > 0)!;
    await addOrderLine(ctx, order.id, { productId: product.id, price: '185.19', quantity: '1' });
    await recordPayment(ctx, order.id, { method: 'cash', key: key() });
    const paidCents = (await getOrderDetail(ctx, order.id)).order.paidCents;

    // Off (the default): nothing happens.
    expect(await chargeOverdueStorage(ctx)).toBe('switched off');
    await saveSettings(ctx, { chargeOverdueStorage: true });
    try {
      // Without a saved card: the fee goes on unpaid and the managers get an issue.
      expect(await chargeOverdueStorage(ctx)).toMatch(/charged 0, left unpaid [1-9]/);
      let now = await getOrderDetail(ctx, order.id);
      const fee = now.lines.find((l) => l.kind === 'overdue_storage')!;
      expect(fee).toMatchObject({ status: 'new', totalCents: Math.round(paidCents / 4) });
      expect(now.order.overdueMonthsCharged).toBe(1);
      const issues = await withScope(ctx, P.ordersRead, (s) => s.db.select().from(brssIssues).where(and(s.where(brssIssues), eq(brssIssues.recordRef, order.orderNumber))));
      expect(issues[0].message).toMatch(/Overdue storage not charged.*no saved card/);
      // The same day again: that month is already counted.
      await chargeOverdueStorage(ctx);
      now = await getOrderDetail(ctx, order.id);
      expect(now.lines.filter((l) => l.kind === 'overdue_storage')).toHaveLength(1);

      // With a card, next month is charged to it.
      await saveCardFor(ctx, order.customerId!);
      const nextMonth = new Date(Date.now() + 31 * 86_400_000);
      await chargeOverdueStorage(ctx, nextMonth);
      now = await getOrderDetail(ctx, order.id);
      const fees = now.lines.filter((l) => l.kind === 'overdue_storage');
      expect(fees.map((l) => l.status).sort()).toEqual(['new', 'paid']);
      expect(now.order.overdueMonthsCharged).toBe(2);

    } finally {
      await saveSettings(ctx, { chargeOverdueStorage: false });
    }

    // Live mode: never charged here.
    expect(await chargeOverdueStorage(await liveAdmin())).toBe('card payments not available here');
  });
});

// ---- crew ----------------------------------------------------------------------------------------------

describe('BRSS cards: crew access limits', () => {
  async function todaysVisit() {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const visit = await createAppointment(ctx, d.order.id, { type: 'supplies', day: today(), timeWindow: '9 AM - 11 AM', region: 'North Campus', building: 'Risley', room: '1', override: true });
    await setAppointmentCrew(ctx, visit.id, [(await crew()).actor.id!]);
    return { d, visit };
  }

  it('crew charge a card for the visit in front of them, and the visit completes when paid', async () => {
    const { d, visit } = await todaysVisit();
    const staff = await crew();
    expect(await visitCardOptions(staff, visit.id)).toMatchObject({ available: true, cards: [] });
    const r = await payVisitByCard(staff, visit.id, { key: key(), saveCard: true });
    expect(r.status).toBe('redirect');
    stripe.pay(r.status === 'redirect' ? r.url : '');
    const attemptId = [...stripe.state.sessions.values()][0].metadata.brssAttemptId;
    const back = await finishCardReturn(staff, attemptId, { cancelled: false, canOpenVisit: assertCanOpenVisit });
    expect(back.result).toMatchObject({ status: 'paid' });
    const now = await getOrderDetail(await admin(), d.order.id);
    expect(now.payments[0]).toMatchObject({ provider: 'stripe', appointmentId: visit.id });
    expect(now.appointments.find((a) => a.id === visit.id)?.status).toBe('completed');
  });

  it('crew may not take an office payment, refund, see or manage saved cards, or open another visit’s card page', async () => {
    const staff = await crew();
    const ctx = await admin();
    const { d, visit } = await todaysVisit();
    await expect(payByCard(staff, officeAccess(d.order.id), { key: key() })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cardOptions(staff, d.order.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(customerCards(staff, d.order.customerId!)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(startSavingCard(staff, d.order.customerId!, key())).rejects.toBeInstanceOf(ForbiddenError);
    const card = await saveCardFor(ctx, d.order.customerId!);
    await expect(removeSavedCard(staff, card.id)).rejects.toBeInstanceOf(ForbiddenError);
    const paid = await payVisitByCard(staff, visit.id, { key: key(), savedCardId: card.id });
    if (paid.status !== 'paid') throw new Error('not paid');
    await expect(refundPayment(staff, d.order.id, paid.payment.id, { amount: '1' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cancelCardAttempt(staff, d.order.id)).rejects.toBeInstanceOf(ForbiddenError);

    // An office payment's card page: crew cannot open its result.
    const other = await orderWithCharge(ctx);
    const office = await payByCard(ctx, officeAccess(other.order.id), { key: key() });
    const officeAttempt = [...stripe.state.sessions.values()].find((s) => s.url === (office.status === 'redirect' ? office.url : ''))!.metadata.brssAttemptId;
    await expect(finishCardReturn(staff, officeAttempt, { cancelled: false, canOpenVisit: assertCanOpenVisit })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('crew cannot charge a card for a visit on another day', async () => {
    const ctx = await admin();
    const d = await orderWithCharge(ctx);
    const later = await createAppointment(ctx, d.order.id, { type: 'supplies', day: addDays(today(), 3), timeWindow: '9 AM - 11 AM', region: 'North Campus', building: 'Risley', room: '1', override: true });
    const staff = await crew();
    await expect(payVisitByCard(staff, later.id, { key: key() })).rejects.toBeInstanceOf(NotFoundError);
    await expect(visitCardOptions(staff, later.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('a pickup must have its packing answer before crew can charge a card', async () => {
    const ctx = await admin();
    const t = tag();
    const order = await createOrder(ctx, { firstName: 'Pick', lastName: `Up${t}`, email: `brss.pick.${t}@example.com`, types: ['storage'], storageTermMonths: '4' });
    const pickup = await createAppointment(ctx, order.id, { type: 'pickup', day: today(), timeWindow: '9 AM - 11 AM', region: 'North Campus', building: 'Risley', room: '1', override: true });
    await setAppointmentCrew(ctx, pickup.id, [(await crew()).actor.id!]);
    const product = manualProducts(await getCatalog(ctx)).find((p) => p.priceCents > 0)!;
    await addOrderLine(ctx, order.id, { productId: product.id, quantity: '1' });
    const staff = await crew();
    await expect(payVisitByCard(staff, pickup.id, { key: key() })).rejects.toThrow(/packing question/);
    await answerPacking(staff, pickup.id, { answer: 'no' });
    expect((await payVisitByCard(staff, pickup.id, { key: key() })).status).toBe('redirect');
  });
});
