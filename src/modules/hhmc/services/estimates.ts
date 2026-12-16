/**
 * Estimates: immutable, versioned snapshots of the quote, taken when sent (ref §3.5, §10).
 * Sent → Viewed → Signed, or Void. Sending v2 voids an unsigned v1 in the same transaction, so
 * a job never has two live estimates (a unique index refuses it too).
 *
 * Staff side: send, resend, void, the customer link. Customer side (through a customer link,
 * src/core/links): view, sign (ref §7.3), pay the deposit.
 */
import { describeManual, manualDetails, type ManualPaymentInput } from './manual-payment';
import { NO_TERMS_PDF, currentTermsPdf, termsPdfForEstimate } from './terms-pdf';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { isDemoMode } from '@/core/demo/demo';
import { withScope, type Scope } from '@/core/db/scope';
import { takeLock } from '@/core/db/lock';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import { saveFile } from '@/core/files/files';
import { linkFor } from '@/core/links/links';
import { sendHhmcNotification } from './email/notify';
import { providerFor, takePayment } from '@/core/payments/payments';
import { authorize, can } from '@/core/rbac/permissions';
import { nextRecordNumber } from '@/core/records/numbering';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { estimateEntity } from '../entities';
import { CORE, P } from '../permissions';
import { canSignEstimate, canVoidEstimate, isLiveEstimate, localDate, renderTemplate, scopeOfWorkBlock } from '../rules';
import { hhmcEstimates, hhmcInvoices, type EstimateSnapshot } from '../schema';
import { brandOf, loadSettings, termsUrlOf } from '../settings';
import { cancelQueued, enqueue } from './automations';
import {
  estimateLink,
  loadCustomer,
  loadEstimate,
  loadJob,
  loadTemplate,
  money,
  personName,
  PURPOSE,
  renderEmail,
} from './common';
import { estimateDocument } from './document';
import { certificateHtml, clausesFor, recordSignature, signedCopy, signingFlowFor, termsOf, validateEsign, type EsignInput } from './esign';
import { afterDepositPaid, jobDaysOf } from './booking';
import { moveStage } from './jobs';
import { mockCard, saveCard } from './saved-cards';
import { baseTotalCents, computeDeposit, lineTotalCents } from './pricing';
import { quoteSummary } from './quote';
import { teamMemberOrSelf } from './team';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Loads an estimate, takes its job's lock, then loads it again: everything that changes an
 * estimate or its deposit decides on the row as it is AFTER waiting for anyone else.
 */
async function lockedEstimate(s: Scope, estimateId: string) {
  const first = await loadEstimate(s, estimateId);
  await takeLock(s, `hhmc-estimates:${first.jobId}`);
  return loadEstimate(s, estimateId);
}

async function liveEstimates(s: Scope, jobId: string) {
  return s.db
    .select()
    .from(hhmcEstimates)
    .where(
      and(
        s.where(hhmcEstimates),
        eq(hhmcEstimates.jobId, jobId),
        inArray(hhmcEstimates.status, ['sent', 'viewed', 'signed']),
      ),
    );
}

/** Saves the estimate document through the core's files, when the person may store files. */
async function storeDocument(s: Scope, estimate: typeof hhmcEstimates.$inferSelect, label: string) {
  if (!can(s.ctx, CORE.filesWrite)) return null;
  const file = await saveFile(s, {
    filename: `${estimate.estimateNumber}-v${estimate.version}-${label}.html`,
    contentType: 'text/html; charset=utf-8',
    bytes: new TextEncoder().encode(estimateDocument(s.ctx.business.name, estimate, brandOf(await loadSettings(s.ctx), s.ctx.business.name))),
    subjectType: estimateEntity.key,
    subjectId: estimate.id,
  });
  await updateRecord(s, estimateEntity, estimate.id, { documentFileId: file.id });
  return file;
}

