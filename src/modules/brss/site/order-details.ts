/**
 * One order (BRSS_OrderDetails): what it is, its items, charges, receipts and appointments, and the
 * buttons to extend, deliver, ship, give up the items or cancel (order-changes.ts). Each of the first
 * three opens its own small form in place of the details.
 */
import { withScope } from '@/core/db/scope';
import { APPOINTMENT_STATUS_LABELS, APPOINTMENT_TYPE_LABELS, ARTICLE_STATUS_LABELS, ARTICLE_TYPE_LABELS, ORDER_STATUS_LABELS, ORDER_TYPE_LABELS } from '../constants';
import { P } from '../permissions';
import { addDays, holdEnd, isClosedStatus, isStillStored } from '../rules';
import type { Appointment } from '../services/appointments';
import { today } from '../services/common';
import type { SiteCustomer } from './accounts';
import { LATE_CHANGE_POLICY, checkShip } from './booking';
import { runCheckout } from './checkout';
import { EMPTY_SHIP, EMPTY_VISIT, REQUIRED, STORAGE_TERMS, appointmentForm, pageMessages, shipHomeForm, storageOptionsForm, type Errors, type Message } from './forms';
import { html, longDay, mediumDay, usd, type Html } from './html';
import { loadOwnOrder, type OwnOrder } from './my-orders';
import { DISCARDED, allowedChanges, cancelOrder, discardItems, extensionMustWait, extensionPrice, prepareExtension, prepareShipping, scheduleDelivery, shippingPrice, type Allowed, type Priced } from './order-changes';
import { errorAnswer, formKey, messagesPart, newKey, payAndPlace, type Answer, type OrderData } from './ordering';
import { EMPTY_PAYMENT, paymentForm, paymentProblems } from './payment-form';
import { cardTransactions, receipts } from './receipts';
import { checkVisit, earliestDay } from './visit-rules';
import { draftField, mergeGroup, moveTo, parseDraft, readyToPlace, renderSteps, type Step, type WizardState } from './wizard';

const EMPTY = { view: '', term: '', prearrival: false, visit: { ...EMPTY_VISIT, time: '9 AM - 11 AM' }, ship: EMPTY_SHIP, payment: EMPTY_PAYMENT, shownCents: '' };
type Draft = typeof EMPTY;
type View = 'extend' | 'deliver' | 'ship';
const VIEWS: Record<View, { title: string; allowed: keyof Allowed; operation: string }> = {
  extend: { title: 'Extend Storage', allowed: 'extend', operation: 'Extend storage' },
  deliver: { title: 'Deliver Stored Items', allowed: 'deliver', operation: 'Schedule delivery of stored items' },
  ship: { title: 'Ship Stored Items', allowed: 'ship', operation: 'Schedule shipping of stored items to home' },
};
const PAYMENT_OF = { extend: 'Payment for additional months', ship: 'Payment for shipping' } as const;
const isView = (value: string): value is View => value in VIEWS;

export type DetailsData = OwnOrder & { forms: OrderData; minDelivery: string };

export function loadDetails(me: SiteCustomer, id: string | null, forms: OrderData): Promise<DetailsData | null> {
  return withScope(me.ctx, P.ordersRead, async (s) => {
    const data = await loadOwnOrder(s, me, id);
    if (!data) return null;
    const pickup = data.visits.filter((v) => v.type === 'pickup' && v.status !== 'cancelled' && v.day).at(-1)?.day ?? null;
    const earliest = earliestDay(data.settings);
    const after = pickup ? addDays(pickup, 1) : earliest;
    return { ...data, forms, minDelivery: after > earliest ? after : earliest };
  });
}

// ---- the details ---------------------------------------------------------------------------------

const when = (label: string, value: Html | string) => html`<p><b>${label}</b>${value}</p>`;

function facts({ order, settings }: OwnOrder): Html {
  const end = order.storageExpirationDate;
  return html`<div class="order-info">
${when('Type:', order.types.map((t) => ORDER_TYPE_LABELS[t]).join(', '))}${when('Status:', ORDER_STATUS_LABELS[order.status])}
${
  end && isStillStored({ ...order, status: 'open' })
    ? html`<p><b>Storage ends:</b>${longDay(end)} <span class="small-note">(2-week grace period until ${longDay(addDays(end, settings.storageGraceDays))})</span></p>
<p class="small-note">If your items are not delivered, we hold them until ${longDay(holdEnd(end))}, then may dispose of them. Monthly charges apply after the grace period (<a href="/BRSS_TermsAndConditions#terms-9" target="_blank">terms, section 9</a>).</p>`
    : null
}
${order.deliveredOn ? when('Delivered:', longDay(order.deliveredOn)) : null}
${order.itemsDiscardedOn ? when('Items:', `you told us on ${longDay(order.itemsDiscardedOn)} that you no longer need them.`) : null}
${order.prearrival ? html`<span style="display:block;padding-top:10px;font-style:italic;color:#e22a1c">Pre-arrival delivery scheduled</span>` : null}
</div>`;
}

