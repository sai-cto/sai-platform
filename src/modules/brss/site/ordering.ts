/**
 * What the order forms share: the price list, settings and blocked days they work with, and the steps
 * from "Complete Order" to a placed order (card checked, then placed; a refused card changes nothing).
 */
import { randomUUID } from 'node:crypto';
import { withScope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { keyedLimiter } from '@/core/http/public-door';
import { BUILDINGS } from '../constants';
import { cardSetup, publishableKey } from '../payments';
import { P } from '../permissions';
import { loadCatalog, type Catalog } from '../services/catalog';
import { keepTypedCard, savedCardsOf, startTypedCard, type SavedCard } from '../services/payments';
import { loadSettings } from '../services/settings';
import type { BrssSettings } from '../settings';
import type { SiteCustomer } from './accounts';
import { WAITING_TEXT, type CheckoutResult } from './checkout';
import { siteEnvironment } from './config';
import { ITHACA_COLLEGE_DAYS, pageMessages, type Message } from './forms';
import { html, jsonForScript, type Html } from './html';
import { NEW_CARD, billingDetails, type CardFields, type PaymentDraft } from './payment-form';
import { loadUpcomingBlocked, type BlockedRow } from './visit-rules';

/** What a form button gets back (public/brss/site/customer.js). */
export type Answer = { html: string } | { redirect: string } | { parts?: Record<string, string>; key?: string; card?: object };

export type OrderData = { catalog: Catalog; settings: BrssSettings; blocked: BlockedRow[]; cards: SavedCard[]; fields: CardFields };

/** How cards are taken on the website now (payments/index.ts decides whether at all). */
export function cardFields(): CardFields {
  const environment = siteEnvironment();
  const setup = cardSetup(environment);
  const off = { kind: 'off' as const, reason: 'Card payments are not available on this website yet. Please call us at (607) 524-3130 to book.' };
  if (!setup.ok) return off;
  if (setup.processor.name === 'simulator') return { kind: 'simulator' };
  const key = publishableKey(environment);
  return key ? { kind: 'stripe', publishableKey: key, live: environment === 'live' } : off;
}

export function loadOrderData(me: SiteCustomer): Promise<OrderData> {
  const setup = cardSetup(me.ctx.environment);
  return withScope(me.ctx, P.paymentsRead, async (s) => ({
    catalog: await loadCatalog(s),
    settings: await loadSettings(s),
    blocked: await loadUpcomingBlocked(s),
    cards: setup.ok ? await savedCardsOf(s, me.customer.id, setup.processor.name) : [],
    fields: cardFields(),
  }));
}

/** The building lists, for the region dropdown's script. One per page. */
export function placesScript(): Html {
  return html`<script type="application/json" id="brss-places">${jsonForScript({ ...BUILDINGS, 'ithaca-days': ITHACA_COLLEGE_DAYS })}</script>`;
}

export const newKey = (): string => randomUUID();

export const messagesPart = (messages: Message[]): Record<string, string> => ({ '.page-messages': pageMessages(messages).text.replace(/^<div class="page-messages">|<\/div>$/g, '') });
export const errorAnswer = (texts: string[], more: { key?: string } = {}): Answer => ({ parts: messagesPart(texts.map((text) => ({ severity: 'error', text }))), ...more });

/** New cards one customer may try: enough for typing mistakes, useless for trying out stolen cards. */
const tooManyCards = keyedLimiter(12, 60 * 60_000);

export type Placing = {
  me: SiteCustomer;
  form: FormData;
  action: 'complete' | 'place';
  payment: PaymentDraft;
  /** How a refusal is worded, e.g. "Payment for the supply order failed ({0})". */
  failed: string;
  place: (cardId: string) => Promise<CheckoutResult>;
  done: () => Answer | Promise<Answer>;
};

/**
 * The form is right and the customer pressed the button. A saved card: placed at once. A new card: the
 * browser gives it to the card processor first ("card"), then comes back with "place".
 */
export async function payAndPlace(p: Placing): Promise<Answer> {
  const refuse = (reason: string) => errorAnswer([p.failed.replace('{0}', reason)], { key: newKey() });
  let cardId = p.payment.card;
  if (p.payment.card === NEW_CARD) {
    if (p.action === 'complete') {
      if (tooManyCards(p.me.customer.id)) return errorAnswer(['Too many cards were tried. Please wait an hour, or call us at (607) 524-3130.']);
      const typed = await startTypedCard(p.me.ctx, P.paymentsWrite, p.me.customer.id);
      return { card: { kind: typed.provider, clientSecret: typed.clientSecret, ref: typed.ref, billing: billingDetails(p.payment, p.me.customer.email), failed: p.failed } };
    }
    const setup = p.form.get('setup');
    if (typeof setup !== 'string' || !setup) throw new ValidationError('Please enter the card again.');
    const kept = await keepTypedCard(p.me.ctx, P.paymentsWrite, p.me.customer.id, setup);
    if (!kept.ok) return refuse(kept.reason);
    cardId = kept.card.id;
  }
  const result = await p.place(cardId);
  if (result.status === 'done') return p.done();
  if (result.status === 'waiting') return { parts: messagesPart([{ severity: 'warning', text: WAITING_TEXT }]) };
  return refuse(result.reason);
}

export const formKey = (form: FormData): string => {
  const key = form.get('key');
  return typeof key === 'string' ? key : '';
};