/**
 * Sends a new estimate version: snapshot the quote, void any unsigned live estimate, email the
 * customer "Please Sign" with their link (ref §2.1 step 4), move the job to Estimate Sent and
 * queue the drip (ref §9.2).
 */
export async function sendEstimate(ctx: BusinessContext, jobId: string, now: Date = new Date(), options: { sentByName?: string } = {}) {
  // Who is named as sending it (#12); the activity log still records who pressed the button.
  const sentByName = await teamMemberOrSelf(ctx, options.sentByName);
  return withScope(ctx, P.estimatesWrite, async (s) => {
    const automatic = (await loadSettings(ctx)).automaticCustomerEmails;
    // Everything this needs, before the email goes out (ARCHITECTURE rule 7).
    if (automatic) authorize(ctx, CORE.notificationsWrite);
    authorize(ctx, P.jobsWrite);
    await takeLock(s, `hhmc-estimates:${jobId}`);
    const job = await loadJob(s, jobId);
    if (job.stage !== 'qualified' && job.stage !== 'estimate_sent')
      throw new ValidationError('An estimate can only be sent before the job is booked.');
    const customer = await loadCustomer(s, job.customerId);
    if (!customer.email) throw new ValidationError('The customer has no email address. Add one to send the estimate.');
    const summary = await quoteSummary(s, jobId);
    if (summary.lines.length === 0) throw new ValidationError('Add at least one line to the quote first.');
    if (summary.totals.totalCents <= 0) throw new ValidationError('The quote total must be more than zero.');

    const live = await liveEstimates(s, jobId);
    // An archived (Data tab) signed estimate still counts: what a customer signed is never replaced.
    const [signedAnywhere] = await s.db
      .select({ id: hhmcEstimates.id })
      .from(hhmcEstimates)
      .where(and(s.where(hhmcEstimates, 'include'), eq(hhmcEstimates.jobId, jobId), eq(hhmcEstimates.status, 'signed')))
      .limit(1);
    if (signedAnywhere)
      throw new ValidationError('This job already has a signed estimate. It cannot be replaced.');
    for (const old of live) {
      await updateRecord(s, estimateEntity, old.id, { status: 'void', voidedAt: now, voidReason: 'Replaced by a newer version.' });
      await cancelQueued(s, { triggers: ['estimate_sent'], estimateId: old.id }, 'Replaced by a newer version.');
    }

    const settings = await loadSettings(ctx);
    const [previous] = await s.db
      .select({ version: hhmcEstimates.version, number: hhmcEstimates.estimateNumber })
      .from(hhmcEstimates)
      .where(and(s.where(hhmcEstimates, 'include'), eq(hhmcEstimates.jobId, jobId)))
      .orderBy(desc(hhmcEstimates.version))
      .limit(1);
    const version = (previous?.version ?? 0) + 1;
    // One number per job; versions count up under it.
    const estimateNumber =
      previous?.number ?? (await nextRecordNumber(s, estimateEntity, hhmcEstimates.estimateNumber, 'E'))[0];
    const { options: priceOptions, totals } = summary;
    const snapshot = await estimateSnapshot(s, job, customer, summary);
    const placeholder = placeholderTermsProblem(snapshot);
    if (placeholder && ctx.environment === 'live' && !isDemoMode())
      throw new ValidationError(`${placeholder} A manager must replace it with HHMC's approved wording in Settings › Documents and branding before an estimate can be issued in Live. (Test mode still works, with test emails only.)`);
    const deposit = computeDeposit(totals, priceOptions.depositBp, { byCard: false, convenienceFeeBp: priceOptions.convenienceFeeBp });
    const estimate = await createRecord(s, estimateEntity, {
      jobId,
      estimateNumber,
      version,
      status: 'sent',
      snapshot,
      subtotalCents: totals.subtotalCents,
      serviceTaxCents: totals.serviceTaxCents,
      convenienceFeeCents: totals.convenienceFeeCents,
      totalCents: totals.totalCents,
      depositCents: deposit.depositCents,
      sentAt: now,
      expiresAt: new Date(now.getTime() + settings.estimateExpiryDays * DAY),
      createdByName: sentByName,
      // Prepared: made, not emailed yet. Delivery is tracked apart from the status.
      deliveryStatus: 'not_sent',
    });
    await storeDocument(s, estimate, 'sent');
    // The customer is emailed by a manager from the preview ("Email estimate to customer"),
    // unless automatic customer emails are switched on (off by default).
    if (settings.automaticCustomerEmails) {
      const sent = await emailEstimate(s, estimate, customer, 'estimate_email');
      await updateRecord(s, estimateEntity, estimate.id, notificationDelivery(sent, customer.email, now));
    }
    await moveStage(s, jobId, 'estimate_sent', {}, now);
    await enqueue(s, 'estimate_sent', { jobId, estimateId: estimate.id, recipient: customer.email, optIn: job.automationOptIn }, now);
    return estimate;
  });
}

