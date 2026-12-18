/**
 * The two shorter order forms: "Create Supply Order" (BRSS_CreateSupplyOrder: boxes and tape, paid
 * now and delivered) and "Create Packing Order" (BRSS_CreatePackingOrder: the card is checked and
 * kept, packing is charged after the visit).
 */
import type { Scope } from '@/core/db/scope';
import { parseCount } from '../rules';
import { createAppointmentInScope } from '../services/appointments';
import { createOrderInScope } from '../services/orders';
import type { SiteCustomer } from './accounts';
import { LATE_CHANGE_POLICY, chargeOf, postedQuantities, supplyAmounts } from './booking';
import { runCheckout, type Charge } from './checkout';
import { EMPTY_VISIT, appointmentForm, input, pageMessages, suppliesForm, supplyProducts, type Errors, type Message } from './forms';
import { html, mediumDay, parseUsDay, usd, type Html } from './html';
import { errorAnswer, formKey, messagesPart, newKey, payAndPlace, type Answer, type OrderData } from './ordering';
import { EMPTY_PAYMENT, paymentForm, paymentProblems } from './payment-form';
import { checkVisit, earliestDay, toAppointment } from './visit-rules';
import { draftField, mergeGroup, moveTo, parseDraft, readyToPlace, renderSteps, type Step, type WizardState } from './wizard';

export type SmallKind = 'supplies' | 'packing';
const EMPTY = { supplies: {} as Record<string, string>, visit: { ...EMPTY_VISIT, time: '9 AM - 11 AM' }, hours: '', payment: EMPTY_PAYMENT };
type Draft = typeof EMPTY;

const TEXT = {
  supplies: { path: '/BRSS_CreateSupplyOrder', title: 'Create Supply Order', failed: 'Payment for the supply order failed ({0})', done: ['"Create the supply order" operation completed.', 'Payment for the supply order was completed.'] },
  packing: { path: '/BRSS_CreatePackingOrder', title: 'Create Packing Order', failed: 'Card authorization for the packing order failed ({0})', done: ['"Create the packing order" operation completed.', 'Card authorization for the packing order was completed.'] },
} as const;

export const smallTitle = (kind: SmallKind): string => TEXT[kind].title;

function visitSummary({ visit: v }: Draft): Html {
  const place = v.building || !v.address1 ? `${v.region}, ${v.building}${v.room ? `, room ${v.room}` : ''}` : `${[v.address1, v.address2].filter(Boolean).join(', ')}, ${v.city}, ${v.zip}`;
  return html`${place}<br />${mediumDay(parseUsDay(v.date))}, ${v.time}`;
}

function stepsFor(kind: SmallKind, data: OrderData): Step<Draft>[] {
  const min = earliestDay(data.settings);
  const visit = (key: string, name: string): Step<Draft> => ({
    key,
    name,
    summary: visitSummary,
    body: (d, errors) => appointmentForm('visit', d.visit, errors, { minDay: min }),
    check: (d) => ({ errors: checkVisit('visit', d.visit, data, { address: true, minDay: min }) }),
  });
  const payment: Step<Draft> = {
    key: 'Payment',
    name: 'Payment',
    summary: () => null,
    body: (d, errors) => paymentForm(d.payment, errors, { cards: data.cards, fields: data.fields }),
    check: (d) => ({ messages: paymentProblems(d.payment, data.cards, data.fields, true).errors }),
  };
  if (kind === 'supplies')
    return [
      {
        key: 'Supplies',
        name: 'Supplies',
        summary: (d) => html`${supplyAmounts(d.supplies, data).lines.map((l) => html`${l.product.name}: ${l.quantity}<br />`)}`,
        body: (d, errors) => suppliesForm(data.catalog.products, d.supplies, errors),
        check: (d) => {
          const { lines, error } = supplyAmounts(d.supplies, data);
          if (lines.length === 0) return { messages: ['You must select at least 1 product.'] };
          return error ? { messages: ['Online supply orders have a $20 minimum (before tax), including the $15 delivery fee. Please add more items.'] } : {};
        },
      },
      visit('Delivery', 'Delivery Information'),
      payment,
    ];
  return [
    visit('LocationInfo', 'Location Information'),
    {
      key: 'PackingOptions',
      name: 'Packing Options',
      summary: (d) => (d.hours ? html`Estimated Number of Hours: ${d.hours}` : null),
      body: (d, errors) => html`<div class="form-group"><div class="form-label hor">Estimated Number of Hours</div><div class="overflow"><span class="hours-price">${input('hours', d.hours, errors, { type: 'number', cls: 's4', label: 'Estimated Number of Hours' })}</span></div></div>`,
      check: (d) => (d.hours === '' || (/^\d{1,2}(\.\d{1,2})?$/.test(d.hours) && Number(d.hours) <= 48) ? {} : { errors: { hours: 'Invalid number' } }),
    },
    payment,
  ];
}

