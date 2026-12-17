'use server';

/**
 * HHMC server actions: what the portal's forms and buttons call.
 *
 * Staff actions build the context from the signed-in session (requireStaffPortalContext);
 * customer actions build it from the link token in the URL (requireLinkContext). Nothing the
 * browser sends is trusted: every check is in the services.
 */
import { isPaymentMethod } from './services/manual-payment';
import { uploadTermsPdf } from './services/terms-pdf';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect, unstable_rethrow } from 'next/navigation';
import { ForbiddenError, NotFoundError, UnauthenticatedError, ValidationError } from '@/core/errors';
import { logServerError } from '@/core/health/errors';
import type { BusinessContext } from '@/core/tenancy/context';
import { act, text } from '@/server/actions';
import { parseMode, requireLinkContext, requireStaffPortalContext } from '@/server/session';
import type { ActionResult } from '@/ui/action-form';
import { processDueAutomations, updateRule } from './services/automations';
import { isEmailKind, refreshEmailStatuses, sendCustomerEmail } from './services/email/compose';
import { sendCalendarChange } from './services/email/booking-invites';
import {
  addJobDay,
  addTruck,
  bookJob,
  rescheduleJob,
  markSoldOut,
  releaseBooking,
  removeJobDay,
  updateJobDay,
  setActualTime,
  setDayTime,
  setTimeDecision,
  unmarkSoldOut,
} from './services/booking';
import {
  customerLinkFor,
  payDepositAndConfirmByLink,
  recordDeposit,
  resendEstimate,
  sendEstimate,
  openEstimateByLink,
  signEstimateByLink,
  voidEstimate,
} from './services/estimates';
import {
  addInvoiceLine,
  createInvoice,
  invoiceLinkFor,
  payInvoiceByLink,
  recordInvoicePayment,
  removeInvoiceLine,
  updateInvoiceLine,
  sendInvoice,
  updateInvoiceOptions,
  voidInvoice,
} from './services/invoices';
import {
  addNote,
  cancelJob,
  createJob,
  markLost,
  reopenJob,
  saveCrewInstructions,
  saveScopeOfWork,
  setAutomationOptIn,
  updateJob,
} from './services/jobs';
import {
  convertLead,
  createLead,
  disqualifyLead,
  reopenLead,
  startNoContactEmails,
  updateLead,
} from './services/leads';
import {
  addQuoteLine,
  applyDiscountToQuote,
  removeQuoteLine,
  setQuoteOptions,
  updateQuoteLine,
} from './services/quote';
import { applyBuilder, refreshMileage, setMileageByHand } from './services/builder';
import { teamMemberOrSelf } from './services/team';
import { leadRouteStops, leadStops, refreshLeadRoute } from './services/lead-route';
import { clientIp } from '@/core/http/client-ip';
import { createCatalogItem, updateCatalogItem, updateTemplate } from './services/settings';
import { chargeBalance, checkPaymentByLink, checkPendingPayment, depositMessage, parseFunding, payByLink, paySavedCardByLink, refundJobPayment, retryReconciliation, verifyRefund, type BillingInput, type PayResult } from './services/card-payments';
import type { Opaque } from '@/core/payments/authorizenet-gateway';
import { revealSavedCard, type CardDetails } from './services/saved-cards';

type Form = ActionResult | null;

function run(slug: string, mode: string, fn: (ctx: BusinessContext) => Promise<string | void>): Promise<ActionResult> {
  return act(async () => fn(await requireStaffPortalContext(slug, parseMode(mode))));
}

const ticked = (form: FormData, name: string) => form.get(name) === 'on';
const all = (form: FormData, name: string) =>
  form.getAll(name).filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean);
const portalPath = (ctx: BusinessContext) => `/console/${ctx.business.slug}/${ctx.environment}/app`;

// ---------------------------------------------------------------- leads