type QuoteSummary = Awaited<ReturnType<typeof quoteSummary>>;

/**
 * The contract a customer would sign must be HHMC's approved wording, never the placeholder the
 * app ships with: returns what is still placeholder, or null. (Fee and contract approval are
 * HHMC's legal and finance decision; this only refuses the known placeholder text.)
 */
export function placeholderTermsProblem(snapshot: Pick<EstimateSnapshot, 'termsTitle' | 'termsBody' | 'valuation'>): string | null {
  const isPlaceholder = (text: string | null | undefined) => /PLACEHOLDER/i.test(text ?? '');
  if (isPlaceholder(snapshot.termsTitle) || isPlaceholder(snapshot.termsBody) || !snapshot.termsBody?.trim()) return `The Terms & Conditions ("${snapshot.termsTitle}") are still placeholder wording.`;
  if (isPlaceholder(snapshot.valuation)) return 'The valuation (Basic Coverage) wording is still placeholder text.';
  return null;
}

/** The frozen copy of the quote an estimate keeps: what the customer sees and signs. */
async function estimateSnapshot(
  s: Scope,
  job: Awaited<ReturnType<typeof loadJob>>,
  customer: Awaited<ReturnType<typeof loadCustomer>>,
  summary: QuoteSummary,
): Promise<EstimateSnapshot> {
  const terms = await loadTemplate(s, `terms_${job.serviceType}`);
  const valuation = await loadTemplate(s, 'valuation_basic');
  const { options, totals, lines } = summary;
  const contractValues = { businessName: s.ctx.business.name, customerName: personName(customer), originAddress: job.originAddress ?? '', moveDate: job.moveDate ?? '' };
  return {
    title: `${job.serviceType === 'local' ? 'Local' : job.serviceType === 'intrastate' ? 'Intrastate' : 'Interstate'} Estimate for ${personName(customer)}`,
    customerName: personName(customer),
    customerEmail: customer.email,
    originAddress: job.originAddress,
    destinationAddress: job.destinationAddress,
    extraStops: job.extraStops,
    moveDate: job.moveDate,
    arrivalWindow: job.arrivalWindow,
    serviceType: job.serviceType,
    jobType: job.jobType,
    crewSize: job.crewSize,
    trucks: job.trucks,
    scopeOfWork: job.scopeOfWork,
    lines: lines.map((l) => ({
      section: l.section,
      name: l.name,
      unit: l.unit,
      qtyHundredths: l.qtyHundredths,
      rateCents: l.rateCents,
      discountType: l.discountType,
      discountValue: l.discountValue,
      totalCents: lineTotalCents(l),
      description: l.description,
      jobDayId: l.jobDayId ?? null,
    })),
    sections: totals.sections,
    serviceTaxOn: options.serviceTaxOn,
    convenienceFeeOn: options.convenienceFeeOn,
    serviceTaxBp: options.serviceTaxBp,
    convenienceFeeBp: options.convenienceFeeBp,
    depositBp: options.depositBp,
    termsTitle: terms?.name ?? 'Terms & Conditions',
    // The contract names the customer, the origin and the date (HHMC's own wording, PAR-14).
    termsBody: renderTemplate(terms?.body ?? '', contractValues),
    valuation: renderTemplate(valuation?.body ?? 'Basic Coverage: $0.60 per pound per article, at no charge.', contractValues),
    termsPdf: await currentTermsPdf(s).then((pdf) => (pdf ? { fileId: pdf.fileId, filename: pdf.filename, version: pdf.version } : null)),
  } satisfies EstimateSnapshot;
}

