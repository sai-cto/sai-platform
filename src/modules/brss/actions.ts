'use server';

/**
 * BRSS server actions: what the staff app's forms and buttons call.
 *
 * Every action builds its context from the signed-in session; nothing the browser sends is
 * trusted. The checks (who may do what, every business rule) are in the services.
 */
import { redirect } from 'next/navigation';
import { ValidationError } from '@/core/errors';
import type { BusinessContext } from '@/core/tenancy/context';
import { act, text } from '@/server/actions';
import { fieldBasePath } from '@/core/modules/field-path';
import { parseMode, requireFieldPortalContext, requireStaffPortalContext } from '@/server/session';
import { FIELD } from './pages/action-mode';
import type { ActionResult } from '@/ui/action-form';
import { formatMoney } from '@/ui/format';
import { addBlockedDate, cancelAppointment, createAppointment, markNoShow, removeBlockedDate, rescheduleAppointment, saveTruck, setAppointmentStatus, updateAppointment, type AppointmentInput } from './services/appointments';
import { createProduct, removeZipZone, saveZipZone, saveZoneRate, updateProduct } from './services/catalog';
import { addEarlierItems, addVisitItems, addVisitLine, answerPacking, completeVisit, crewEnRoute, crewNoShow, markDelivered, payVisitByCard, recordVisitPayment, removeVisitItem, removeVisitLine, reportIssue, setVisitLocations } from './services/crew';
import { createCustomer, updateCustomer, type CustomerForm } from './services/customers';
import { setLocationForMany, setOrderItemsStatus, updateItem } from './services/items';
import { applyHousing, createMoveRequest, previewHousing, setIssueResolved, updateMoveRequest, type HousingResult, type MoveInput } from './services/manager';
import { updateMessage } from './services/requests';
import { addOrderLine, createOrder, markDiscarded, recordPayment, removeOrderLine, setOrderStatus, updateOrder, type OrderEdit, type OrderInput } from './services/orders';
import { cancelCardAttempt, chargeFeeIfSwitchedOn, officeAccess, payByCard, refundPayment, removeSavedCard, startSavingCard, type CardPayInput, type PayResult } from './services/payments';
import { P } from './permissions';
import { appointmentStart } from './rules';
import { composeEmail, editEmail, sendAgain, sendEmailNow, skipEmail } from './services/outbox';
import { recalculateOrder } from './services/recalculate';
import { acceptWebsiteOrder, turnDownWebsiteOrder } from './services/website-orders';
import { saveSettings } from './services/settings';
import { setAppointmentCrew } from './services/crew-assignments';
import { SWITCHES } from './settings';

type Form = ActionResult | null;

/**
 * `mode` is the staff app's mode ("live", "sandbox") or, for a form in the crew's field portal,
 * "field:live" / "field:sandbox": the context then comes from the field portal (its own sign-in
 * and switch). Either way the services decide what this person may do.
 */
function run(slug: string, mode: string, fn: (ctx: BusinessContext, base: string) => Promise<string | void>): Promise<ActionResult> {
  return act(async () => {
    if (mode.startsWith(FIELD)) {
      const ctx = await requireFieldPortalContext(slug, parseMode(mode.slice(FIELD.length)));
      return fn(ctx, fieldBasePath(ctx.business.slug, ctx.environment));
    }
    const ctx = await requireStaffPortalContext(slug, parseMode(mode));
    return fn(ctx, `/console/${ctx.business.slug}/${ctx.environment}/app`);
  });
}

const ticked = (form: FormData, name: string) => form.get(name) === 'on';
const all = (form: FormData, name: string) =>
  form
    .getAll(name)
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean);

// ---------------------------------------------------------------- orders