function summary(kind: SmallKind, d: Draft, data: OrderData): Html | null {
  if (kind === 'packing') return null;
  const { amounts } = supplyAmounts(d.supplies, data);
  const row = (title: string, cents: number, cls = '') => html`<tr class="${cls}"><td class="title">${title}</td><td class="price">${usd(cents)}</td></tr>`;
  return html`<h3>Order Summary</h3><table cellpadding="0" cellspacing="0" border="0"><tbody>${row('Items', amounts.subtotalCents)}${row('Tax', amounts.taxCents)}${row('Order Total', amounts.totalCents, 'total')}</tbody></table>`;
}

function draw(kind: SmallKind, d: Draft, state: WizardState, data: OrderData, errors: Errors, messages: Message[], key: string): Html {
  return html`<form method="post" action="${TEXT[kind].path}">${draftField(d, state, key)}
<div class="colpane responsive waypoint-container">
<div class="col70p">${pageMessages(messages)}
${renderSteps(stepsFor(kind, data), state, d, errors, 'Complete Order')}
${kind === 'packing' ? html`<p class="policy-note">${LATE_CHANGE_POLICY}</p>` : null}</div>
<div class="col30p waypoint-top"><div class="order-summary"><a href="#" class="btn btn-primary" data-action="complete">Complete Order</a><div id="orderSummary">${summary(kind, d, data)}</div></div></div>
<div class="waypoint-bottom"></div>
</div></form>`;
}

export function smallOrderPage(kind: SmallKind, data: OrderData): Html {
  const steps = stepsFor(kind, data);
  const sells = kind === 'packing' || supplyProducts(data.catalog.products).items.length > 0;
  return html`<div class="main order supply-order"><div class="wrapper"><h1>${TEXT[kind].title}</h1>${
    sells
      ? html`<div data-region="wizard">${draw(kind, EMPTY, { active: steps[0].key, done: [] }, data, {}, [], newKey())}</div>`
      : html`<div class="alert alert-warning">New order cannot be created: no available products found.<br />Please communicate to our sales representative.</div>`
  }</div></div>`;
}

function posted(form: FormData, active: string, d: Draft): Draft {
  if (active === 'Supplies') return { ...d, supplies: postedQuantities(form) };
  if (active === 'Delivery' || active === 'LocationInfo') return { ...d, visit: mergeGroup(d.visit, form, 'visit', ['elevator']) };
  if (active === 'PackingOptions') return { ...d, hours: String(form.get('hours') ?? '').trim().slice(0, 10) };
  if (active === 'Payment') return { ...d, payment: mergeGroup(d.payment, form, 'payment', ['terms']) };
  return d;
}

export async function smallOrderAction(kind: SmallKind, me: SiteCustomer, form: FormData, action: string, data: OrderData): Promise<Answer> {
  const { draft, state: given } = parseDraft(form.get('draft') as string | null, EMPTY);
  const key = formKey(form);
  const steps = stepsFor(kind, data);
  const state: WizardState = { active: steps.find((s) => s.key === given.active)?.key ?? steps[0].key, done: (given.done ?? []).filter((k) => steps.some((s) => s.key === k)) };
  const d = posted(form, state.active, draft);
  if (action === 'next' || action === 'goto') {
    const moved = moveTo(steps, state, d, action === 'goto' ? String(form.get('arg') ?? '') : null);
    return { html: draw(kind, d, moved.state, data, moved.errors, moved.messages, key).text };
  }
  if (action !== 'complete' && action !== 'place') return errorAnswer(['Please reload the page and try again.']);
  const ready = readyToPlace(steps, state, d);
  if (!ready.ready) return state.active === 'Payment' ? { parts: messagesPart(ready.messages) } : { html: draw(kind, d, ready.state, data, ready.errors, ready.messages, key).text };
  return payAndPlace({
    me,
    form,
    action,
    payment: paymentProblems(d.payment, data.cards, data.fields, true).payment,
    failed: TEXT[kind].failed,
    place: (cardId) => runCheckout(me, { key, kind: 'order', cardId, prepare: (s) => prepare(s, kind, me, d, data) }),
    done: () => ({ html: html`<div data-complete>${pageMessages(TEXT[kind].done.map((text) => ({ severity: 'confirm', text })))}<br /><a href="/BRSS_OrdersDashboard" class="btn">Go to my dashboard</a></div>`.text }),
  });
}

async function prepare(s: Scope, kind: SmallKind, me: SiteCustomer, d: Draft, data: OrderData) {
  const options = { placedOnline: true, awaitingPayment: true };
  const { lines } = supplyAmounts(d.supplies, data);
  const order = await createOrderInScope(
    s,
    { customerId: me.customer.id, types: [kind], ...(kind === 'supplies' ? { supplies: lines.map((l) => ({ productId: l.product.id, quantity: parseCount(l.quantity) })) } : {}) },
    options,
  );
  await createAppointmentInScope(s, order, toAppointment(kind, d.visit, { contactName: me.name, contactEmail: me.customer.email ?? '', classYear: me.profile?.classYear ?? '', packingEstimateHours: kind === 'packing' ? d.hours : '' }), { quiet: true });
  const charge: Charge | null = await chargeOf(s, order);
  return { charges: charge ? [charge] : [], payload: { orderIds: [order.id] } };
}