/**
 * The estimate as it would be made now, without making it (#10 "preview the estimate PDF before
 * sending"): nothing is saved, numbered or emailed.
 */
export async function previewEstimate(ctx: BusinessContext, jobId: string) {
  return withScope(ctx, P.jobsRead, async (s) => {
    const job = await loadJob(s, jobId);
    const customer = await loadCustomer(s, job.customerId);
    const summary = await quoteSummary(s, jobId);
    const snapshot = await estimateSnapshot(s, job, customer, summary);
    const deposit = computeDeposit(summary.totals, summary.options.depositBp, { byCard: summary.options.convenienceFeeOn, convenienceFeeBp: summary.options.convenienceFeeBp });
    return { job, customer, snapshot, totals: summary.totals, deposit };
  });
}

async function emailEstimate(
  s: Scope,
  estimate: typeof hhmcEstimates.$inferSelect,
  customer: Awaited<ReturnType<typeof loadCustomer>>,
  templateKey: string,
) {
  if (!customer.email) throw new ValidationError('The customer has no email address.');
  const email = await renderEmail(s, templateKey, {
    businessName: s.ctx.business.name,
    firstName: customer.firstName,
    customerName: personName(customer),
    estimateTitle: estimate.snapshot.title,
    estimateNumber: estimate.estimateNumber,
    estimateTotal: money(baseTotalCents(estimate)),
    link: await estimateLink(s, estimate),
    termsUrl: termsUrlOf(await loadSettings(s.ctx)),
    scopeOfWork: scopeOfWorkBlock(estimate.snapshot.scopeOfWork),
  });
  return sendHhmcNotification(s, {
    recipient: customer.email,
    subject: email.subject,
    body: email.body,
    subjectType: estimateEntity.key,
    subjectId: estimate.id,
  });
}

/**
 * "Resend Link" (ref §3.3 right column): the same estimate, emailed again without a preview.
 * Only with automatic customer emails on; otherwise managers use "Email estimate to customer".
 */
export async function resendEstimate(ctx: BusinessContext, estimateId: string) {
  return withScope(ctx, P.estimatesWrite, async (s) => {
    if (!(await loadSettings(ctx)).automaticCustomerEmails)
      throw new ValidationError('Use "Email estimate to customer": it shows the email before it is sent.');
    authorize(ctx, CORE.notificationsWrite);
    const estimate = await loadEstimate(s, estimateId);
    if (estimate.status !== 'sent' && estimate.status !== 'viewed')
      throw new ValidationError('Only an estimate waiting for a signature can be resent.');
    if (estimate.expiresAt && estimate.expiresAt.getTime() <= Date.now())
      throw new ValidationError('This estimate has expired: send a new version instead.');
    const job = await loadJob(s, estimate.jobId);
    const customer = await loadCustomer(s, job.customerId);
    const sent = await emailEstimate(s, estimate, customer, 'estimate_email');
    await updateRecord(s, estimateEntity, estimate.id, notificationDelivery(sent, customer.email, new Date()));
  });
}

/** The estimate's delivery record after an automatic email (core notifications). */
function notificationDelivery(sent: { status?: string; error?: string | null } | null | undefined, to: string | null, now: Date) {
  const ok = !sent || sent.status === undefined || sent.status === 'sent' || sent.status === 'queued';
  return ok ? { deliveryStatus: 'sent' as const, deliveredAt: now, deliveryTo: to, deliveryError: null } : { deliveryStatus: 'failed' as const, deliveryTo: to, deliveryError: (sent?.error ?? 'The email could not be sent.').slice(0, 500) };
}