function orderFields(form: FormData): OrderInput {
  return {
    customerId: text(form, 'customerId') || undefined,
    firstName: text(form, 'firstName'),
    lastName: text(form, 'lastName'),
    email: text(form, 'email'),
    phone: text(form, 'phone'),
    netId: text(form, 'netId'),
    classYear: text(form, 'classYear'),
    referrer: text(form, 'referrer'),
    types: all(form, 'types'),
    storageTermMonths: text(form, 'storageTermMonths'),
    shipHomeName: text(form, 'shipHomeName'),
    shipHomeAddress1: text(form, 'shipHomeAddress1'),
    shipHomeAddress2: text(form, 'shipHomeAddress2'),
    shipHomeCity: text(form, 'shipHomeCity'),
    shipHomeState: text(form, 'shipHomeState'),
    shipHomeZip: text(form, 'shipHomeZip'),
    shipHomePhone: text(form, 'shipHomePhone'),
    shipHomeZone: text(form, 'shipHomeZone'),
    insuranceExtra: text(form, 'insuranceExtra'),
    isTest: ticked(form, 'isTest'),
    counter: ticked(form, 'counter'),
    notes: text(form, 'notes'),
    supplies: [...form.entries()]
      .filter(([key, value]) => key.startsWith('supply:') && typeof value === 'string' && value.trim() !== '' && value.trim() !== '0')
      .map(([key, value]) => ({ productId: key.slice('supply:'.length), quantity: Number(value) })),
  };
}

export async function createOrderAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx, base) => {
    const order = await createOrder(ctx, orderFields(form));
    redirect(`${base}/orders/${order.id}`);
  });
}

export async function updateOrderAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const edit: OrderEdit = {
      ...orderFields(form),
      orderLocation: text(form, 'orderLocation'),
      warehouseNotes: text(form, 'warehouseNotes'),
      largeItems: text(form, 'largeItems'),
      storageEffectiveDate: text(form, 'storageEffectiveDate'),
      deliveredOn: text(form, 'deliveredOn'),
      itemsDiscardedOn: text(form, 'itemsDiscardedOn'),
      prearrival: ticked(form, 'prearrival'),
      currentBuilding: text(form, 'currentBuilding'),
      currentRoom: text(form, 'currentRoom'),
    };
    await updateOrder(ctx, id, edit);
    return 'Order saved.';
  });
}

export async function orderStatusAction(slug: string, mode: string, id: string, status: string) {
  return run(slug, mode, async (ctx) => {
    await setOrderStatus(ctx, id, status);
    return 'Order updated.';
  });
}

export async function addOrderLineAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await addOrderLine(ctx, id, { productId: text(form, 'productId'), description: text(form, 'description'), price: text(form, 'price'), quantity: text(form, 'quantity') });
    return 'Charge added.';
  });
}

export async function removeOrderLineAction(slug: string, mode: string, id: string, lineId: string) {
  return run(slug, mode, async (ctx) => {
    await removeOrderLine(ctx, id, lineId);
    return 'Charge removed.';
  });
}

export async function recalculateOrderAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx) => {
    const { shippingError } = await recalculateOrder(ctx, id);
    if (shippingError) throw new ValidationError(shippingError);
    return 'Charges recalculated.';
  });
}

export async function recordPaymentAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const result = await recordPayment(ctx, id, { method: text(form, 'method'), reference: text(form, 'reference'), cardLast4: text(form, 'cardLast4'), discount: text(form, 'discount'), tip: text(form, 'tip'), key: text(form, 'attemptKey') });
    return result.repeated ? 'That payment was already recorded.' : `Payment of ${formatMoney(result.payment.amountCents)} recorded.`;
  });
}

export async function refundAction(slug: string, mode: string, id: string, paymentId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const result = await refundPayment(ctx, id, paymentId, { amount: text(form, 'amount'), notes: text(form, 'notes') });
    return result.throughProcessor ? `Refunded ${formatMoney(result.cents)} to the card through Stripe${ctx.environment === 'live' ? '' : ' (test mode)'}.` : `Refund of ${formatMoney(result.cents)} recorded. No money was moved here: refund the customer outside this app.`;
  });
}

// ---------------------------------------------------------------- card payments (Stripe test mode)

