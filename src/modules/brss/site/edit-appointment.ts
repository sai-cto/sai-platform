/**
 * "Reschedule or cancel" (BRSS_EditAppointment): customers move or cancel their own pickup or delivery.
 * Free until 48 hours before it starts; inside that, the late fee (plus tax) is shown first and charged
 * first: to the saved card, or to a card typed here when there is none or it was refused. When the card
 * fails nothing changes.
 */
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { APPOINTMENT_TYPE_LABELS } from '../constants';
import { P } from '../permissions';
import { addDays, appointmentStart, feeWithTaxCents, hasStarted, isClosedStatus, lateChangeFor } from '../rules';
import { checkDateRules, findAppointment, type Appointment } from '../services/appointments';
import { feeCents } from '../services/catalog';
import { blankToNull, isUuid, today } from '../services/common';
import { addLine, recalcOrder } from '../services/orders';
import type { SiteCustomer } from './accounts';
import { LATE_CHANGE_POLICY } from './booking';
import { WAITING_TEXT, runCheckout, type MovePayload, type Prepared } from './checkout';
import { EMPTY_VISIT, appointmentForm, pageMessages, type Errors, type Message } from './forms';
import { html, parseUsDay, slotText, usDay, usd, type Html } from './html';
import { loadOwnOrder, type OwnOrder } from './my-orders';
import { lockOwnOrder } from './order-changes';
import { errorAnswer, formKey, messagesPart, newKey, payAndPlace, type Answer, type OrderData } from './ordering';
import { EMPTY_PAYMENT, NEW_CARD, paymentForm, paymentProblems } from './payment-form';
import { checkVisit, earliestDay } from './visit-rules';
import { draftField, mergeGroup, parseDraft } from './wizard';

const EMPTY = { mode: 'edit', typeCard: false, fromDay: '', fromWindow: '', shownCents: '', visit: EMPTY_VISIT, payment: EMPTY_PAYMENT };
type Draft = typeof EMPTY;

const TEXT = {
  notAllowed: 'This appointment can no longer be changed online. Please call us.',
  futureDate: 'Please choose a date after today.',
  nothingChanged: 'Please choose a different date or time.',
  alreadyChanged: 'This appointment was already changed. Please reload the page to see it.',
  feeChanged: 'Your appointment is now less than 48 hours away, so a late fee applies. Please reload the page to see it. Nothing has been changed.',
  cardFailed: 'Your card could not be charged ({0}). Nothing has been changed. Please enter another card and try again.',
} as const;

type Kind = 'reschedule' | 'cancel';
type Fees = { late: boolean; reschedule: number; cancel: number };
export type VisitData = OwnOrder & { visit: Appointment; minDay: string; forms: OrderData };

const editable = (v: Appointment, now = new Date()) => (v.type === 'pickup' || v.type === 'delivery') && !isClosedStatus(v.status) && !hasStarted(now, appointmentStart(v.day, v.timeWindow));

function feesOf(visit: Appointment, { catalog, settings }: OwnOrder, now = new Date()): Fees {
  const fee = (role: 'late_reschedule' | 'late_cancel') => lateChangeFor({ now, day: visit.day, window: visit.timeWindow, lateHours: settings.lateChangeHours, feeCents: feeCents(catalog, role) });
  return { late: fee('late_reschedule').late, reschedule: fee('late_reschedule').feeCents, cancel: fee('late_cancel').feeCents };
}

/** The customer's own visit with its order, or null. */
export function loadVisit(me: SiteCustomer, id: string | null, forms: OrderData): Promise<VisitData | null> {
  if (!isUuid(id)) return Promise.resolve(null);
  return withScope(me.ctx, P.ordersRead, async (s) => {
    const visit = await findAppointment(s, id).catch(() => null);
    const data = visit?.orderId ? await loadOwnOrder(s, me, visit.orderId) : null;
    if (!visit || !data) return null;
    const earliest = earliestDay(data.settings);
    // A storage delivery has to come after the order's latest pickup.
    const pickup = visit.type === 'delivery' && data.order.types.includes('storage') ? (data.visits.filter((v) => v.type === 'pickup' && v.status !== 'cancelled' && v.day).at(-1)?.day ?? null) : null;
    const after = addDays(pickup && pickup > today() ? pickup : today(), 1);
    return { ...data, visit, forms, minDay: after > earliest ? after : earliest };
  });
}

// ---- drawing ---------------------------------------------------------------------------------------