function leadFields(form: FormData) {
  return {
    firstName: text(form, 'firstName'),
    lastName: text(form, 'lastName'),
    email: text(form, 'email'),
    phone: text(form, 'phone'),
    source: text(form, 'source'),
    sourceDetail: text(form, 'sourceDetail'),
    moveDate: text(form, 'moveDate'),
    moveType: text(form, 'moveType') || 'residential',
    storage: ticked(form, 'storage'),
    bedrooms: text(form, 'bedrooms'),
    originAddress: text(form, 'originAddress'),
    destinationAddress: text(form, 'destinationAddress'),
    ownerName: text(form, 'ownerName'),
    rating: text(form, 'rating') || null,
    customerNote: text(form, 'customerNote'),
    internalNote: text(form, 'internalNote'),
    utmSource: text(form, 'utmSource'),
    utmMedium: text(form, 'utmMedium'),
    utmCampaign: text(form, 'utmCampaign'),
    gclid: text(form, 'gclid'),
    fbclid: text(form, 'fbclid'),
  };
}

export async function createLeadAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const lead = await createLead(ctx, leadFields(form));
    // Miles and map on the lead (#5); best effort, the lead is already saved.
    await refreshLeadRoute(ctx, lead.id).catch(() => null);
    redirect(`${portalPath(ctx)}/leads/${lead.id}`);
  });
}

export async function updateLeadAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const fields = leadFields(form);
    const before = await leadRouteStops(ctx, id);
    await updateLead(ctx, id, fields);
    const changed = before.join('\n') !== leadStops({ originAddress: fields.originAddress ?? null, destinationAddress: fields.destinationAddress ?? null }).join('\n');
    if (changed) await refreshLeadRoute(ctx, id, { addressesChanged: true }).catch(() => null);
    return 'Saved.';
  });
}

export async function disqualifyLeadAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await disqualifyLead(ctx, id, text(form, 'reason'));
    return 'Disqualified.';
  });
}

export async function reopenLeadAction(slug: string, mode: string, id: string) {
  return run(slug, mode, (ctx) => reopenLead(ctx, id));
}

export async function noContactAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx) => {
    const n = await startNoContactEmails(ctx, id);
    return `${n} emails queued.`;
  });
}

export async function convertLeadAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const { job } = await convertLead(
      ctx,
      id,
      {
        serviceType: text(form, 'serviceType') || 'auto',
        jobType: text(form, 'jobType') || undefined,
        crewSize: text(form, 'crewSize') || 2,
        trucks: text(form, 'trucks') || 1,
        truckSize: text(form, 'truckSize') || undefined,
        // Who the new work request is assigned to (#12); the log records who converted it.
        ownerName: await teamMemberOrSelf(ctx, text(form, 'ownerName')),
      },
      { confirmNewCustomer: ticked(form, 'confirmNewCustomer') },
    );
    await autoMileage(ctx, job.id);
    redirect(`${portalPath(ctx)}/jobs/${job.id}`);
  });
}

export async function addLeadNoteAction(slug: string, mode: string, leadId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await addNote(ctx, { leadId }, { kind: text(form, 'kind') || 'note', callOutcome: text(form, 'callOutcome') || null, body: text(form, 'body') });
    return 'Saved.';
  });
}

// ---------------------------------------------------------------- jobs

/** After a work request is created or changed: fill an empty mileage from Google Maps (when a
 *  key is set). Best effort: the work request is already saved, so a maps problem never fails it. */
async function autoMileage(ctx: BusinessContext, jobId: string) {
  const result = await refreshMileage(ctx, jobId).catch(() => null);
  return result?.status ?? 'failed';
}

function jobFields(form: FormData) {
  return {
    companyName: text(form, 'companyName'),
    poNumber: text(form, 'poNumber'),
    originAddress: text(form, 'originAddress'),
    destinationAddress: text(form, 'destinationAddress'),
    extraStops: all(form, 'extraStops').flatMap((v) => v.split('\n')).map((v) => v.trim()).filter(Boolean),
    moveDate: text(form, 'moveDate'),
    tentative: ticked(form, 'tentative'),
    arrivalWindow: text(form, 'arrivalWindow'),
    serviceType: text(form, 'serviceType') || 'auto',
    jobType: text(form, 'jobType'),
    bedrooms: text(form, 'bedrooms'),
    crewSize: text(form, 'crewSize'),
    trucks: text(form, 'trucks'),
    truckSize: text(form, 'truckSize') || undefined,
    customerComments: text(form, 'customerComments'),
    scopeOfWork: text(form, 'scopeOfWork'),
    internalNotes: text(form, 'internalNotes'),
    ownerName: text(form, 'ownerName'),
    coordinators: text(form, 'coordinators').split(',').map((v) => v.trim()).filter(Boolean),
    rating: text(form, 'rating') || null,
    source: text(form, 'source') || 'Other',
    sourceDetail: text(form, 'sourceDetail'),
  };
}