/** The processor's answer, as the form shows it. A new card goes to the processor's own page. */
function cardMessage(result: PayResult, paidSuffix = ''): string {
  if (result.status === 'redirect') redirect(result.url);
  if (result.status === 'failed') throw new ValidationError(`The card was not charged: ${result.reason}`);
  if (result.status === 'unknown') return 'Stripe has not answered yet. Nothing is marked paid until it does; this order is checked again in a few minutes. Do not charge the card again.';
  return result.repeated ? 'That card payment was already taken.' : `Charged ${formatMoney(result.totalCents)} to the card.${paidSuffix}`;
}

function cardInput(form: FormData): CardPayInput {
  return { key: text(form, 'attemptKey'), savedCardId: text(form, 'savedCardId') || null, saveCard: ticked(form, 'saveCard'), discount: text(form, 'discount'), tip: text(form, 'tip') };
}

export async function cardPaymentAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => cardMessage(await payByCard(ctx, officeAccess(id), cardInput(form))));
}

export async function cancelCardAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx) => {
    const result = await cancelCardAttempt(ctx, id);
    if (result.status === 'paid') return `The customer had already paid ${formatMoney(result.totalCents)}: it is recorded.`;
    if (result.status === 'redirect' || result.status === 'unknown') throw new ValidationError('Stripe could not close the card page yet. Try again in a minute.');
    return 'The card page was closed. Nothing was charged.';
  });
}

export async function saveCardAction(slug: string, mode: string, customerId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const result = await startSavingCard(ctx, customerId, text(form, 'attemptKey'));
    if (result.status === 'redirect') redirect(result.url);
    return 'The card is saved.';
  });
}

export async function removeCardAction(slug: string, mode: string, cardId: string) {
  return run(slug, mode, async (ctx) => {
    await removeSavedCard(ctx, cardId);
    return 'Card removed. It can no longer be charged.';
  });
}

export async function visitCardPaymentAction(slug: string, mode: string, visitId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => cardMessage(await payVisitByCard(ctx, visitId, cardInput(form)), ' The visit is complete.'));
}

export async function discardedAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx) => {
    await markDiscarded(ctx, id);
    return 'Marked as items discarded.';
  });
}

export async function orderItemsStatusAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const n = await setOrderItemsStatus(ctx, id, text(form, 'status'));
    return `${n} item${n === 1 ? '' : 's'} updated.`;
  });
}

// ---------------------------------------------------------------- appointments

function appointmentFields(form: FormData): AppointmentInput {
  return {
    type: text(form, 'type'),
    day: text(form, 'day'),
    timeWindow: text(form, 'timeWindow'),
    region: text(form, 'region'),
    building: text(form, 'building'),
    room: text(form, 'room'),
    address1: text(form, 'address1'),
    address2: text(form, 'address2'),
    city: text(form, 'city'),
    state: text(form, 'state'),
    zip: text(form, 'zip'),
    elevator: ticked(form, 'elevator'),
    contactName: text(form, 'contactName'),
    contactEmail: text(form, 'contactEmail'),
    contactPhone: text(form, 'contactPhone'),
    estimatedBoxes: text(form, 'estimatedBoxes'),
    estimatedNonBoxed: text(form, 'estimatedNonBoxed'),
    packingEstimateHours: text(form, 'packingEstimateHours'),
    notes: text(form, 'notes'),
    truckId: text(form, 'truckId'),
    override: ticked(form, 'override'),
  };
}

export async function createAppointmentAction(slug: string, mode: string, orderId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await createAppointment(ctx, orderId, appointmentFields(form));
    return 'Appointment booked. The confirmation is in the outbox (not sent).';
  });
}

export async function updateAppointmentAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateAppointment(ctx, id, appointmentFields(form));
    return 'Appointment saved.';
  });
}

export async function appointmentStatusAction(slug: string, mode: string, id: string, status: string) {
  return run(slug, mode, async (ctx) => {
    await setAppointmentStatus(ctx, id, status);
    return 'Appointment updated.';
  });
}