function draw(d: Draft, data: VisitData, errors: Errors, messages: Message[], key: string): Html {
  const { visit, settings, forms } = data;
  const fees = feesOf(visit, data);
  const kind: Kind = d.mode === 'cancel' ? 'cancel' : 'reschedule';
  const fee = fees[kind];
  const total = feeWithTaxCents(fee, settings.taxPercent);
  const card = forms.cards[0];
  const typeCard = fee > 0 && (d.typeCard || !card);
  const charged = typeCard ? '' : ` It will be charged to your ${card?.brand} ending ${card?.last4}${kind === 'reschedule' ? ' when you save' : ''}.`;
  const warning = (doing: string) => html`<div class="alert alert-warning">Your appointment starts within ${settings.lateChangeHours} hours, so ${doing} now costs <strong>${usd(total)}</strong> (including tax).${charged}</div>`;
  const cardForm = typeCard ? html`<br /><div class="form-heading">Card for the late fee</div>${paymentForm(d.payment, {}, { cards: forms.cards, fields: forms.fields, showTerms: false })}` : null;
  const shown: Draft = { ...d, typeCard, shownCents: String(total) };
  return html`<form method="post" action="/BRSS_EditAppointment?id=${visit.id}" data-complete>${draftField(shown, { active: '', done: [] }, key)}${pageMessages(messages)}
${
  kind === 'reschedule'
    ? html`<h3>Pick a new date and time</h3>${fee > 0 ? warning('moving it') : null}
${appointmentForm('visit', d.visit, errors, { showAddress: false, dateLabel: 'New date', minDay: data.minDay })}${cardForm}
<br /><br /><a href="#" class="btn" data-action="complete" data-main${fee > 0 ? html` data-confirm="You will be charged the late reschedule fee. Continue?"` : null}>${fee > 0 ? 'Pay the fee and reschedule' : 'Save new time'}</a>
&nbsp;&nbsp; <a href="#" class="btn btn-secondary" data-action="startCancel">Cancel this appointment instead</a>`
    : html`<h3>Cancel this appointment?</h3><p>${slotText(visit.day, visit.timeWindow)}</p>${fee > 0 ? warning('cancelling') : html`<div><p>There is no charge for cancelling now.</p></div>`}${cardForm}
<br /><a href="#" class="btn" data-action="complete" data-main data-confirm="Cancel this appointment?">${fee > 0 ? 'Pay the fee and cancel' : 'Yes, cancel it'}</a>
&nbsp;&nbsp; <a href="#" class="btn btn-secondary" data-action="keep">Keep my appointment</a>`
}</form>`;
}

const start = (visit: Appointment): Draft => ({ ...EMPTY, fromDay: visit.day ?? '', fromWindow: visit.timeWindow ?? '', visit: { ...EMPTY_VISIT, date: usDay(visit.day), time: visit.timeWindow ?? '', notes: visit.notes ?? '' } });

export function editAppointmentPage(data: VisitData | null, fromOrder: boolean): Html {
  const back = data && fromOrder ? html`<a href="/BRSS_OrderDetails?id=${data.order.id}" class="btn btn-secondary btn-small"><i class="fa fa-arrow-left"></i> Back to Order Details</a>` : html`<a href="/BRSS_OrdersDashboard" class="btn btn-secondary btn-small"><i class="fa fa-arrow-left"></i> Back to Dashboard</a>`;
  return html`<div class="main edit-appointment"><div class="wrapper">${back}<br /><br />
${
  data
    ? html`<h1>${APPOINTMENT_TYPE_LABELS[data.visit.type]} appointment</h1><p><strong>Currently booked:</strong> ${slotText(data.visit.day, data.visit.timeWindow)}</p>
<p class="policy-note">${LATE_CHANGE_POLICY}</p>
${editable(data.visit) ? html`<div data-region="appointment">${draw(start(data.visit), data, {}, [], newKey())}</div>` : html`<div class="alert alert-warning">${TEXT.notAllowed}</div>`}`
    : html`<div class="alert alert-error">Appointment not found.</div>`
}</div></div>`;
}

// ---- what the buttons do -----------------------------------------------------------------------------

export async function editAppointmentAction(me: SiteCustomer, post: FormData, action: string, data: VisitData): Promise<Answer> {
  const { draft } = parseDraft(post.get('draft') as string | null, EMPTY);
  const key = formKey(post);
  const kept = { date: draft.visit.date, time: draft.visit.time, notes: draft.visit.notes };
  const visit = draft.mode === 'cancel' ? { ...draft.visit, ...kept } : mergeGroup(draft.visit, post, 'visit');
  const d: Draft = { ...draft, visit, payment: mergeGroup(draft.payment, post, 'payment') };
  if (!editable(data.visit)) return errorAnswer([TEXT.notAllowed]);
  if (action === 'startCancel' || action === 'keep') return { html: draw({ ...d, mode: action === 'keep' ? 'edit' : 'cancel' }, data, {}, [], key).text };
  if (action !== 'complete' && action !== 'place') return errorAnswer(['Please reload the page and try again.']);
  if (d.fromDay !== (data.visit.day ?? '') || d.fromWindow !== (data.visit.timeWindow ?? '')) return errorAnswer([TEXT.alreadyChanged]);
  const kind: Kind = d.mode === 'cancel' ? 'cancel' : 'reschedule';
  if (kind === 'reschedule') {
    const problem = checkNewSlot(d, data);
    if (problem) return d.typeCard || problem.message ? errorAnswer(problem.message ? [problem.message] : Object.values(problem.errors)) : { html: draw(d, data, problem.errors, [], key).text };
  }
  return save(me, post, action, kind, d, data, key);
}