export async function createJobAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const job = await createJob(ctx, { ...jobFields(form), customerId: text(form, 'customerId') });
    await autoMileage(ctx, job.id);
    redirect(`${portalPath(ctx)}/jobs/${job.id}`);
  });
}

export async function updateJobAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateJob(ctx, id, jobFields(form));
    const mileage = await autoMileage(ctx, id);
    return mileage === 'updated' ? 'Saved. Mileage looked up from Google Maps.' : 'Saved.';
  });
}

export async function optInAction(slug: string, mode: string, id: string, on: boolean) {
  return run(slug, mode, (ctx) => setAutomationOptIn(ctx, id, on));
}

export async function saveCrewInstructionsAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await saveCrewInstructions(ctx, id, String(form.get('crewInstructions') ?? ''));
    return 'Crew instructions saved.';
  });
}

export async function saveScopeOfWorkAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await saveScopeOfWork(ctx, id, String(form.get('scopeOfWork') ?? ''));
    return 'Scope of work saved.';
  });
}

export async function markLostAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await markLost(ctx, id, text(form, 'reason'));
    return 'Marked lost.';
  });
}

export async function cancelJobAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const deposit = text(form, 'deposit');
    await cancelJob(ctx, id, text(form, 'reason'), { deposit: deposit === 'kept' || deposit === 'refund' ? deposit : undefined });
    return 'Cancelled.';
  });
}

export async function reopenJobAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx) => {
    await reopenJob(ctx, id);
  });
}

export async function addJobNoteAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await addNote(ctx, { jobId }, { kind: text(form, 'kind') || 'note', callOutcome: text(form, 'callOutcome') || null, body: text(form, 'body') });
    return text(form, 'kind') === 'call' ? 'Call logged.' : 'Note added.';
  });
}

// ---------------------------------------------------------------- quote

function lineFields(form: FormData) {
  return {
    section: text(form, 'section'),
    catalogItemId: text(form, 'catalogItemId'),
    name: text(form, 'name'),
    unit: text(form, 'unit'),
    qty: text(form, 'qty'),
    rate: text(form, 'rate'),
    discountType: text(form, 'discountType'),
    discount: text(form, 'discount'),
    description: text(form, 'description'),
  };
}

/** The estimate builder form (pages/estimate-builder.tsx). Materials are "m:<catalog id>" fields. */
export async function buildQuoteAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const materials: Record<string, string> = {};
    for (const [key, value] of form.entries()) if (key.startsWith('m:') && typeof value === 'string') materials[key.slice(2)] = value;
    const result = await applyBuilder(ctx, jobId, {
      crewSize: text(form, 'crewSize'),
      hoursMode: text(form, 'hoursMode') || 'split',
      totalHours: text(form, 'totalHours'),
      loadHours: text(form, 'loadHours'),
      driveHours: text(form, 'driveHours'),
      unloadHours: text(form, 'unloadHours'),
      cornellian: ticked(form, 'cornellian'),
      ownTruck: ticked(form, 'ownTruck'),
      truckSize: text(form, 'truckSize') || '16',
      truckCount: text(form, 'truckCount') || '1',
      usePickedTrucks: ticked(form, 'usePickedTrucks'),
      truckDays: text(form, 'truckDays'),
      miles: text(form, 'miles'),
      driveMinutes: text(form, 'driveMinutes'),
      packingHours: text(form, 'packingHours'),
      valuation: ticked(form, 'valuation'),
      replace: ticked(form, 'replace'),
      materials,
      originAccess: all(form, 'originAccess'),
      destinationAccess: all(form, 'destinationAccess'),
      originNotes: text(form, 'originNotes'),
      destinationNotes: text(form, 'destinationNotes'),
    });
    const kind = result.truckPricing === 'long_distance' ? 'long-distance truck pricing' : result.truckPricing === 'local' ? 'local truck pricing' : 'labor only (no truck)';
    return [`Added ${result.lines.length} line${result.lines.length === 1 ? '' : 's'} with ${kind}.`, ...result.warnings].join(' ');
  });
}

export async function setMileageAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const r = await setMileageByHand(ctx, jobId, { miles: text(form, 'miles') ?? '', driveMinutes: text(form, 'driveMinutes') ?? '' });
    return `Miles set to ${(r.distanceTenths / 10).toFixed(1)} and logged on the work request.`;
  });
}

