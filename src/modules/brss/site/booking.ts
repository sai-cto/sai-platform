/**
 * "Create Shipping/Storage Order" (BRSS_CreateComplexOrder): choose to ship or store, then Pick Up
 * Info, the destination or the storage term, supplies and packing if wanted, insurance and the card.
 *
 * Today's charge is the supplies (their own order, with their own delivery visit) and any extra
 * insurance; storage and shipping are charged at pickup. The card is checked and kept either way.
 */
import { createAppointmentInScope } from '../services/appointments';
import { activeLines, createOrderInScope, type Order } from '../services/orders';
import type { Scope } from '@/core/db/scope';
import { computeAmounts, insurancePriceCents, maxExtraCoverCents, parseCount, suppliesOrder } from '../rules';
import type { OrderType } from '../schema';
import { feeCents } from '../services/catalog';
import { classYears, type SiteCustomer } from './accounts';
import { runCheckout, type Charge } from './checkout';
import { bookingEstimate } from './estimates';
import { EMPTY_SHIP, EMPTY_VISIT, REQUIRED, appointmentForm, checkbox, input, pageMessages, select, shipHomeForm, storageOptionsForm, suppliesForm, supplyProducts, type Errors, type Message, STORAGE_TERMS } from './forms';
import { attrs, html, mediumDay, parseUsDay, usd, type Html } from './html';
import { errorAnswer, formKey, messagesPart, newKey, payAndPlace, type Answer, type OrderData } from './ordering';
import { EMPTY_PAYMENT, paymentForm, paymentProblems } from './payment-form';
import { checkVisit, compareSlots, earliestDay, toAppointment } from './visit-rules';
import { draftField, mergeGroup, moveTo, parseDraft, readyToPlace, renderSteps, type Step, type WizardState } from './wizard';

const PERSON = { name: '', cornell: '', netId: '', classYear: '' };
const DEFAULT_TIME = '9 AM - 11 AM';
const EMPTY = {
  action: 'ship',
  started: false,
  person: PERSON,
  pick: { ...EMPTY_VISIT, time: DEFAULT_TIME },
  ship: EMPTY_SHIP,
  term: '',
  prearrival: false,
  supplies: {} as Record<string, string>,
  supply: EMPTY_VISIT,
  packing: false,
  insurance: '0',
  payment: EMPTY_PAYMENT,
};
export type Booking = typeof EMPTY;

const isStorage = (b: Booking) => b.action === 'store';
const CARD_FAILED = 'Card authorization for the shipping/storage order failed ({0})';

// ---- money shown on the page -------------------------------------------------------------------

export function supplyAmounts(quantities: Record<string, string>, data: OrderData) {
  const { items } = supplyProducts(data.catalog.products);
  const lines = items.map((p) => ({ product: p, quantity: Math.min(parseCount(quantities[p.id]), 999) })).filter((l) => l.quantity > 0);
  const deliveryFeeCents = feeCents(data.catalog, 'supplies_delivery');
  const check = suppliesOrder({ lines: lines.map((l) => ({ priceCents: l.product.priceCents, quantity: l.quantity })), deliveryFeeCents, minimumCents: data.settings.suppliesMinimumCents });
  return { lines, error: lines.length > 0 ? check.error : null, amounts: computeAmounts({ subtotalCents: check.subtotalCents, taxPercent: data.settings.taxPercent }) };
}

/** The folded step: what was chosen, with the delivery that goes with it. */
export function suppliesSummary(quantities: Record<string, string>, data: OrderData): Html {
  const { lines } = supplyAmounts(quantities, data);
  const { delivery } = supplyProducts(data.catalog.products);
  return html`${lines.length > 0 && delivery ? html`${delivery.name}: 1<br />` : null}${lines.map((l) => html`${l.product.name}: ${l.quantity}<br />`)}`;
}

function insurance(b: Booking, data: OrderData) {
  const { settings } = data;
  const typed = /^\d{1,6}$/.test(b.insurance) ? Number(b.insurance) * 100 : 0;
  const extra = typed > 0 && typed % settings.insuranceStepCents === 0 && typed <= maxExtraCoverCents(settings) ? typed : 0;
  const price = insurancePriceCents(extra, settings);
  return { extra, price, cover: settings.insuranceBaseCoverCents + extra, amounts: computeAmounts({ subtotalCents: price, taxPercent: settings.taxPercent }) };
}