export async function rescheduleAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const result = await rescheduleAppointment(ctx, id, { day: text(form, 'day'), timeWindow: text(form, 'timeWindow'), waiveFee: ticked(form, 'waiveFee'), override: ticked(form, 'override') });
    const charged = await chargeFeeIfSwitchedOn(ctx, P.appointmentsManage, result.orderId, result.feeLineId);
    return result.feeCents > 0 ? `Moved. A late reschedule fee of ${formatMoney(result.feeCents)} was added to the order.${charged ? ` ${charged}` : ''}` : 'Moved. No fee.';
  });
}

export async function cancelAppointmentAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const result = await cancelAppointment(ctx, id, { waiveFee: ticked(form, 'waiveFee') });
    const charged = await chargeFeeIfSwitchedOn(ctx, P.appointmentsManage, result.orderId, result.feeLineId);
    return result.feeCents > 0 ? `Cancelled. A late cancellation fee of ${formatMoney(result.feeCents)} was added to the order.${charged ? ` ${charged}` : ''}` : 'Cancelled. No fee.';
  });
}

export async function noShowAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const result = await markNoShow(ctx, id, ticked(form, 'waiveFee'));
    const charged = await chargeFeeIfSwitchedOn(ctx, P.appointmentsManage, result.orderId, result.feeLineId);
    return result.feeCents > 0 ? `Marked No Show. A fee of ${formatMoney(result.feeCents)} was added to the order.${charged ? ` ${charged}` : ''}` : 'Marked No Show. No fee.';
  });
}

// ---------------------------------------------------------------- crew visit

export async function addItemsAction(slug: string, mode: string, visitId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const added = await addVisitItems(ctx, visitId, {
      type: text(form, 'type'),
      productId: text(form, 'productId'),
      description: text(form, 'description'),
      weight: text(form, 'weight'),
      length: text(form, 'length'),
      width: text(form, 'width'),
      height: text(form, 'height'),
      otherPrice: text(form, 'otherPrice'),
      quantity: text(form, 'quantity'),
      cornellAccount: ticked(form, 'cornellAccount'),
      receivedFromZip: text(form, 'receivedFromZip'),
    });
    const n = Array.isArray(added) ? added.length : Number(added) || 1;
    return `${n} item${n === 1 ? '' : 's'} added.`;
  });
}

export async function earlierItemsAction(slug: string, mode: string, visitId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const n = await addEarlierItems(ctx, visitId, all(form, 'articleIds'));
    return `${n} earlier item${n === 1 ? '' : 's'} added to this order.`;
  });
}

export async function removeItemAction(slug: string, mode: string, visitId: string, articleId: string) {
  return run(slug, mode, async (ctx) => {
    await removeVisitItem(ctx, visitId, articleId);
    return 'Item removed.';
  });
}

export async function visitLocationsAction(slug: string, mode: string, visitId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const articleIds = all(form, 'articleIds');
    const setOrder = !!(text(form, 'warehouseNotes') || text(form, 'orderLocation'));
    if (articleIds.length === 0 && !setOrder) throw new ValidationError('Tick the items this location is for.');
    const n = await setVisitLocations(ctx, visitId, { articleIds, warehouse: text(form, 'warehouse'), section: text(form, 'section'), row: text(form, 'row'), pallet: text(form, 'pallet'), warehouseNotes: text(form, 'warehouseNotes'), orderLocation: text(form, 'orderLocation'), setOrder });
    return `Location saved for ${n} item${n === 1 ? '' : 's'}.`;
  });
}

export async function packingAction(slug: string, mode: string, visitId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const { shippingError } = await answerPacking(ctx, visitId, { answer: text(form, 'answer'), hours: text(form, 'hours') });
    if (shippingError) return `Saved. Before payment: ${shippingError}`;
    return 'Saved.';
  });
}