export async function addQuoteLineAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await addQuoteLine(ctx, jobId, lineFields(form));
    return 'Line added.';
  });
}

export async function updateQuoteLineAction(slug: string, mode: string, jobId: string, lineId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateQuoteLine(ctx, jobId, lineId, lineFields(form));
    return 'Saved.';
  });
}

export async function removeQuoteLineAction(slug: string, mode: string, jobId: string, lineId: string) {
  return run(slug, mode, (ctx) => removeQuoteLine(ctx, jobId, lineId));
}

export async function quoteOptionsAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await setQuoteOptions(ctx, jobId, { serviceTaxOn: ticked(form, 'serviceTaxOn') });
    return 'Saved.';
  });
}

export async function quoteDiscountAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const name = await applyDiscountToQuote(ctx, jobId, text(form, 'discountId'));
    return `${name} applied to every line.`;
  });
}

// ---------------------------------------------------------------- estimates and booking

export async function sendEstimateAction(slug: string, mode: string, jobId: string) {
  return run(slug, mode, async (ctx) => {
    const e = await sendEstimate(ctx, jobId);
    return `Sent ${e.estimateNumber} v${e.version}.`;
  });
}

/** "Make estimate" with who is sending it (#12). */
export async function makeEstimateAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const e = await sendEstimate(ctx, jobId, new Date(), { sentByName: text(form, 'sentByName') ?? undefined });
    return `Made ${e.estimateNumber} v${e.version} (sent by ${e.createdByName}). Now press "Email estimate to customer" to send it.`;
  });
}

export async function resendEstimateAction(slug: string, mode: string, estimateId: string) {
  return run(slug, mode, async (ctx) => {
    await resendEstimate(ctx, estimateId);
    return 'Sent again.';
  });
}

export async function voidEstimateAction(slug: string, mode: string, estimateId: string) {
  return run(slug, mode, (ctx) => voidEstimate(ctx, estimateId, 'Voided by staff.'));
}

/** Returns the customer's link as the message, so the page can show and copy it. */
export async function estimateLinkAction(slug: string, mode: string, estimateId: string) {
  return run(slug, mode, (ctx) => customerLinkFor(ctx, estimateId));
}

export async function recordDepositAction(slug: string, mode: string, estimateId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const method = text(form, 'method');
    if (!isPaymentMethod(method)) throw new ValidationError('Choose how the deposit was paid.');
    const result = await recordDeposit(ctx, estimateId, { method, reference: text(form, 'reference'), paidOn: text(form, 'paidOn'), attemptKey: text(form, 'attemptKey') });
    if (!result.ok) throw new ValidationError(result.message);
    return 'Deposit recorded.';
  });
}

export async function bookJobAction(slug: string, mode: string, jobId: string, allowNoTruck = false) {
  return run(slug, mode, (ctx) => bookJob(ctx, jobId, new Date(), { allowNoTruck }));
}

/** Managers: record a move that already happened (its date is before today), with a reason. */
export async function bookPastMoveAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const pastMoveReason = text(form, 'pastMoveReason');
    // A past move rarely has its deposit on record: the same reason covers it (BOOK-2).
    await bookJob(ctx, jobId, new Date(), { allowNoTruck: true, pastMoveReason, noDepositReason: pastMoveReason });
    return 'Recorded as a past move.';
  });
}

/** Confirm a move whose deposit is not paid (BOOK-2): a reason is required and kept in the notes. */
export async function bookWithoutDepositAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await bookJob(ctx, jobId, new Date(), { allowNoTruck: form.get('allowNoTruck') === 'on', noDepositReason: text(form, 'noDepositReason') });
    return 'Move confirmed without the deposit. The reason is in the notes.';
  });
}

export async function rescheduleJobAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await rescheduleJob(ctx, jobId, { date: text(form, 'date'), startTime: text(form, 'startTime'), reason: text(form, 'reason'), allowNoTruck: form.get('allowNoTruck') === 'on', pastMoveReason: text(form, 'pastMoveReason') });
    return 'Rescheduled.';
  });
}

export async function releaseBookingAction(slug: string, mode: string, jobId: string) {
  return run(slug, mode, (ctx) => releaseBooking(ctx, jobId));
}