/** Voids an unsigned estimate. If none is left in force, the job goes back to Qualified. */
export async function voidEstimate(ctx: BusinessContext, estimateId: string, reason: string, now: Date = new Date()) {
  const why = reason.trim() || 'Voided by staff.';
  return withScope(ctx, P.estimatesWrite, async (s) => {
    const estimate = await lockedEstimate(s, estimateId);
    if (!canVoidEstimate(estimate.status))
      throw new ValidationError(estimate.status === 'signed' ? 'A signed estimate cannot be voided.' : 'This estimate is already void.');
    await updateRecord(s, estimateEntity, estimateId, { status: 'void', voidedAt: now, voidReason: why.slice(0, 500) });
    if (can(ctx, P.jobsWrite))
      await cancelQueued(s, { triggers: ['estimate_sent'], estimateId }, 'The estimate was voided.');
    const job = await loadJob(s, estimate.jobId);
    if (job.stage === 'estimate_sent' && (await liveEstimates(s, job.id)).length === 0) {
      authorize(ctx, P.jobsWrite);
      await moveStage(s, job.id, 'qualified', {}, now);
    }
  });
}

/** The customer's link, for "Copy link" on the Job page. */
export async function customerLinkFor(ctx: BusinessContext, estimateId: string) {
  return withScope(ctx, P.estimatesWrite, async (s) => {
    const estimate = await loadEstimate(s, estimateId);
    if (!isLiveEstimate(estimate.status)) throw new ValidationError('A void estimate has no link.');
    return await estimateLink(s, estimate);
  });
}

// ---------------------------------------------------------------- customer side (link only)

/** Refuses anything but a customer link for exactly this estimate. */
function requireEstimateLink(ctx: BusinessContext, estimateId: string) {
  if (!linkFor(ctx, PURPOSE.estimate, estimateId)) throw new NotFoundError();
}

/** What the customer sees. Opening it the first time marks it Viewed (ref §2.1 step 6). */
/** `markViewed: false`: a staff preview from the console, which must not count as the customer opening it. */
export async function openEstimateByLink(ctx: BusinessContext, now: Date = new Date(), options: { markViewed?: boolean } = {}) {
  const estimateId = ctx.link?.subjectId ?? '';
  requireEstimateLink(ctx, estimateId);
  return withScope(ctx, P.customerEstimate, async (s) => {
    let estimate = await lockedEstimate(s, estimateId);
    const expired = estimate.status !== 'signed' && estimate.expiresAt !== null && estimate.expiresAt.getTime() <= now.getTime();
    if (estimate.status === 'void') return { estimate, settings: await loadSettings(ctx), job: null, expired, termsPdf: null };
    if (estimate.status === 'sent' && options.markViewed !== false) {
      estimate = await updateRecord(s, estimateEntity, estimateId, { status: 'viewed', viewedAt: now });
    }
    const job = await loadJob(s, estimate.jobId);
    return { estimate, settings: await loadSettings(ctx), job, expired, termsPdf: await termsPdfForEstimate(s, estimate.snapshot) };
  });
}

export type SignatureInput = EsignInput;

/**
 * E-sign (docs/legal/esignature-compliance.md). NY moves: one tick box (Terms & Conditions and
 * consent to sign electronically) and the typed full name. Interstate moves: consent, initials on
 * each required clause, typed full name. The flow follows the estimate's frozen service type. Time, IP and browser are stored,
 * with a tamper-evident record of exactly what was signed (services/esign.ts).
 */