export async function visitLineAction(slug: string, mode: string, visitId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await addVisitLine(ctx, visitId, { productId: text(form, 'productId'), description: text(form, 'description'), price: text(form, 'price'), quantity: text(form, 'quantity') });
    return 'Charge added.';
  });
}

export async function removeVisitLineAction(slug: string, mode: string, visitId: string, lineId: string) {
  return run(slug, mode, async (ctx) => {
    await removeVisitLine(ctx, visitId, lineId);
    return 'Charge removed.';
  });
}

export async function visitPaymentAction(slug: string, mode: string, visitId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const result = await recordVisitPayment(ctx, visitId, { method: text(form, 'method'), reference: text(form, 'reference'), cardLast4: text(form, 'cardLast4'), discount: text(form, 'discount'), tip: text(form, 'tip'), key: text(form, 'attemptKey') });
    return result.repeated ? 'This payment was already recorded. The visit is complete.' : `Payment of ${formatMoney(result.totalCents)} recorded and the visit is complete.`;
  });
}

export async function completeVisitAction(slug: string, mode: string, visitId: string) {
  return run(slug, mode, async (ctx) => {
    await completeVisit(ctx, visitId);
    return 'Visit completed.';
  });
}

export async function deliveredAction(slug: string, mode: string, visitId: string) {
  return run(slug, mode, async (ctx) => {
    await markDelivered(ctx, visitId);
    return 'Marked Delivered.';
  });
}

export async function crewNoShowAction(slug: string, mode: string, visitId: string) {
  return run(slug, mode, async (ctx) => {
    const result = await crewNoShow(ctx, visitId);
    const charged = await chargeFeeIfSwitchedOn(ctx, P.crewUse, result.orderId, result.feeLineId);
    return charged ? `Marked No Show. ${charged}` : 'Marked No Show.';
  });
}

export async function enRouteAction(slug: string, mode: string, visitId: string) {
  return run(slug, mode, async (ctx) => {
    await crewEnRoute(ctx, visitId);
    return 'Marked Truck En Route.';
  });
}

export async function reportIssueAction(slug: string, mode: string, recordRef: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await reportIssue(ctx, { area: text(form, 'area'), message: text(form, 'message'), recordRef });
    return 'Thanks. The managers will see it in the issue log.';
  });
}

// ---------------------------------------------------------------- items

export async function updateItemAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateItem(ctx, id, { warehouse: text(form, 'warehouse'), section: text(form, 'section'), row: text(form, 'row'), pallet: text(form, 'pallet'), status: text(form, 'status'), description: text(form, 'description'), setStatus: form.has('status'), setDescription: form.has('description') });
    return 'Item saved.';
  });
}

export async function bulkLocationAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const n = await setLocationForMany(ctx, all(form, 'ids'), { warehouse: text(form, 'warehouse'), section: text(form, 'section'), row: text(form, 'row'), pallet: text(form, 'pallet') });
    return `Location saved for ${n} item${n === 1 ? '' : 's'}.`;
  });
}

// ---------------------------------------------------------------- customers

function customerFields(form: FormData): CustomerForm {
  return {
    firstName: text(form, 'firstName'),
    lastName: text(form, 'lastName'),
    email: text(form, 'email'),
    phone: text(form, 'phone'),
    netId: text(form, 'netId'),
    classYear: text(form, 'classYear'),
    major: text(form, 'major'),
    college: text(form, 'college'),
    affiliation: text(form, 'affiliation'),
    referrer: text(form, 'referrer'),
    smsMarketingOptIn: ticked(form, 'smsMarketingOptIn'),
    notes: text(form, 'notes'),
  };
}

export async function createCustomerAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx, base) => {
    const customer = await createCustomer(ctx, customerFields(form));
    redirect(`${base}/customers/${customer.id}`);
  });
}

export async function updateCustomerAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateCustomer(ctx, id, customerFields(form));
    return 'Customer saved.';
  });
}

// ---------------------------------------------------------------- campus moves, issues, housing