export async function addJobDayAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await addJobDay(ctx, jobId, {
      dayDate: text(form, 'dayDate'),
      startTime: text(form, 'startTime'),
      hours: text(form, 'hours'),
      crewSize: text(form, 'crewSize'),
      trucks: text(form, 'trucks'),
      notes: text(form, 'notes'),
    });
    return 'Day added.';
  });
}

/** Changes one day's start, hours, crew or trucks (the date itself changes with the move date). */
export async function updateJobDayAction(slug: string, mode: string, jobId: string, dayId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateJobDay(ctx, jobId, dayId, {
      dayDate: text(form, 'dayDate'),
      startTime: text(form, 'startTime'),
      hours: text(form, 'hours'),
      crewSize: text(form, 'crewSize'),
      trucks: text(form, 'trucks'),
      notes: text(form, 'notes'),
    });
    return 'Day saved.';
  });
}

export async function removeJobDayAction(slug: string, mode: string, jobId: string, dayId: string) {
  return run(slug, mode, (ctx) => removeJobDay(ctx, jobId, dayId));
}

export async function actualTimeAction(slug: string, mode: string, jobId: string, dayId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const hours = form.getAll('hours').map(String);
    const rates = form.getAll('rate').map(String);
    if (rates.length === 0) await setActualTime(ctx, jobId, dayId, text(form, 'hours'));
    else await setDayTime(ctx, jobId, dayId, hours.map((h, i) => ({ hours: h, rate: rates[i] ?? '' })));
    return 'Hours saved.';
  });
}

export async function timeDecisionAction(slug: string, mode: string, jobId: string, dayId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const d = text(form, 'decision');
    await setTimeDecision(ctx, jobId, dayId, d === 'bill_estimate' || d === 'no_time' ? d : null);
    return d === 'bill_estimate' ? 'This day will be billed as estimated.' : d === 'no_time' ? 'Nothing will be billed for this day.' : 'Decision cleared.';
  });
}

export async function soldOutAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await markSoldOut(ctx, text(form, 'date'), text(form, 'reason'));
    return 'Marked sold out.';
  });
}

export async function unSoldOutAction(slug: string, mode: string, id: string) {
  return run(slug, mode, (ctx) => unmarkSoldOut(ctx, id));
}

export async function addTruckAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await addTruck(ctx, text(form, 'name'));
    return 'Truck added.';
  });
}

// ---------------------------------------------------------------- invoices

export async function createInvoiceAction(slug: string, mode: string, jobId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const missing = text(form, 'missingTime');
    const invoice = await createInvoice(ctx, jobId, { terms: text(form, 'terms'), missingTime: missing === 'bill_estimate' || missing === 'no_time' ? missing : undefined, notBeforeMove: true });
    redirect(`${portalPath(ctx)}/invoices/${invoice.id}`);
  });
}

export async function invoiceOptionsAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateInvoiceOptions(ctx, id, {
      terms: text(form, 'terms'),
      invoiceDate: text(form, 'invoiceDate'),
      serviceTaxOn: ticked(form, 'serviceTaxOn'),
      remarks: text(form, 'remarks'),
    });
    return 'Saved.';
  });
}

export async function addInvoiceLineAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await addInvoiceLine(ctx, id, { section: text(form, 'section'), name: text(form, 'name'), unit: text(form, 'unit'), qty: text(form, 'qty'), rate: text(form, 'rate') });
    return 'Line added.';
  });
}

export async function updateInvoiceLineAction(slug: string, mode: string, id: string, lineId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateInvoiceLine(ctx, id, lineId, { section: text(form, 'section'), name: text(form, 'name'), unit: text(form, 'unit'), qty: text(form, 'qty'), rate: text(form, 'rate') });
    return 'Line saved.';
  });
}

export async function removeInvoiceLineAction(slug: string, mode: string, id: string, lineId: string) {
  return run(slug, mode, async (ctx) => {
    await removeInvoiceLine(ctx, id, lineId);
  });
}

export async function sendInvoiceAction(slug: string, mode: string, id: string) {
  return run(slug, mode, async (ctx) => {
    await sendInvoice(ctx, id);
    return 'Sent.';
  });
}

/** Returns the customer's payment link as the message, so the page can show and copy it. */
export async function invoiceLinkAction(slug: string, mode: string, id: string) {
  return run(slug, mode, (ctx) => invoiceLinkFor(ctx, id));
}