const whole = (cents: number) => `$${(cents / 100).toLocaleString('en-US')}`;

function insuranceOptions(data: OrderData) {
  const { insuranceBaseCoverCents: base, insuranceStepCents: step } = data.settings;
  const options = [{ value: '0', label: `No extra insurance (items covered up to ${whole(base)})` }];
  for (let extra = step; extra <= maxExtraCoverCents(data.settings); extra += step)
    options.push({ value: String(extra / 100), label: `+${whole(extra)} cover for ${whole(insurancePriceCents(extra, data.settings))} (items covered up to ${whole(base + extra)})` });
  return options;
}

// ---- the steps -----------------------------------------------------------------------------------

const YES_NO = ['Yes', 'No'];
const line = (text: string | Html) => html`${text}<br />`;

function steps(data: OrderData): Record<string, Step<Booking>> {
  const min = earliestDay(data.settings);
  return {
    PickUpInfo: {
      key: 'PickUpInfo',
      name: 'Pick Up Info',
      summary: ({ person, pick }) => html`${line(person.cornell === 'Yes' ? `${person.name}, ${person.netId}, ${person.classYear}` : person.name)}${pick.building || !pick.address1 ? line(`${pick.region}, ${pick.building}, ${pick.room}`) : html`${line(`${pick.city}, ${pick.zip}`)}${line([pick.address1, pick.address2].filter(Boolean).join(', '))}`}${line(pick.phone)}${line(`${mediumDay(parseUsDay(pick.date))}, ${pick.time}`)}${line(`Email: ${pick.email}`)}${line(`Estimated # of boxed items: ${pick.boxes}`)}Estimated # of non-boxed items: ${pick.nonBoxed}`,
      body: ({ person, pick }, errors) => html`<div class="form-group colpane two-cols">
<div class="col12 form-stretch"><div class="form-label req">Name of Customer</div>${input('person.name', person.name, errors, { maxlength: 120, autocomplete: 'name', label: 'Name of Customer' })}</div>
<div class="col12 form-stretch"><div class="form-label req">Does customer attend Cornell?</div>${select('person.cornell', person.cornell, YES_NO, errors, { label: 'Does customer attend Cornell?' })}</div>
</div>
&nbsp;&nbsp;
<div data-cornell${attrs({ style: person.cornell === 'Yes' ? null : 'display:none' })}>
<div class="form-group colpane two-cols">
<div class="col12 form-stretch"><div class="form-label req">NetID</div>${input('person.netId', person.netId, errors, { maxlength: 20, label: 'NetID' })}</div>
<div class="col12 form-stretch"><div class="form-label req">Class Year</div>${select('person.classYear', person.classYear, classYears(), errors, { label: 'Class Year' })}</div>
</div>
&nbsp;&nbsp;
</div>
<br />
${appointmentForm('pick', pick, errors, { dateLabel: 'Pick Up Date', showItems: true, showEmail: true, minDay: min })}`,
      check: ({ person, pick }) => {
        const errors: Errors = checkVisit('pick', pick, data, { address: true, email: true, minDay: min });
        if (!person.name) errors['person.name'] = REQUIRED;
        if (!YES_NO.includes(person.cornell)) errors['person.cornell'] = REQUIRED;
        if (person.cornell === 'Yes') {
          if (!person.netId) errors['person.netId'] = REQUIRED;
          if (!classYears().includes(person.classYear)) errors['person.classYear'] = REQUIRED;
        }
        return { errors };
      },
    },
    ShippingInfo: {
      key: 'ShippingInfo',
      name: 'Shipping Destination',
      summary: ({ ship }) => html`${line(`${ship.state}, ${ship.city}, ${ship.zip}`)}${[ship.address1, ship.address2, ship.phone].filter(Boolean).join(', ')}`,
      body: ({ ship }, errors) => shipHomeForm(ship, errors),
      check: ({ ship }) => ({ errors: checkShip(ship) }),
    },
    StorageOptions: {
      key: 'StorageOptions',
      name: 'Storage Term',
      summary: (b) => html`${b.term} month(s)`,
      body: (b, errors) => storageOptionsForm(b, errors),
      check: (b) => (STORAGE_TERMS.some((t) => t.value === b.term) ? {} : { errors: { term: REQUIRED } }),
    },
    SupplyOptions: {
      key: 'SupplyOptions',
      name: 'Supply',
      optional: true,
      summary: (b) => suppliesSummary(b.supplies, data),
      body: (b, errors) => html`<p style="font-weight: bold; font-size: larger">Place order for supplies</p><br />
${suppliesForm(data.catalog.products, b.supplies, errors)}<br />
${appointmentForm('supply', b.supply, errors, { showAddress: false, dateRequired: false, supplyInfo: 'These items will be paid for when order is submitted', minDay: min, maxDay: parseUsDay(b.pick.date) })}<br />`,
      check: (b) => {
        const { lines, error } = supplyAmounts(b.supplies, data);
        if (lines.length === 0) return {};
        if (error) return { messages: ['Supplies ordered online have a $20 minimum (before tax), including the $15 delivery fee. Please add more items, or set the quantities to 0 to skip supplies.'] };
        if (!b.supply.date || !b.supply.time) return { messages: ['Supply options are not valid. If at least 1 product is selected then date and time of delivery are required'] };
        const errors = checkVisit('supply', b.supply, data, { minDay: min, place: b.pick });
        if (Object.keys(errors).length === 0 && compareSlots(b.supply, b.pick) > 0) return { messages: ['Supply delivery date and time cannot be greater than the pick up date'] };
        return { errors };
      },
    },
    PackingOptions: {
      key: 'PackingOptions',
      name: 'Packing',
      optional: true,
      summary: (b) => html`${b.packing ? 'Packing Service requested' : 'No packing requested'}`,
      body: (b) => html`<div class="form-group">${checkbox('packing', b.packing, html`<b>Packing Service</b> — Would you like BRSS Field Representatives to pack your room for an additional cost?<br /><span style="font-size: 12px;">Packing is <b>${whole(feeCents(data.catalog, 'packing'))}/hour</b>, or <b>${whole(feeCents(data.catalog, 'packing_peak'))}/hour during peak season in May</b>.</span>`)}</div>`,
      check: () => ({}),
    },
    Payment: {
      key: 'Payment',
      name: 'Payment',
      summary: () => null,
      body: (b, errors) => html`<div class="form-group insurance-choice">
<div class="form-heading">Insurance</div>
<p class="form-hint">Every item is covered up to ${whole(data.settings.insuranceBaseCoverCents)} at no extra cost. For more cover, choose it here: ${whole(data.settings.insurancePricePerStepCents)} for each extra ${whole(data.settings.insuranceStepCents)} of cover per item, up to ${whole(data.settings.insuranceBaseCoverCents + maxExtraCoverCents(data.settings))} per item. You pay once for the whole order, however many items you have.</p>
<div class="insurance-select"><span class="insurance-select-text" aria-hidden="true">${insuranceOptions(data).find((o) => o.value === b.insurance)?.label ?? insuranceOptions(data)[0].label}</span>${select('insurance', b.insurance, insuranceOptions(data), {}, { none: null, cls: 'insurance-select-native', label: 'Insurance' })}</div>
<div id="insuranceCost" style="margin-bottom: 14px">${insuranceCost(b, data)}</div>
</div>
<p class="payment_info">Storage is paid at pickup with this card. Supplies and any extra insurance are paid now. Delivery of your items is a complimentary service.</p>
${paymentForm(b.payment, errors, { cards: data.cards, fields: data.fields, fillAddress: { label: 'Use Pick Up Address', address: { address1: b.pick.address1, address2: b.pick.address2, city: b.pick.city, zip: b.pick.zip, state: 'New York', country: 'United States' } } })}
<p class="policy-note">${LATE_CHANGE_POLICY}</p>`,
      check: (b) => ({ messages: paymentProblems(b.payment, data.cards, data.fields, true).errors }),
    },
  };
}