function checkNewSlot(d: Draft, data: VisitData): { message?: string; errors: Errors } | null {
  const day = parseUsDay(d.visit.date);
  if (day && day <= today()) return { message: TEXT.futureDate, errors: {} };
  if (day === data.visit.day && d.visit.time === data.visit.timeWindow) return { message: TEXT.nothingChanged, errors: {} };
  const { region, building } = data.visit;
  const errors = checkVisit('visit', d.visit, data.forms, { minDay: data.minDay, place: { region: region ?? '', building: building ?? '' } });
  return Object.keys(errors).length > 0 ? { errors } : null;
}

async function save(me: SiteCustomer, post: FormData, action: 'complete' | 'place', kind: Kind, d: Draft, data: VisitData, key: string): Promise<Answer> {
  const total = feeWithTaxCents(feesOf(data.visit, data)[kind], data.settings.taxPercent);
  if (String(total) !== d.shownCents && total > 0) return errorAnswer([TEXT.feeChanged]);
  const charged = total > 0 ? ` A ${usd(total)} late fee was charged to your card.` : '';
  const text = kind === 'cancel' ? 'Your appointment has been cancelled.' : `Your appointment has been moved to ${slotText(parseUsDay(d.visit.date), d.visit.time)}.`;
  const done = (): Answer => ({ html: html`<div data-complete>${pageMessages([{ severity: 'confirm', text: `${text}${charged}` }])}<a href="/BRSS_OrdersDashboard" class="btn">Go to my dashboard</a></div>`.text });
  const place = (cardId: string | null) => runCheckout(me, { key, kind, cardId, prepare: (s) => prepareChange(s, me, kind, d, data.visit.id, data.order.id, total) });
  const card = data.forms.cards[0];
  if (total === 0 || (!d.typeCard && card)) {
    const result = await place(total === 0 ? null : card.id);
    if (result.status === 'done') return done();
    if (result.status === 'waiting') return { parts: messagesPart([{ severity: 'warning', text: WAITING_TEXT }]) };
    // The saved card was refused: the same page again, now with fields for another card.
    return { html: draw({ ...d, typeCard: true, payment: { ...d.payment, card: NEW_CARD } }, data, {}, [{ severity: 'error', text: TEXT.cardFailed.replace('{0}', result.reason) }], newKey()).text };
  }
  const { errors, payment } = paymentProblems(d.payment, data.forms.cards, data.forms.fields, false);
  if (errors.length > 0) return errorAnswer(errors);
  return payAndPlace({ me, form: post, action, payment, failed: TEXT.cardFailed, place, done });
}

/** Step 1 of the checkout: everything is checked again on the locked order, then the fee is written down. */
async function prepareChange(s: Scope, me: SiteCustomer, kind: Kind, d: Draft, visitId: string, orderId: string, totalCents: number): Promise<Prepared> {
  const data = await lockOwnOrder(s, me, orderId);
  const visit = data.visits.find((v) => v.id === visitId);
  if (!visit || !editable(visit)) throw new ValidationError(TEXT.notAllowed);
  if (d.fromDay !== (visit.day ?? '') || d.fromWindow !== (visit.timeWindow ?? '')) throw new ValidationError(TEXT.alreadyChanged);
  const day = parseUsDay(d.visit.date);
  if (kind === 'reschedule') await checkDateRules(s, { order: data.order, id: visit.id, type: visit.type, status: 'unconfirmed', day, timeWindow: d.visit.time, building: visit.building, override: false });
  const { late, [kind]: fee } = feesOf(visit, data);
  if (feeWithTaxCents(fee, data.settings.taxPercent) !== totalCents) throw new ValidationError(TEXT.feeChanged);
  const was = slotText(visit.day, visit.timeWindow);
  const payload: MovePayload = { appointmentId: visit.id, fromDay: visit.day, fromWindow: visit.timeWindow, late, feeCents: fee, totalCents, ...(kind === 'reschedule' ? { day: day!, timeWindow: d.visit.time, notes: blankToNull(d.visit.notes, 255) } : {}) };
  if (fee === 0) return { charges: [], payload };
  const role = kind === 'cancel' ? 'late_cancel' : 'late_reschedule';
  const line = await addLine(s, orderId, {
    productId: data.catalog.byRole[role]?.id ?? null,
    description: kind === 'cancel' ? `Late cancellation: ${was}` : `Late reschedule: ${was} -> ${slotText(day, d.visit.time)}`,
    unitPriceCents: fee,
    kind: role,
    automatic: true,
    appointmentId: visit.id,
  });
  await recalcOrder(s, orderId);
  return { charges: [{ orderId, lineIds: [line.id] }], payload };
}