export async function voidInvoiceAction(slug: string, mode: string, id: string) {
  return run(slug, mode, (ctx) => voidInvoice(ctx, id));
}

export async function invoicePaymentAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const method = text(form, 'method');
    if (!isPaymentMethod(method)) throw new ValidationError('Choose how it was paid.');
    const result = await recordInvoicePayment(ctx, id, { amount: text(form, 'amount'), method, reference: text(form, 'reference'), paidOn: text(form, 'paidOn'), attemptKey: text(form, 'attemptKey') });
    if (!result.ok) throw new ValidationError(result.message);
    return 'Payment recorded.';
  });
}

// ---------------------------------------------------------------- settings and automations

export async function runDueEmailsAction(slug: string, mode: string) {
  return run(slug, mode, async (ctx) => {
    const r = await processDueAutomations(ctx);
    return `Sent ${r.sent}, cancelled ${r.cancelled}, failed ${r.failed}.`;
  });
}

export async function ruleAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    // "2 days" / "3 hours" from the Settings page; plain minutes still accepted.
    const unit = text(form, 'delayUnit');
    const amount = Number(text(form, unit ? 'delay' : 'delayMinutes'));
    const minutes = unit === 'days' ? amount * 1440 : unit === 'hours' ? amount * 60 : amount;
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 60 * 24 * 60) throw new ValidationError('Enter the wait as a whole number (up to 60 days).');
    // Move reminders are stored as minutes before the move's start (a negative delay).
    const before = text(form, 'before') === '1';
    await updateRule(ctx, id, { isActive: ticked(form, 'isActive'), delayMinutes: before ? -minutes : minutes });
    return 'Saved.';
  });
}

export async function newCatalogItemAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const item = await createCatalogItem(ctx, { name: text(form, 'name'), category: text(form, 'category'), unit: text(form, 'unit'), rate: text(form, 'rate') });
    return `Added "${item.name}".`;
  });
}

export async function catalogItemAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateCatalogItem(ctx, id, { rate: text(form, 'rate'), isActive: ticked(form, 'isActive') });
    return 'Saved.';
  });
}

export async function templateAction(slug: string, mode: string, id: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    await updateTemplate(ctx, id, { subject: text(form, 'subject'), body: text(form, 'body') });
    return 'Saved.';
  });
}

export async function termsPdfAction(slug: string, mode: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) throw new ValidationError('Choose the Terms & Conditions PDF.');
    const pdf = await uploadTermsPdf(ctx, { filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    return `Uploaded. Estimates sent from now on link to version ${pdf.version}.`;
  });
}

// ---------------------------------------------------------------- customer link pages

async function linkRequestFacts() {
  const h = await headers();
  return {
    ip: clientIp(h),
    userAgent: h.get('user-agent'),
  };
}

// ---------------------------------------------------------------- card payments (Authorize.net)

type Failed = { ok: false; message: string };

/** Like act(), for actions that hand data back to a client component instead of a message. */
async function answer<T extends { ok: true }>(fn: () => Promise<T>): Promise<T | Failed> {
  try {
    const result = await fn();
    revalidatePath('/console', 'layout');
    revalidatePath('/l', 'layout');
    return result;
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof ValidationError) return { ok: false, message: error.message };
    if (error instanceof ForbiddenError) return { ok: false, message: 'You do not have permission to do that.' };
    if (error instanceof NotFoundError) return { ok: false, message: 'That no longer exists, or you cannot access it.' };
    if (error instanceof UnauthenticatedError) return { ok: false, message: 'Your session has ended. Sign in again.' };
    await logServerError(error, { source: 'action' });
    return { ok: false, message: 'Something went wrong on our side, and it has been reported. You have not been charged twice: please try again.' };
  }
}

/** The card part of the customer's page: Authorize.net's one-time token, or a test card where none is connected. */
export type LinkCardInput =
  | { kind: 'authorizenet'; opaque: Opaque; funding: string; billing: BillingInput; attemptKey: string; expectedTotalCents: number }
  | { kind: 'mock'; cardToken: string; attemptKey: string }
  | { kind: 'saved'; attemptKey: string; expectedTotalCents: number };

export type LinkPayResult = { ok: true; status: PayResult['status']; message: string } | Failed;