export const LATE_CHANGE_POLICY = '48-hour policy: changes are free until 48 hours before your appointment window. After that, rescheduling is $25 plus tax, cancelling is $65 plus tax, and missing the appointment is $65 plus tax, charged to the card you booked with.';

export function checkShip(ship: Booking['ship'], needDate = false): Errors {
  const errors: Errors = {};
  for (const field of ['address1', 'state', 'city', 'zip', 'name', 'phone', ...(needDate ? ['date'] : [])] as const) if (!ship[field as keyof typeof ship]) errors[`ship.${field}`] = REQUIRED;
  if (ship.zip && !/^\d{5}(-\d{4})?$/.test(ship.zip)) errors['ship.zip'] = 'Enter a 5-digit zip code';
  if (needDate && ship.date && !parseUsDay(ship.date)) errors['ship.date'] = 'Invalid date';
  return errors;
}

function stepsFor(b: Booking, data: OrderData): Step<Booking>[] {
  const all = steps(data);
  return [all.PickUpInfo, isStorage(b) ? all.StorageOptions : all.ShippingInfo, all.SupplyOptions, all.PackingOptions, all.Payment];
}

// ---- drawing -------------------------------------------------------------------------------------

function insuranceCost(b: Booking, data: OrderData): Html | null {
  const { price, cover } = insurance(b, data);
  return price > 0 ? html`<div class="form-hint"><b>${usd(price)}</b> plus tax for the whole order, charged when you place the order. Every item we pick up on this order is covered up to ${whole(cover)}.</div>` : null;
}