function moveFields(form: FormData): MoveInput {
  return {
    contactName: text(form, 'contactName'),
    contactEmail: text(form, 'contactEmail'),
    contactPhone: text(form, 'contactPhone'),
    fromBuilding: text(form, 'fromBuilding'),
    toBuilding: text(form, 'toBuilding'),
    moveDate: text(form, 'moveDate'),
    whatIsMoving: text(form, 'whatIsMoving'),
    quote: text(form, 'quote'),
    status: text(form, 'status') || undefined,
    notes: text(form, 'notes'),
  };
}

export async function createMoveAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await createMoveRequest(ctx, moveFields(form));
    return 'Move request added.';
  });
}

export async function updateMoveAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateMoveRequest(ctx, id, moveFields(form));
    return 'Move request saved.';
  });
}

export async function updateMessageAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateMessage(ctx, id, { status: text(form, 'status'), notes: text(form, 'notes') });
    return 'Message saved.';
  });
}

export async function issueResolvedAction(slug: string, mode: string, id: string, resolved: boolean) {
  return run(slug, mode, async (ctx) => {
    await setIssueResolved(ctx, id, resolved);
    return resolved ? 'Marked resolved.' : 'Reopened.';
  });
}

export async function applyHousingAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const { updated } = await applyHousing(ctx, text(form, 'csv'));
    return `${updated} customer${updated === 1 ? '' : 's'} updated.`;
  });
}

// ---------------------------------------------------------------- emails

const SENT_MESSAGE: Record<string, string> = {
  sent: 'Sent.',
  scheduled: 'Saved. It will go at the time you chose.',
  held: 'Saved but not sent: see the note on the email.',
  failed: 'It could not be sent: see the note on the email.',
  skipped: 'Not sent: it was no longer needed (see the note).',
};

/** A date-time typed in the form, read as New York time; blank: null. */
function sendAtOf(form: FormData): Date | null {
  const raw = text(form, 'sendAt');
  if (!raw) return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(raw);
  if (!match) throw new ValidationError('Enter when it should go.');
  const hour = Number(match[2]);
  const at = appointmentStart(match[1], `${hour % 12 || 12}:${match[3]} ${hour < 12 ? 'AM' : 'PM'}`);
  if (!at) throw new ValidationError('Enter when it should go.');
  return at;
}

function emailFields(form: FormData) {
  return { to: text(form, 'to'), subject: text(form, 'subject'), body: typeof form.get('body') === 'string' ? (form.get('body') as string) : '' };
}

export async function skipEmailAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx) => {
    await skipEmail(ctx, id);
    return 'Skipped. It will not be sent.';
  });
}

export async function editEmailAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await editEmail(ctx, id, { ...emailFields(form), sendAt: sendAtOf(form) });
    return 'Saved.';
  });
}

export async function sendEmailNowAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx) => SENT_MESSAGE[await sendEmailNow(ctx, id)] ?? 'Done.');
}

export async function sendAgainAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx, base) => {
    const copy = await sendAgain(ctx, id);
    redirect(`${base}/outbox/${copy.id}?sent=${copy.status}`);
  });
}

export async function composeEmailAction(slug: string, mode: string, orderId: string | null, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx, base) => {
    const made = await composeEmail(ctx, { ...emailFields(form), orderId, sendAt: sendAtOf(form) });
    redirect(`${base}/outbox/${made.id}?sent=${made.status}`);
  });
}

// ---------------------------------------------------------------- website orders

export async function acceptWebsiteOrderAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx, base) => {
    const made = await acceptWebsiteOrder(ctx, id, { override: ticked(form, 'override') });
    redirect(`${base}/orders/${made.orderId}`);
  });
}

export async function turnDownWebsiteOrderAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await turnDownWebsiteOrder(ctx, id, text(form, 'reason'));
    return 'Turned down. Nothing was sent to the customer: call or email them.';
  });
}

// ---------------------------------------------------------------- settings and price list