export async function signEstimateByLink(ctx: BusinessContext, input: SignatureInput, now: Date = new Date()) {
  const estimateId = ctx.link?.subjectId ?? '';
  requireEstimateLink(ctx, estimateId);
  return withScope(ctx, P.customerEstimate, async (s) => {
    const estimate = await lockedEstimate(s, estimateId);
    const problem = canSignEstimate(estimate.status, estimate.expiresAt, now);
    if (problem) throw new ValidationError(problem);
    const jobNow = await loadJob(s, estimate.jobId);
    if (jobNow.stage !== 'estimate_sent') throw new ValidationError('This estimate can no longer be signed. Please contact us.');
    // Which Terms & Conditions the customer was shown (managers' feedback round 1), and its fingerprint.
    const terms = await termsOf(s, estimate, NO_TERMS_PDF);
    const flow = signingFlowFor(estimate.snapshot.serviceType);
    const clauses = clausesFor(estimate.snapshot, terms.version, terms.pdfSha256 !== null, flow);
    const { name, initials } = validateEsign(input, clauses, flow);
    const settings = await loadSettings(s.ctx);
    const signed = await updateRecord(s, estimateEntity, estimateId, {
      status: 'signed',
      signedAt: now,
      viewedAt: estimate.viewedAt ?? now,
      valuationInitials: initials.valuation ?? null,
      signatureName: name,
      signedIp: (input.ip ?? '').slice(0, 100) || null,
      signedUserAgent: (input.userAgent ?? '').slice(0, 500) || null,
      signedTermsVersion: terms.version,
    });
    const brand = brandOf(settings, s.ctx.business.name);
    await recordSignature(s, {
      estimate: signed,
      customerId: jobNow.customerId,
      name,
      initials,
      clauses,
      flow,
      termsUrl: termsUrlOf(settings),
      terms,
      ip: input.ip,
      userAgent: input.userAgent,
      now,
      render: (certificate) => estimateDocument(s.ctx.business.name, signed, brand).replace(/<\/body>/i, `${certificateHtml(certificate)}</body>`),
    });
    await cancelQueued(s, { triggers: ['estimate_sent'], jobId: estimate.jobId }, 'The estimate was signed.');
    await storeDocument(s, signed, 'signed');
    const job = await loadJob(s, estimate.jobId);
    // The customer's own copy goes out only with automatic customer emails on (off by default).
    if ((await loadSettings(ctx)).automaticCustomerEmails)
      await emailEstimate(s, signed, await loadCustomer(s, job.customerId), 'estimate_signed');
    return signed;
  });
}

/** The deposit the customer pays by card: deposit % × (subtotal + tax), no card fee (FEE-0). */
export function depositDueByCard(estimate: typeof hhmcEstimates.$inferSelect) {
  return computeDeposit(
    { subtotalCents: estimate.subtotalCents, serviceTaxCents: estimate.serviceTaxCents },
    estimate.snapshot.depositBp,
    { byCard: false, convenienceFeeBp: 0 },
  );
}

/**
 * The job a deposit can be taken for now. Throws (before any card is charged) when the estimate
 * is not signed, the deposit is already paid, the move is past that point, or it was invoiced.
 */
export async function depositJob(s: Scope, estimate: typeof hhmcEstimates.$inferSelect) {
  if (estimate.status !== 'signed') throw new ValidationError('The estimate must be signed before the deposit is paid.');
  if (estimate.depositPaymentId || estimate.depositPaidCents > 0) throw new ValidationError('The deposit has already been paid.');
  const job = await loadJob(s, estimate.jobId);
  if (job.stage !== 'estimate_sent' && job.stage !== 'booked')
    throw new ValidationError('A deposit can no longer be taken for this move. Please contact us.');
  const [invoice] = await s.db
    .select({ id: hhmcInvoices.id })
    .from(hhmcInvoices)
    .where(and(s.where(hhmcInvoices, 'include'), eq(hhmcInvoices.jobId, job.id), ne(hhmcInvoices.status, 'void')))
    .limit(1);
  if (invoice) throw new ValidationError('This move has been invoiced: pay the invoice instead of a deposit.');
  // No bookings in the past (BOOK-1): a customer's card is never charged a deposit for a move
  // date that has passed, since the move could not be confirmed. Staff may still record one.
  if (s.ctx.link && job.stage === 'estimate_sent') {
    const [first] = await jobDaysOf(s, job.id);
    const moveDate = first?.dayDate ?? job.moveDate;
    if (moveDate && moveDate < localDate(new Date(), s.ctx.business.timeZone))
      throw new ValidationError('The move date on this estimate has passed, so the deposit cannot be paid online. Please contact us to pick a new date.');
  }
  return job;
}