const range = ([low, high]: [number, number], isRange: boolean) => (isRange ? `${usd(low)}–${usd(high)}` : usd(low));
const row = (title: string, price: string, cls?: string) => html`<tr${attrs({ class: cls ?? null })}><td class="title">${title}</td><td class="price">${price}</td></tr>`;

function summary(b: Booking, data: OrderData): Html {
  const supplies = supplyAmounts(b.supplies, data).amounts;
  const extra = insurance(b, data);
  return html`<h3>Order Summary</h3>
<table cellpadding="0" cellspacing="0" border="0"><tbody>
${row('Supplies', usd(supplies.subtotalCents))}${row('Tax', usd(supplies.taxCents))}
${extra.price > 0 ? html`<tr><td class="title" colspan="2"><b>Insurance</b></td></tr>${row(`Extra insurance, whole order (${whole(extra.cover)} per item)`, usd(extra.price))}${row('Tax', usd(extra.amounts.taxCents))}` : null}
${row('Total today', usd(supplies.totalCents + extra.amounts.totalCents), 'total')}
</tbody></table>${isStorage(b) ? storageEstimate(b, data) : null}`;
}

function storageEstimate(b: Booking, data: OrderData): Html {
  const [boxes, nonBoxed] = [parseCount(b.pick.boxes), parseCount(b.pick.nonBoxed)];
  const months = Number(b.term) || 0;
  const e = months > 0 ? bookingEstimate(months, boxes, nonBoxed, data) : null;
  const calculator = html`<a href="/BRSS_Pricing#storage-calculator" target="_blank">storage price calculator</a>`;
  const body = e
    ? html`<table cellpadding="0" cellspacing="0" border="0"><tbody>${row('Storage term', e.term.label)}${row('Storage', range(e.subtotal, e.isRange))}${row('Estimated tax', range(e.tax, e.isRange))}${row('Estimated total with tax', range(e.total, e.isRange), 'estimate-total')}</tbody></table>
<p class="small-note">Low if every box is a small box and every non-boxed item is small; high if they are all giant.</p>
<p class="storage-estimate-note">This is not charged today. We'll confirm the exact price at pickup.</p>`
    : months > 0 && boxes + nonBoxed > 0
      ? html`<p class="storage-estimate-note">We can't estimate this order online. Try our ${calculator}, or we'll confirm the price at pickup.</p>`
      : html`<p class="storage-estimate-note">${boxes + nonBoxed > 0 ? 'Choose a storage term to see an estimate' : 'Add your items to see an estimate'}, or try our ${calculator}.</p>`;
  return html`<div class="storage-estimate"><div class="storage-estimate-title">Estimated storage cost (charged at pickup)</div>${body}</div>`;
}