const NUMBER_SETTINGS = ['taxPercent', 'minTipPercent', 'maxDiscountPercentStaff', 'minNoticeDays', 'lateChangeHours', 'overweightThresholdLbs', 'maxBoxWeightLbs', 'dimensionalDivisor', 'storageGraceDays', 'emailDelayMinutes'] as const;
const DOLLAR_SETTINGS = ['insuranceBaseCoverCents', 'insuranceStepCents', 'insurancePricePerStepCents', 'insuranceMaxCoverCents', 'suppliesMinimumCents'] as const;

export async function saveSettingsAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const raw: Record<string, unknown> = {};
    for (const key of NUMBER_SETTINGS) if (form.has(key)) raw[key] = Number(text(form, key));
    for (const key of DOLLAR_SETTINGS) if (form.has(key)) raw[key] = Math.round(Number(text(form, key)) * 100);
    for (const key of ['peakFeeStart', 'peakFeeEnd', 'managerAlertEmail', 'testInboxEmail'] as const) if (form.has(key)) raw[key] = text(form, key);
    if (form.has('packingPeakMonths'))
      raw.packingPeakMonths = text(form, 'packingPeakMonths')
        .split(',')
        .map((m) => Number(m.trim()))
        .filter((m) => Number.isInteger(m));
    if (form.has('switches')) for (const { key } of SWITCHES) raw[key] = ticked(form, key);
    await saveSettings(ctx, raw);
    return 'Settings saved.';
  });
}

export async function addBlockedDateAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await addBlockedDate(ctx, { startDate: text(form, 'startDate'), endDate: text(form, 'endDate'), windows: all(form, 'windows'), buildings: all(form, 'buildings'), reason: text(form, 'reason') });
    return 'Blocked.';
  });
}

export async function removeBlockedDateAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx) => {
    await removeBlockedDate(ctx, id);
    return 'Removed.';
  });
}

export async function saveTruckAction(slug: string, mode: string, id: string | null, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await saveTruck(ctx, id, { name: text(form, 'name'), crew: text(form, 'crew'), isActive: id ? ticked(form, 'isActive') : true });
    return 'Saved.';
  });
}

function productFields(form: FormData): Record<string, string> {
  return { name: text(form, 'name'), family: text(form, 'family'), price: text(form, 'price'), description: text(form, 'description'), isActive: ticked(form, 'isActive') ? 'yes' : 'no', nonBoxed: ticked(form, 'nonBoxed') ? 'yes' : 'no', role: text(form, 'role') };
}

export async function createProductAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await createProduct(ctx, { ...productFields(form), isActive: 'yes' });
    return 'Product added.';
  });
}

export async function updateProductAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateProduct(ctx, id, productFields(form));
    return 'Product saved.';
  });
}

export async function saveZipZoneAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await saveZipZone(ctx, null, { zipLow: text(form, 'zipLow'), zipHigh: text(form, 'zipHigh'), zone: text(form, 'zone') });
    return 'Zip range saved.';
  });
}

export async function removeZipZoneAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx) => {
    await removeZipZone(ctx, id);
    return 'Removed.';
  });
}

export async function saveZoneRateAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await saveZoneRate(ctx, { zone: text(form, 'zone'), weightLbs: text(form, 'weightLbs'), shipHome: text(form, 'shipHome') });
    return 'Rate saved.';
  });
}

export async function previewHousingAction(slug: string, mode: string, csv: string): Promise<{ ok: boolean; message?: string; rows?: HousingResult[] }> {
  let rows: HousingResult[] = [];
  const result = await run(slug, mode, async (ctx) => {
    rows = await previewHousing(ctx, csv);
  });
  return { ...result, rows };
}

// ---------------------------------------------------------------- crew on a visit (managers)

export async function setCrewAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const n = await setAppointmentCrew(ctx, id, all(form, 'crew'));
    return n === 0 ? 'Nobody is on this visit now.' : `Saved: ${n} ${n === 1 ? 'person' : 'people'} on this visit.`;
  });
}