/** A deposit payment has succeeded: the estimate shows it and the receipt is queued. */
export async function applyDeposit(
  s: Scope,
  estimate: typeof hhmcEstimates.$inferSelect,
  job: Awaited<ReturnType<typeof loadJob>>,
  payment: { id: string; amountCents: number },
  now: Date = new Date(),
) {
  await updateRecord(s, estimateEntity, estimate.id, { depositPaymentId: payment.id, depositPaidCents: payment.amountCents });
  const customer = await loadCustomer(s, job.customerId);
  await enqueue(s, 'payment_received', { jobId: job.id, paymentId: payment.id, recipient: customer.email, optIn: job.automationOptIn }, now);
}

/** The estimate, read again after waiting for anyone else changing it or its deposit. */
export async function estimateForDeposit(s: Scope, estimateId: string) {
  return lockedEstimate(s, estimateId);
}

/** Applies a deposit payment (a test card through a link, or cash/check/card taken by staff). */
async function takeDeposit(
  s: Scope,
  estimate: typeof hhmcEstimates.$inferSelect,
  input: { method: 'card' | 'cash' | 'check' | 'other'; cardToken?: string; attemptKey: string; manual?: { paidAt: Date; reference: string | null } },
) {
  const job = await depositJob(s, estimate);
  const due =
    input.method === 'card'
      ? depositDueByCard(estimate)
      : computeDeposit(estimate, estimate.snapshot.depositBp, { byCard: false, convenienceFeeBp: 0 });
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(input.attemptKey)) throw new ValidationError('Reload the page and try again.');
  const base = `Deposit for ${job.jobNumber} (${estimate.estimateNumber} v${estimate.version})${due.cardFeeCents ? `, incl. card fee ${money(due.cardFeeCents)}` : ''}`;
  const payment = await takePayment(s, {
    amountCents: due.totalDueCents,
    feeCents: due.cardFeeCents,
    description: input.manual ? describeManual(base, input.method, input.manual.reference) : base,
    ...(input.manual ? { recordOnly: true, paidAt: input.manual.paidAt } : {}),
    idempotencyKey: `hhmc-deposit:${estimate.id}:${input.attemptKey}`,
    customerId: job.customerId,
    method: input.method,
    paymentMethodToken: input.cardToken,
    subjectType: estimateEntity.key,
    subjectId: estimate.id,
  });
  if (payment.status !== 'succeeded')
    return { ok: false as const, message: payment.failureReason ?? 'The payment did not go through.' };
  await applyDeposit(s, estimate, job, payment);
  return { ok: true as const, payment, job };
}

/**
 * Pay Deposit with a TEST card (no card processor connected: local development, the demo site).
 * With Authorize.net connected the customer pays through its hosted card form instead
 * (card-payments.ts). The job then waits for a manager to confirm the move (afterDepositPaid, BOOK-2).
 */
export async function payDepositByLink(ctx: BusinessContext, input: { cardToken?: string; attemptKey: string }) {
  const estimateId = ctx.link?.subjectId ?? '';
  requireEstimateLink(ctx, estimateId);
  if (providerFor(ctx.environment).name !== 'mock') throw new ValidationError('Reload the page to pay with your card.');
  return withScope(ctx, P.customerEstimate, async (s) => {
    const estimate = await lockedEstimate(s, estimateId);
    const paid = await takeDeposit(s, estimate, { method: 'card', cardToken: input.cardToken, attemptKey: input.attemptKey });
    // The test card is kept "on file", so the balance can be charged the same way as with Authorize.net.
    if (paid.ok) await saveCard(s, paid.job.customerId, mockCard(input.cardToken));
    return paid;
  });
}