function chooser(b: Booking): Html {
  const radio = (value: string, text: string) => html`<tr><td><input type="radio" id="action-${value}" name="choice" value="${value}"${attrs({ checked: b.action === value })} /><label for="action-${value}"> ${text}</label></td></tr>`;
  return html`<form method="post" action="/BRSS_CreateComplexOrder">${draftField(b, { active: '', done: [] }, newKey())}
<p>For more information please look at our <a target="_blank" href="/BRSS_Services" class="link">Services</a> page.</p>
${pageMessages([])}
<div class="alert">If you would like to ship some items and store the rest, you must schedule two appointments: one shipping and one storage. You can schedule them for the same date and time and they will be completed together.</div>
<div class="alert">If you would like to schedule an appointment under 48 hours notice, please call us at (607) 524-3130 or email us at <a href="mailto:brss@studentagencies.com?Subject=" target="_top">brss@studentagencies.com</a></div>
<br />
<div class="colpane responsive"><div class="col13 id-radio-action"><div class="form-label">I want to:</div><table class="radioButtonTable"><tbody>${radio('ship', 'Ship my things')}${radio('store', 'Store my things')}</tbody></table></div></div>
<br /><br />
<a href="#" class="btn btn-primary" data-action="start" data-main data-complete>Continue</a></form>`;
}

function wizard(b: Booking, state: WizardState, data: OrderData, errors: Errors, messages: Message[], key: string): Html {
  return html`<form method="post" action="/BRSS_CreateComplexOrder">${draftField(b, state, key)}
<div class="colpane responsive waypoint-container">
<div class="col70p">${pageMessages(messages)}
${renderSteps(stepsFor(b, data), state, b, errors, 'Complete Order')}</div>
<div class="col30p waypoint-top"><div class="order-summary"><a href="#" class="btn btn-primary" data-action="complete">Complete Order</a><div id="orderSummary">${summary(b, data)}</div></div></div>
<div class="waypoint-bottom"></div>
</div></form>`;
}

export function bookingPage(): Html {
  return html`<div class="main order complex-order"><div class="wrapper"><h1>Create Shipping/<wbr />Storage Order</h1><div data-region="wizard">${chooser(EMPTY)}</div></div></div>`;
}

// ---- what the buttons do ---------------------------------------------------------------------------

/** What was typed in the open step, over what the page already knew. */
function posted(form: FormData, active: string, draft: Booking): Booking {
  const text = (name: string, fallback: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.trim().slice(0, 200) : fallback;
  };
  if (active === 'PickUpInfo') return { ...draft, person: mergeGroup(draft.person, form, 'person'), pick: mergeGroup(draft.pick, form, 'pick', ['elevator']) };
  if (active === 'ShippingInfo') return { ...draft, ship: mergeGroup(draft.ship, form, 'ship') };
  if (active === 'StorageOptions') return { ...draft, term: text('term', draft.term), prearrival: form.get('prearrival') === '1' };
  if (active === 'SupplyOptions') return { ...draft, supplies: postedQuantities(form), supply: mergeGroup(draft.supply, form, 'supply') };
  if (active === 'PackingOptions') return { ...draft, packing: form.get('packing') === '1' };
  if (active === 'Payment') return { ...draft, insurance: text('insurance', draft.insurance), payment: mergeGroup(draft.payment, form, 'payment', ['terms']) };
  return draft;
}

export function postedQuantities(form: FormData): Record<string, string> {
  return Object.fromEntries([...form.entries()].filter((e): e is [string, string] => e[0].startsWith('supplies.') && typeof e[1] === 'string' && e[1].trim() !== '').slice(0, 50).map(([name, value]) => [name.slice('supplies.'.length), String(Math.min(parseCount(value.split('.')[0]), 999))]));
}