async function payCardByLink(ctx: Awaited<ReturnType<typeof requireLinkContext>>, card: LinkCardInput, ip: string | null): Promise<PayResult> {
  const deposit = ctx.link?.purpose === 'hhmc.estimate';
  if (card.kind === 'saved') return paySavedCardByLink(ctx, { attemptKey: String(card.attemptKey), expectedTotalCents: Number(card.expectedTotalCents) });
  if (card.kind === 'mock') {
    const input = { cardToken: String(card.cardToken ?? '') || undefined, attemptKey: String(card.attemptKey) };
    const result = deposit ? await payDepositAndConfirmByLink(ctx, input) : await payInvoiceByLink(ctx, input);
    if (!result.ok) return { status: 'failed', message: result.message };
    return { status: 'succeeded', message: 'booked' in result ? depositMessage(result.booked === true, false) : 'Thank you! Your invoice is paid.' };
  }
  return payByLink(ctx, {
    opaque: card.opaque,
    funding: parseFunding(card.funding),
    billing: card.billing,
    attemptKey: String(card.attemptKey),
    expectedTotalCents: Number(card.expectedTotalCents),
    ip,
  });
}

/**
 * The estimate link's one button, "Sign and pay deposit": signs (consent, initials, typed name),
 * then pays the deposit with the card entered on the same page. If the estimate is already signed
 * (an earlier card was declined), only the payment is made.
 */
export async function signAndPayLinkAction(
  token: string,
  input: { consent: boolean; initials: Record<string, string>; signatureName: string; card: LinkCardInput | null },
): Promise<LinkPayResult> {
  return answer(async () => {
    const ctx = await requireLinkContext(token);
    const facts = await linkRequestFacts();
    const { estimate } = await openEstimateByLink(ctx);
    if (estimate.status !== 'signed') {
      const initials = Object.fromEntries(Object.entries(input.initials ?? {}).map(([k, v]) => [String(k).slice(0, 40), String(v ?? '').slice(0, 20)]));
      await signEstimateByLink(ctx, { consent: input.consent === true, initials, signatureName: String(input.signatureName ?? ''), ...facts });
    }
    if (!input.card) return { ok: true as const, status: 'succeeded' as const, message: 'Signed. Thank you!' };
    try {
      return { ok: true as const, ...(await payCardByLink(ctx, input.card, facts.ip)) };
    } catch (error) {
      // Signed, but the payment did not go through: the page offers the payment again.
      if (error instanceof ValidationError) return { ok: true as const, status: 'failed' as const, message: `Your estimate is signed. The deposit was not paid: ${error.message}` };
      throw error;
    }
  });
}

/** The invoice link's "Pay" (or a deposit paid after signing): a new card or the card on file. */
export async function payLinkAction(token: string, card: LinkCardInput): Promise<LinkPayResult> {
  return answer(async () => {
    const ctx = await requireLinkContext(token);
    const facts = await linkRequestFacts();
    return { ok: true as const, ...(await payCardByLink(ctx, card, facts.ip)) };
  });
}

/** "Check my payment" on the customer's page: a payment that was held or got no answer. */
export async function checkPaymentLinkAction(token: string): Promise<{ message: string }> {
  const result = await answer(async () => {
    const ctx = await requireLinkContext(token);
    const found = await checkPaymentByLink(ctx);
    return { ok: true as const, message: found?.message ?? 'Your card was not charged. You can pay now.' };
  });
  return { message: result.message };
}

/** "Check with Authorize.net" (managers) on a card payment that is held or got no answer. */
export async function checkPendingPaymentAction(slug: string, mode: string, paymentId: string) {
  return run(slug, mode, (ctx) => checkPendingPayment(ctx, paymentId));
}

/** "Charge remaining balance" (managers): the amount and attempt key were shown in the confirm dialog. */
export async function chargeBalanceAction(slug: string, mode: string, invoiceId: string, expectedTotalCents: number, attemptKey: string) {
  return run(slug, mode, async (ctx) => {
    const result = await chargeBalance(ctx, invoiceId, { attemptKey, expectedTotalCents });
    if (!result.ok) {
      // The decline is recorded (a failed payment and a note): show it on the page too.
      revalidatePath('/console', 'layout');
      throw new ValidationError(result.message);
    }
    return result.message;
  });
}