/**
 * What the customer's page calls: pays the deposit, then marks the work request "Paid, needs
 * scheduling" for a manager to confirm (BOOK-2: confirming is never automatic).
 */
export async function payDepositAndConfirmByLink(ctx: BusinessContext, input: { cardToken?: string; attemptKey: string }) {
  const result = await payDepositByLink(ctx, input);
  if (!result.ok) return result;
  return { ...result, booked: await afterDepositPaid(ctx, result.job.id) };
}

/**
 * Staff record a deposit taken outside the software (Receive Payment, ref §7.2): cash, check,
 * card via Shopify or other. Recorded only; never sent to a card processor.
 */
export async function recordDeposit(ctx: BusinessContext, estimateId: string, input: ManualPaymentInput, now: Date = new Date()) {
  if (ctx.link) throw new ForbiddenError(P.jobsWrite);
  const manual = manualDetails(input, ctx.business.timeZone, now);
  return withScope(ctx, P.jobsWrite, async (s) => {
    // Everything the flow needs, before the card is charged (ARCHITECTURE rule 7).
    authorize(ctx, CORE.paymentsWrite);
    authorize(ctx, P.estimatesWrite);
    const estimate = await lockedEstimate(s, estimateId);
    return takeDeposit(s, estimate, { method: input.method, attemptKey: input.attemptKey, manual });
  });
}



/** The name the signed copy is served under on the customer's link: /l/<token>/file/signed-copy.html */
export const SIGNED_COPY_LINK_NAME = 'signed-copy.html';

/** The customer's signed copy (with the e-signature record printed on it); null before signing. */
export async function signedCopyByLink(ctx: BusinessContext, name: string) {
  if (name !== SIGNED_COPY_LINK_NAME) return null;
  const estimateId = ctx.link?.subjectId ?? '';
  requireEstimateLink(ctx, estimateId);
  return withScope(ctx, P.customerEstimate, (s) => signedCopy(s, estimateId));
}

export type BookingOutcome = { booked: boolean; cancelled: boolean; days: { date: string; startTime: string }[]; arrivalWindow: string | null };

/**
 * What the customer's page says about their date, from the booking itself (never from the
 * payment): "booked" only when the move is on the calendar with its capacity reserved.
 */
export async function bookingOutcomeByLink(ctx: BusinessContext): Promise<BookingOutcome> {
  const estimateId = ctx.link?.subjectId ?? '';
  requireEstimateLink(ctx, estimateId);
  return withScope(ctx, P.customerEstimate, async (s) => {
    const estimate = await loadEstimate(s, estimateId);
    const job = await loadJob(s, estimate.jobId);
    const booked = job.stage === 'booked' || job.stage === 'completed' || job.stage === 'closed';
    const days = booked ? (await jobDaysOf(s, job.id)).map((d) => ({ date: d.dayDate, startTime: d.startTime })) : [];
    return { booked, cancelled: job.stage === 'cancelled' || job.stage === 'lost', days, arrivalWindow: job.arrivalWindow };
  });
}

/** The estimate's number, for its short link (an old long link being redirected). Link only. */
export async function estimateNumberByLink(ctx: BusinessContext, estimateId: string): Promise<string | null> {
  if (!linkFor(ctx, PURPOSE.estimate, estimateId)) return null;
  return withScope(ctx, P.customerEstimate, async (s) => {
    const [row] = await s.db
      .select({ number: hhmcEstimates.estimateNumber })
      .from(hhmcEstimates)
      .where(and(s.where(hhmcEstimates, 'include'), eq(hhmcEstimates.id, estimateId)))
      .limit(1);
    return row?.number ?? null;
  });
}