export async function bookingAction(me: SiteCustomer, form: FormData, action: string, data: OrderData): Promise<Answer> {
  const { draft: before, state: given } = parseDraft(form.get('draft') as string | null, EMPTY);
  const key = formKey(form);
  if (action === 'start') {
    const choice = form.get('choice') === 'store' ? 'store' : 'ship';
    // The address is "Addressed To" the customer unless they say otherwise.
    const b: Booking = { ...EMPTY, action: choice, started: true, ship: { ...EMPTY_SHIP, name: me.name } };
    return { html: wizard(b, { active: 'PickUpInfo', done: [] }, data, {}, [], newKey()).text };
  }
  const list = stepsFor(before, data);
  const state: WizardState = { active: list.find((s) => s.key === given.active)?.key ?? list[0].key, done: (given.done ?? []).filter((k) => list.some((s) => s.key === k)) };
  const b = posted(form, state.active, before);
  if (action === 'refresh') return { parts: { '#orderSummary': summary(b, data).text, '#insuranceCost': insuranceCost(b, data)?.text ?? '' } };
  if (action === 'next' || action === 'goto') {
    const target = action === 'goto' ? String(form.get('arg') ?? '') : null;
    const moved = moveTo(list, state, b, target);
    return { html: wizard(tidied(b, moved.state), moved.state, data, moved.errors, moved.messages, key).text };
  }
  if (action !== 'complete' && action !== 'place') return errorAnswer(['Please reload the page and try again.']);
  const ready = readyToPlace(list, state, b);
  if (!ready.ready) {
    // On the payment step only the messages are redrawn, so a card being typed is not lost.
    if (state.active === 'Payment') return { parts: messagesPart(ready.messages) };
    return { html: wizard(b, ready.state, data, ready.errors, ready.messages, key).text };
  }
  const { payment } = paymentProblems(b.payment, data.cards, data.fields, true);
  return payAndPlace({
    me,
    form,
    action,
    payment,
    failed: CARD_FAILED,
    place: (cardId) => runCheckout(me, { key, kind: 'order', cardId, prepare: (s) => prepareBooking(s, me, b, data) }),
    done: () => ({ redirect: `/BRSS_CompleteComplexOrder?orderType=${isStorage(b) ? 1 : 0}` }),
  });
}

/** A supply delivery later than a pickup that was just moved is brought back to the pickup. */
function tidied(b: Booking, state: WizardState): Booking {
  if (!state.done.includes('PickUpInfo') || !b.supply.date || compareSlots(b.supply, b.pick) <= 0) return b;
  return { ...b, supply: { ...b.supply, date: b.pick.date, time: b.pick.time } };
}

// ---- saving ------------------------------------------------------------------------------------------

export async function chargeOf(s: Scope, order: Order): Promise<Charge | null> {
  const lines = (await activeLines(s, order.id)).filter((l) => l.status !== 'paid');
  return lines.length > 0 ? { orderId: order.id, lineIds: lines.map((l) => l.id) } : null;
}

export async function prepareBooking(s: Scope, me: SiteCustomer, b: Booking, data: OrderData) {
  const options = { placedOnline: true, awaitingPayment: true };
  const types: OrderType[] = [isStorage(b) ? 'storage' : 'ship_to_home', ...(b.packing ? (['packing'] as const) : [])];
  const person = { contactName: b.person.name, netId: b.person.cornell === 'Yes' ? b.person.netId : '', classYear: b.person.cornell === 'Yes' ? b.person.classYear : '' };
  const main = await createOrderInScope(
    s,
    {
      customerId: me.customer.id,
      types,
      netId: person.netId,
      insuranceExtra: String(insurance(b, data).extra / 100),
      ...(isStorage(b)
        ? { storageTermMonths: b.term, prearrival: b.prearrival }
        : { shipHomeName: b.ship.name, shipHomeAddress1: b.ship.address1, shipHomeAddress2: b.ship.address2, shipHomeCity: b.ship.city, shipHomeState: b.ship.state, shipHomeZip: b.ship.zip, shipHomePhone: b.ship.phone }),
    },
    options,
  );
  await createAppointmentInScope(s, main, toAppointment('pickup', b.pick, person), { quiet: true });
  const orders = [main];
  const { lines } = supplyAmounts(b.supplies, data);
  if (lines.length > 0) {
    const supplies = await createOrderInScope(s, { customerId: me.customer.id, types: ['supplies'], netId: person.netId, supplies: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })) }, options);
    // The same place as the pickup, at the time chosen for the supplies.
    await createAppointmentInScope(s, supplies, toAppointment('supplies', { ...b.pick, date: b.supply.date, time: b.supply.time, notes: b.supply.notes, boxes: '', nonBoxed: '' }, person), { quiet: true });
    orders.push(supplies);
  }
  const charges = (await Promise.all(orders.map((order) => chargeOf(s, order)))).filter((c): c is Charge => c !== null);
  return { charges, payload: { orderIds: orders.map((order) => order.id) } };
}