export async function refundPaymentAction(slug: string, mode: string, paymentId: string, _p: Form, form: FormData) {
  return run(slug, mode, async (ctx) => {
    const result = await refundJobPayment(ctx, paymentId, { amount: text(form, 'amount'), reason: text(form, 'reason') });
    if (!result.ok) throw new ValidationError(result.message);
    return result.message;
  });
}

/** "Check with Authorize.net": settles a refund whose answer was lost (pending verification). */
export async function verifyRefundAction(slug: string, mode: string, paymentId: string) {
  return run(slug, mode, async (ctx) => (await verifyRefund(ctx, paymentId)).message);
}

/** "Retry now" for a payment check (reconciliation) that failed or was incomplete. */
export async function retryReconciliationAction(slug: string, mode: string, day: string) {
  return run(slug, mode, async (ctx) => {
    // "yyyy-mm-dd: <status>, n/m matched, k mismatches"
    const status = (await retryReconciliation(ctx, day)).split(': ')[1]?.split(',')[0];
    if (status === 'skipped') throw new ValidationError('No card processor is connected in this mode, so there is nothing to check.');
    if (status === 'ok') return 'Checked: every payment that day matches Authorize.net.';
    if (status === 'mismatch') return 'Checked: some payments differ from Authorize.net. Review them under Payment checks.';
    throw new ValidationError(status === 'incomplete' ? 'Still incomplete: some payments could not be read from Authorize.net. It retries automatically.' : 'The check failed again: Authorize.net did not answer. It retries automatically.');
  });
}

export type RevealCardResult = { ok: true; details: CardDetails } | Failed;

/** "Show payment details" (managers): returns them; the look is written to the activity log. */
export async function revealCardAction(slug: string, mode: string, id: string): Promise<RevealCardResult> {
  return answer(async () => ({ ok: true as const, details: await revealSavedCard(await requireStaffPortalContext(slug, parseMode(mode)), id) }));
}

// ---------------------------------------------------------------- customer emails (preview → Send)

/** Send from the preview (services/email/compose.ts). Returns where the sent email can be viewed. */
export async function sendCustomerEmailAction(
  slug: string,
  mode: string,
  kind: string,
  recordId: string,
  form: FormData,
): Promise<ActionResult & { href?: string }> {
  let href: string | undefined;
  const result = await run(slug, mode, async (ctx) => {
    if (!isEmailKind(kind)) throw new NotFoundError();
    const { email, alreadySent } = await sendCustomerEmail(ctx, {
      kind,
      recordId,
      to: text(form, 'to'),
      cc: text(form, 'cc'),
      subject: text(form, 'subject'),
      body: typeof form.get('body') === 'string' ? (form.get('body') as string) : '',
      attemptKey: text(form, 'attemptKey'),
      resendOfId: text(form, 'resendOf') || null,
      confirmed: text(form, 'confirmed') === 'yes',
    });
    href = `${portalPath(ctx)}/emails/${email.id}`;
    if (alreadySent) return 'Already sent.';
    const sent = `Sent to ${email.toAddresses.join(', ')}${email.testMode ? ' (Test mode, marked [TEST])' : ''}.`;
    return email.error ? `${sent} ${email.error}` : sent;
  });
  return { ...result, href: result.ok ? href : undefined };
}

export async function refreshEmailStatusesAction(slug: string, mode: string, jobId: string | null, customerId: string | null) {
  return run(slug, mode, async (ctx) => {
    const r = await refreshEmailStatuses(ctx, { jobId: jobId ?? undefined, customerId: customerId ?? undefined });
    if (r.checked === 0) return 'Nothing to check.';
    return `Checked ${r.checked}: ${r.bounced} bounced${r.confirmed ? `, ${r.confirmed} confirmed as sent` : ''}.`;
  });
}

/** "Send updated calendar invite" / "Send calendar cancellation" (job page). */
export async function sendCalendarChangeAction(slug: string, mode: string, jobId: string, action: 'update' | 'cancel', attemptKey: string) {
  return run(slug, mode, async (ctx) => {
    const row = await sendCalendarChange(ctx, jobId, action === 'cancel' ? 'cancel' : 'update', attemptKey);
    if (row.status === 'failed') throw new ValidationError(`Not sent: ${row.error ?? 'Microsoft 365 refused it.'}`);
    return `${action === 'cancel' ? 'Cancellation' : 'Update'} sent to ${row.toAddresses.join(', ')}.${row.error ? ` Some days failed: ${row.error}` : ''}`;
  });
}