const DISCARD_QUESTION = 'You are telling us you no longer need the items stored on this order, and that Big Red Shipping & Storage can throw them away.\n\nThis cannot be undone. Continue?';

function actions(allowed: Allowed): Html {
  const open = (view: View) => html`<a href="#" class="btn" data-action="open" data-arg="${view}">${VIEWS[view].title}</a>\n`;
  return html`<div class="order-actions">${allowed.extend ? open('extend') : null}${allowed.deliver ? open('deliver') : null}${allowed.ship ? open('ship') : null}
${allowed.discard ? html`<a href="#" class="btn btn-secondary" data-action="discard" data-confirm="${DISCARD_QUESTION}">I don't need my items</a>` : null}
${allowed.cancel ? html`<a href="#" class="btn btn-secondary" data-action="cancel" data-confirm="Are you sure you want to cancel the order?">Cancel Order</a>` : null}</div>`;
}

function table(title: string, widths: string[], heads: string[], rows: (string | number | null)[][]): Html | null {
  if (rows.length === 0) return null;
  return html`<h3>${title}</h3><div class="data-table-scroll"><table class="data-table items-table"><colgroup span="${heads.length}">${widths.map((w) => html`<col width="${w}" />`)}</colgroup>
<thead><tr>${heads.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead>
<tbody>${rows.map((cells) => html`<tr>${cells.map((c, i) => (i === 0 ? html`<td class="title">${c}</td>` : html`<td>${c}</td>`))}</tr>`)}</tbody></table></div><br /><br />`;
}

/** A pickup or delivery from today on can be moved or cancelled online. */
const canChange = (v: Appointment) => !!v.day && v.day >= today() && (v.type === 'pickup' || v.type === 'delivery') && !isClosedStatus(v.status);

function appointment(v: Appointment): Html {
  const address = v.building || !v.address1 ? [v.region, v.building, v.room].map((part) => part ?? '').join(', ') : html`${v.city}, ${v.zip}<br />${v.address1}${v.address2 ? `, ${v.address2}` : null}`;
  return html`<div class="appointment"><div class="date"><i class="fa fa-calendar"></i> ${mediumDay(v.day)} <i class="fa fa-clock-o"></i> ${v.timeWindow}</div>
<div class="details"><div class="colpane"><div class="col12"><div><span>Type:</span>${APPOINTMENT_TYPE_LABELS[v.type]}</div><div><span>Status:</span>${APPOINTMENT_STATUS_LABELS[v.status]}</div></div>
<div class="col12">${canChange(v) ? html`<div><a href="/BRSS_EditAppointment?id=${v.id}&amp;returnPageCode=1">Reschedule or cancel</a></div>` : null}</div></div>
<div class="address"><span>${address}</span></div></div></div>`;
}

function details(data: OwnOrder, messages: Message[]): Html {
  const { articles, lines, catalog, visits } = data;
  const productName = (id: string | null) => (id ? catalog.byId.get(id)?.name : null) ?? null;
  const items = articles.map((a) => [a.articleNumber, ARTICLE_TYPE_LABELS[a.type], productName(a.productId), a.description, a.status ? ARTICLE_STATUS_LABELS[a.status] : null]);
  const expenses = lines.map((l, i) => [String(i + 1), l.status === 'paid' ? 'Paid' : 'New', productName(l.productId) ?? l.description, usd(l.unitPriceCents), l.quantityHundredths / 100, usd(l.totalCents), articles.find((a) => a.id === l.articleId)?.articleNumber ?? null]);
  return html`<div data-complete>${facts(data)}${actions(allowedChanges(data))}
${pageMessages(messages)}<br />
${table('Items Under Management', ['15%', '20%', '22%', '25%'], ['ID', 'Type', 'Subtype', 'Description', 'Status'], items)}
${table('Expenses', ['17%', '10%', '25%', '13%', '13%', '13%'], ['ID', 'Status', 'Description', 'Price', 'Quantity', 'Amount', 'Article'], expenses)}
${receipts(data)}${cardTransactions(data)}
${visits.length > 0 ? html`<h3>Appointments</h3><style>.details .address span { width: 100% !important; }</style>${visits.map(appointment)}<p class="policy-note">${LATE_CHANGE_POLICY}</p>` : null}</div>`;
}

// ---- the three forms -------------------------------------------------------------------------------

function priceTable(price: Priced): Html {
  return html`<table class="data-table items-table"><colgroup span="3"><col width="26%" /><col width="48%" /><col /></colgroup><thead><tr><th scope="col">Item</th><th scope="col">Description</th><th scope="col">Amount</th></tr></thead>
<tbody>${price.lines.map((l) => html`<tr><td>${l.item}</td><td>${l.name}</td><td>${usd(l.unitPriceCents)}</td></tr>`)}</tbody></table>
<div><span class="nowrap"><b>Total New Amount:&nbsp;${usd(price.totalCents)}</b></span> <span class="nowrap">=&nbsp;${usd(price.subtotalCents)} (subtotal) +&nbsp;${usd(price.taxCents)} (tax)</span></div><br /><br />`;
}

const monthsOf = (d: Draft) => (STORAGE_TERMS.some((t) => t.value === d.term) ? Number(d.term) : 0);

type Pricing = { price: Priced | null; error: string | null };

function priceFor(me: SiteCustomer, d: Draft, data: OwnOrder): Promise<Pricing> | Pricing {
  if (d.view === 'extend' && monthsOf(d)) return { price: extensionPrice(data, monthsOf(d)), error: null };
  if (d.view === 'ship' && /^\d{5}/.test(d.ship.zip)) return withScope(me.ctx, P.ordersRead, async (s) => shippingPrice(s, data, d.ship.zip)).then((price) => ({ price, error: price.error }));
  return { price: null, error: null };
}

function stepsFor(d: Draft, data: DetailsData, pricing: Pricing): Step<Draft>[] {
  const { cards, fields } = data.forms;
  const payment: Step<Draft> = {
    key: 'Payment',
    name: 'Payment',
    summary: () => null,
    body: (v, errors) => html`${pricing.price ? priceTable(pricing.price) : null}${paymentForm(v.payment, errors, { cards, fields })}`,
    check: (v) => ({ messages: paymentProblems(v.payment, cards, fields, true).errors }),
  };
  if (d.view === 'extend')
    return [
      {
        key: 'StorageOptions',
        name: 'Additional Storage Term',
        summary: (v) => html`${monthsOf(v)} month(s)`,
        body: (v, errors) => storageOptionsForm(v, errors),
        check: (v) => (monthsOf(v) ? {} : { errors: { term: REQUIRED } }),
      },
      payment,
    ];
  return [
    {
      key: 'ShipHomeInfo',
      name: 'Shipping Destination',
      summary: ({ ship }) => html`${ship.state}, ${ship.city}, ${ship.zip}<br />${[ship.address1, ship.address2, ship.phone].filter(Boolean).join(', ')}`,
      body: (v, errors) => shipHomeForm(v.ship, errors, { showDate: true, minDay: today() }),
      check: (v) => {
        const errors = checkShip(v.ship, true);
        return Object.keys(errors).length > 0 || !pricing.error ? { errors } : { messages: [pricing.error] };
      },
    },
    payment,
  ];
}

function form(d: Draft, state: WizardState, data: DetailsData, pricing: Pricing, errors: Errors, messages: Message[], key: string): Html {
  const shown: Draft = { ...d, shownCents: pricing.price ? String(pricing.price.totalCents) : '' };
  const view = d.view as View;
  const body =
    view === 'deliver'
      ? html`${appointmentForm('visit', d.visit, errors, { minDay: data.minDelivery, maxDay: data.order.storageExpirationDate })}<br /><br /><a href="#" class="btn" data-action="complete" data-main>Complete changes</a>`
      : renderSteps(stepsFor(d, data, pricing), state, d, errors, 'Complete changes');
  return html`<form method="post" action="/BRSS_OrderDetails?id=${data.order.id}">${draftField(shown, state, key)}
<div class="order-action-title clearfix"><h3>${VIEWS[view].title}</h3><a href="#" class="btn btn-secondary btn-small" data-action="close">Cancel</a></div>
${pageMessages(messages)}${body}</form>`;
}

const detailsForm = (data: OwnOrder, messages: Message[]): Html => html`<form method="post" action="/BRSS_OrderDetails?id=${data.order.id}">${draftField(EMPTY, { active: '', done: [] }, newKey())}${details(data, messages)}</form>`;

export function orderDetailsPage(data: OwnOrder | null): Html {
  if (!data) return html`<div class="main order-details"><div class="wrapper"><div class="alert alert-warning">Order not found</div></div></div>`;
  return html`<div class="main order-details"><div class="wrapper">
<h1><a href="/BRSS_OrdersDashboard" class="btn btn-secondary btn-icon btn-small" aria-label="Back to my orders"><i class="fa fa-arrow-left"></i></a> Order: ${data.order.orderNumber}</h1>
<div data-region="wizard">${detailsForm(data, [])}</div></div></div>`;
}

// ---- what the buttons do -----------------------------------------------------------------------------

function posted(post: FormData, active: string, d: Draft): Draft {
  if (d.view === 'deliver') return { ...d, visit: mergeGroup(d.visit, post, 'visit', ['elevator']) };
  if (active === 'StorageOptions') return { ...d, term: String(post.get('term') ?? ''), prearrival: post.get('prearrival') === '1' };
  if (active === 'ShipHomeInfo') return { ...d, ship: mergeGroup(d.ship, post, 'ship') };
  if (active === 'Payment') return { ...d, payment: mergeGroup(d.payment, post, 'payment', ['terms']) };
  return d;
}

export async function orderDetailsAction(me: SiteCustomer, post: FormData, action: string, data: DetailsData): Promise<Answer> {
  const { id } = data.order;
  const done = async (texts: string[]): Promise<Answer> => {
    const fresh = await loadDetails(me, id, data.forms);
    return { html: fresh ? detailsForm(fresh, texts.map((text) => ({ severity: 'confirm', text }))).text : '' };
  };
  if (action === 'close') return done([]);
  if (action === 'cancel') return cancelOrder(me, id).then(() => done([]));
  if (action === 'discard') return discardItems(me, id).then(() => done([DISCARDED]));
  const key = formKey(post);
  if (action === 'open') {
    const view = String(post.get('arg') ?? '');
    if (!isView(view) || !allowedChanges(data)[VIEWS[view].allowed]) return done([]);
    const wait = view === 'extend' ? extensionMustWait(data) : null;
    if (wait) return { html: detailsForm(data, [{ severity: 'error', text: wait }]).text };
    const d: Draft = { ...EMPTY, view, prearrival: data.order.prearrival, ship: { ...EMPTY_SHIP, name: me.name } };
    return { html: form(d, { active: view === 'extend' ? 'StorageOptions' : view === 'ship' ? 'ShipHomeInfo' : 'Delivery', done: [] }, data, { price: null, error: null }, {}, [], newKey()).text };
  }
  const { draft, state: given } = parseDraft(post.get('draft') as string | null, EMPTY);
  if (!isView(draft.view)) return errorAnswer(['Please reload the page and try again.']);
  const d = posted(post, given.active ?? '', draft);
  return draft.view === 'deliver' ? deliver(me, d, data, key, done) : steps(me, post, action, d, given, data, key, done);
}

type Done = (texts: string[]) => Promise<Answer>;
const completed = (operation: string) => `"${operation}" operation completed.`;

async function deliver(me: SiteCustomer, d: Draft, data: DetailsData, key: string, done: Done): Promise<Answer> {
  const errors = checkVisit('visit', d.visit, data.forms, { address: true, minDay: data.minDelivery, maxDay: data.order.storageExpirationDate });
  if (Object.keys(errors).length > 0) return { html: form(d, { active: 'Delivery', done: [] }, data, { price: null, error: null }, errors, [], key).text };
  await scheduleDelivery(me, data.order.id, d.visit);
  return done([completed(VIEWS.deliver.operation)]);
}

async function steps(me: SiteCustomer, post: FormData, action: string, d: Draft, given: Partial<WizardState>, data: DetailsData, key: string, done: Done): Promise<Answer> {
  const view = d.view as 'extend' | 'ship';
  const pricing = await priceFor(me, d, data);
  const list = stepsFor(d, data, pricing);
  const state: WizardState = { active: list.find((s) => s.key === given.active)?.key ?? list[0].key, done: (given.done ?? []).filter((k) => list.some((s) => s.key === k)) };
  if (action === 'next' || action === 'goto') {
    const moved = moveTo(list, state, d, action === 'goto' ? String(post.get('arg') ?? '') : null);
    return { html: form(d, moved.state, data, pricing, moved.errors, moved.messages, key).text };
  }
  if (action !== 'complete' && action !== 'place') return errorAnswer(['Please reload the page and try again.']);
  const ready = readyToPlace(list, state, d);
  if (!ready.ready) return state.active === 'Payment' ? { parts: messagesPart(ready.messages) } : { html: form(d, ready.state, data, pricing, ready.errors, ready.messages, key).text };
  const { order, forms } = data;
  // What the customer saw, so a price changed meanwhile is never charged without them knowing.
  const shownCents = Number(d.shownCents) || 0;
  return payAndPlace({
    me,
    form: post,
    action,
    payment: paymentProblems(d.payment, forms.cards, forms.fields, true).payment,
    failed: `${PAYMENT_OF[view]} failed ({0})`,
    place: (cardId) =>
      runCheckout(me, {
        key,
        kind: view === 'extend' ? 'extend' : 'ship_home',
        cardId,
        prepare: (s) => (view === 'extend' ? prepareExtension(s, me, order.id, { months: monthsOf(d), prearrival: d.prearrival }, shownCents) : prepareShipping(s, me, order.id, d.ship, shownCents)),
      }),
    done: () => done([completed(VIEWS[view].operation), `${PAYMENT_OF[view]} was completed.`]),
  });
}
