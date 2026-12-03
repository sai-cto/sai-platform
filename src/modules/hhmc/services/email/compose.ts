/**
 * ESTIMATE AND INVOICE EMAILS, SENT ONLY BY A MANAGER (docs/hhmc-emails.md).
 *
 * 1. emailDraft(): what the preview shows: To (the customer), CC, subject and body from the
 *    template, the customer's link and the attachments (estimate or invoice PDF; the Terms &
 *    Conditions PDF with an estimate). Nothing is sent or stored.
 * 2. sendCustomerEmail(): the manager pressed Send and confirmed. The PDFs are built again and
 *    stored, a history row is written ("sending"), the email goes to the mail channel, and the
 *    row becomes "sent" or "failed" with the provider's error. A failure is never shown as sent.
 * 3. refreshEmailStatuses(): asks the provider about bounces (scheduled, and "Check status").
 *
 * Where it may go:
 *   Test mode (sandbox) – ONLY to the test inbox (HHMC_TEST_EMAIL_TO), whatever was typed; the
 *                        subject starts "[TEST]". No test inbox set: nothing is sent.
 *   Live               – only when Settings › "Email customers from Live" is on, and only to
 *                        EMAIL_ALLOWED_RECIPIENTS when the server sets that list.
 *   Pilot              – Test mode only (to the test inbox); never Live.
 *   Demo               – never.
 */
import { and, desc, eq, inArray, lt, or, isNull, gte } from 'drizzle-orm';
import { customers, files, payments } from '@/core/db/schema/tenant';
import { withScope, type Scope } from '@/core/db/scope';
import { isDemoMode } from '@/core/demo/demo';
import { isPilotMode } from '@/core/demo/pilot';
import { ForbiddenError, NotFoundError, ValidationError } from '@/core/errors';
import { readFile, saveFile } from '@/core/files/files';
import { isUuid } from '@/core/ids';
import type { LinkFile } from '@/core/modules/contract';
import { authorize, can } from '@/core/rbac/permissions';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatDateTime, formatDay, formatMoney } from '@/ui/format';
import { customerEmailEntity, estimateEntity, invoiceEntity, jobEntity } from '../../entities';
import { CORE, P } from '../../permissions';
import { renderTemplate, SERVICE_TYPE_LABELS, TERMS_LABELS } from '../../rules';
import { hhmcCustomerEmails, hhmcEstimates, hhmcInvoices, type CalendarInvite, type CustomerEmailAttachment, type CustomerEmailKind } from '../../schema';
import { brandOf, loadSettings } from '../../settings';
import { estimateLink, invoiceLink, loadCustomer, loadEstimate, loadInvoice, loadJob, loadTemplate, personName } from '../common';
import { balanceOf, cardBalanceOf, invoiceLines, issueInvoiceWithoutEmail } from '../invoices';
import { baseTotalCents, computeDeposit, lineTotalCents } from '../pricing';
import { termsPdfForEstimate } from '../terms-pdf';
import { mailChannel, mailFrom, testInbox, type MailAttachment } from './channel';
import { plannedInvites, saveInvites, syncInvites, type PlannedInvite } from './booking-invites';
import { jobDaysOf } from '../booking';
import { estimatePdf, invoicePdf, type PdfBrand, type PdfLine } from './pdf-documents';

/** What a manager previews and sends ("calendar" rows are written by booking-invites.ts). */
export type EmailKind = Exclude<CustomerEmailKind, 'calendar'>;
export const EMAIL_KINDS: EmailKind[] = ['estimate', 'invoice', 'booking'];
export const isEmailKind = (k: unknown): k is EmailKind => EMAIL_KINDS.includes(k as EmailKind);
/** The booking confirmation starts from HHMC's own "You're Booked!" template. */
export const TEMPLATE_KEYS: Record<EmailKind, string> = { estimate: 'estimate_email', invoice: 'invoice_email', booking: 'booked' };

/** Merge fields the estimate and invoice templates may use (Settings › Templates lists them). */
export const MERGE_FIELDS: { key: string; label: string; kinds: EmailKind[] }[] = [
  { key: 'firstName', label: "Customer's first name", kinds: ['estimate', 'invoice', 'booking'] },
  { key: 'customerName', label: "Customer's full name", kinds: ['estimate', 'invoice', 'booking'] },
  { key: 'businessName', label: 'Business name', kinds: ['estimate', 'invoice', 'booking'] },
  { key: 'jobNumber', label: 'Work request number', kinds: ['estimate', 'invoice', 'booking'] },
  { key: 'moveDate', label: 'Move date', kinds: ['estimate', 'invoice', 'booking'] },
  { key: 'originAddress', label: 'Moving from', kinds: ['estimate', 'invoice', 'booking'] },
  { key: 'destinationAddress', label: 'Moving to', kinds: ['estimate', 'invoice', 'booking'] },
  { key: 'link', label: "Customer's link (estimate and booking: their signed estimate and deposit; invoice: pay)", kinds: ['estimate', 'invoice', 'booking'] },
  { key: 'arrivalWindow', label: 'Arrival window', kinds: ['booking'] },
  { key: 'moveDays', label: 'Move days and times (one per line)', kinds: ['booking'] },
  { key: 'estimateNumber', label: 'Estimate number', kinds: ['booking'] },
  { key: 'estimateTitle', label: 'Estimate title', kinds: ['estimate'] },
  { key: 'estimateNumber', label: 'Estimate number', kinds: ['estimate'] },
  { key: 'estimateTotal', label: 'Estimate total', kinds: ['estimate'] },
  { key: 'estimateTotalByCard', label: 'Estimate total paid by credit card', kinds: ['estimate'] },
  { key: 'depositDue', label: 'Deposit', kinds: ['estimate'] },
  { key: 'depositDueByCard', label: 'Deposit paid by credit card (with the card fee)', kinds: ['estimate'] },
  { key: 'validUntil', label: 'Estimate valid until', kinds: ['estimate'] },
  { key: 'invoiceNumber', label: 'Invoice number', kinds: ['invoice'] },
  { key: 'invoiceTotal', label: 'Invoice total', kinds: ['invoice'] },
  { key: 'depositPaid', label: 'Deposit received', kinds: ['invoice'] },
  { key: 'balanceDue', label: 'Balance due', kinds: ['invoice'] },
  { key: 'balanceDueByCard', label: 'Balance due paid by credit card (with the card fee)', kinds: ['invoice'] },
  { key: 'dueDate', label: 'Invoice due date', kinds: ['invoice'] },
];

const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;
const MAX_RECIPIENTS = 10;

/** "a@example.com, b@example.org" → addresses (refuses anything that is not one). */
export function parseAddresses(value: string, field: string): string[] {
  const list = value
    .split(/[,;\s]+/)
    .map((a) => a.trim())
    .filter(Boolean);
  for (const a of list) if (!EMAIL_RE.test(a)) throw new ValidationError(`${field}: "${a.slice(0, 80)}" is not an email address.`);
  if (list.length > MAX_RECIPIENTS) throw new ValidationError(`${field}: at most ${MAX_RECIPIENTS} addresses.`);
  return [...new Set(list.map((a) => a.toLowerCase()))];
}

function allowedRecipients(): Set<string> | null {
  const list = (process.env.EMAIL_ALLOWED_RECIPIENTS ?? '')
    .split(/[,;\s]+/)
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);
  return list.length ? new Set(list) : null;
}

export type SendingRule =
  | { mode: 'test'; redirectTo: string }
  | { mode: 'live' }
  | { mode: 'blocked'; reason: string };

/** Where an email from this business and mode may go, before anything is typed. */
export async function sendingRule(ctx: BusinessContext): Promise<SendingRule> {
  if (isDemoMode()) return { mode: 'blocked', reason: 'Emails are never sent from the demo site.' };
  if (!mailChannel()) return { mode: 'blocked', reason: 'Email sending is not set up on this server (no mail provider). Nothing can be sent from here.' };
  if (ctx.environment === 'sandbox') {
    const inbox = testInbox();
    return inbox ? { mode: 'test', redirectTo: inbox } : { mode: 'blocked', reason: 'Test mode has no test inbox on this server (HHMC_TEST_EMAIL_TO), so nothing can be sent from Test mode.' };
  }
  // The pilot (real data, not live yet) never emails a customer; its Test mode may still send
  // to the test inbox above, so the sending can be checked on the hosted site.
  if (isPilotMode()) return { mode: 'blocked', reason: 'Live emails are never sent from the pilot site. Use Test mode: it sends only to the test inbox.' };
  const settings = await loadSettings(ctx);
  if (!settings.liveCustomerEmails)
    return { mode: 'blocked', reason: 'Emailing customers from Live is switched off (Settings › "Email customers from Live"). Use Test mode to try it out.' };
  return { mode: 'live' };
}

type Built = {
  kind: EmailKind;
  jobId: string;
  customerId: string;
  estimateId: string | null;
  invoiceId: string | null;
  customerEmail: string | null;
  values: Record<string, string>;
  link: string | null;
  attachments: { name: string; which: 'estimate' | 'invoice' | 'terms'; make: () => Promise<MailAttachment & { fileId: string | null }> }[];
  title: string;
  /** Booking: the calendar invites (one per job day). */
  invites: PlannedInvite[];
};

function pdfBrand(ctx: BusinessContext, settings: Awaited<ReturnType<typeof loadSettings>>): PdfBrand {
  const b = brandOf(settings, ctx.business.name);
  return { ...b, businessName: ctx.business.name };
}

const pct = (bp: number) => `${bp / 100}%`;
const safeName = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-');

/** Everything about the estimate or invoice the email and its PDFs need. */
async function build(s: Scope, kind: EmailKind, recordId: string, now: Date): Promise<Built> {
  if (!isUuid(recordId)) throw new NotFoundError();
  const settings = await loadSettings(s.ctx);
  const brand = pdfBrand(s.ctx, settings);
  if (kind === 'booking') {
    const job = await loadJob(s, recordId);
    if (job.stage !== 'booked' && job.stage !== 'completed') throw new ValidationError('Confirm the move first: the booking confirmation is for a confirmed move.');
    const days = await jobDaysOf(s, job.id);
    if (days.length === 0) throw new ValidationError('Add the move days first.');
    const [signed] = await s.db
      .select()
      .from(hhmcEstimates)
      .where(and(s.where(hhmcEstimates), eq(hhmcEstimates.jobId, job.id), eq(hhmcEstimates.status, 'signed')))
      .limit(1);
    const est = signed ? await build(s, 'estimate', signed.id, now) : null;
    const invites = plannedInvites(job, days);
    const customer = await loadCustomer(s, job.customerId);
    return {
      kind,
      jobId: job.id,
      customerId: customer.id,
      estimateId: signed?.id ?? null,
      invoiceId: null,
      customerEmail: customer.email,
      values: {
        ...common(s.ctx, customer, job),
        ...(est ? { estimateNumber: est.values.estimateNumber, estimateTotal: est.values.estimateTotal } : {}),
        arrivalWindow: job.arrivalWindow ?? '',
        moveDays: invites.map((i) => i.label).join('\n'),
        link: est?.link ?? '',
      },
      link: est?.link ?? null,
      attachments: est ? est.attachments.filter((a) => a.which === 'estimate') : [],
      title: job.jobNumber,
      invites,
    };
  }
  if (kind === 'estimate') {
    const e = await loadEstimate(s, recordId);
    if (e.status === 'void') throw new ValidationError('This estimate is void: send the one in force instead.');
    const job = await loadJob(s, e.jobId);
    const customer = await loadCustomer(s, job.customerId);
    const snap = e.snapshot;
    const link = estimateLink(s, e);
    const expired = !e.signedAt && e.expiresAt !== null && e.expiresAt.getTime() <= now.getTime();
    if (expired) throw new ValidationError('This estimate has expired: send a new version first.');
    const deposit = computeDeposit(e, snap.depositBp, { byCard: false, convenienceFeeBp: snap.convenienceFeeBp });
    const depositByCard = computeDeposit(e, snap.depositBp, { byCard: snap.convenienceFeeOn, convenienceFeeBp: snap.convenienceFeeBp });
    const values = {
      ...common(s.ctx, customer, job),
      estimateTitle: snap.title,
      estimateNumber: e.estimateNumber,
      estimateTotal: formatMoney(baseTotalCents(e)),
      estimateTotalByCard: formatMoney(e.totalCents),
      depositDue: formatMoney(deposit.depositCents),
      depositDueByCard: formatMoney(depositByCard.totalDueCents),
      validUntil: e.expiresAt ? formatDateTime(e.expiresAt) : '',
      link,
    };
    const termsPdf = await termsPdfForEstimate(s, snap);
    const estimateFile = `Estimate-${safeName(e.estimateNumber)}-v${e.version}.pdf`;
    const attachments: Built['attachments'] = [
      {
        name: estimateFile,
        which: 'estimate',
        make: async () => ({
          filename: estimateFile,
          contentType: 'application/pdf',
          fileId: null,
          bytes: estimatePdf({
            brand,
            estimateNumber: e.estimateNumber,
            version: e.version,
            customer: { name: snap.customerName || personName(customer), email: snap.customerEmail ?? customer.email, phone: customer.phone },
            facts: [
              ['Moving from', snap.originAddress ?? '—'],
              ['Moving to', snap.destinationAddress ?? '—'],
              ...(snap.extraStops.length ? ([['Extra stops', snap.extraStops.join('; ')]] as [string, string][]) : []),
              ['Move date', snap.moveDate ? formatDay(snap.moveDate) : 'To be set'],
              ['Arrival window', snap.arrivalWindow ?? '—'],
              ['Service', `${SERVICE_TYPE_LABELS[snap.serviceType]} · ${snap.jobType} · ${snap.crewSize} movers, ${snap.trucks} truck${snap.trucks === 1 ? '' : 's'}`],
              ['Work request', job.jobNumber],
              ['Date', e.sentAt ? formatDay(e.sentAt.toISOString().slice(0, 10)) : formatDay(now.toISOString().slice(0, 10))],
              ...(e.expiresAt && !e.signedAt ? ([['Valid until', formatDateTime(e.expiresAt)]] as [string, string][]) : []),
            ],
            lines: snap.lines.map((l) => ({ ...l, description: l.description ?? null })),
            totals: [
              { label: 'Subtotal', value: formatMoney(e.subtotalCents) },
              ...(snap.serviceTaxOn ? [{ label: `Service tax ${pct(snap.serviceTaxBp)}`, value: formatMoney(e.serviceTaxCents) }] : []),
              { label: 'Total', value: formatMoney(e.subtotalCents + e.serviceTaxCents), strong: true },
              ...(snap.convenienceFeeOn ? [{ label: `If paid by credit card (+${pct(snap.convenienceFeeBp)} card fee; debit cards: no fee)`, value: formatMoney(e.totalCents), muted: true }] : []),
              { label: `Deposit to hold your date (${pct(snap.depositBp)})`, value: formatMoney(deposit.depositCents) },
              ...(snap.convenienceFeeOn && depositByCard.cardFeeCents > 0
                ? [{ label: `Deposit by credit card (+${pct(snap.convenienceFeeBp)} card fee)`, value: formatMoney(depositByCard.totalDueCents), muted: true }]
                : []),
              ...(e.depositPaidCents > 0 ? [{ label: 'Deposit paid', value: `-${formatMoney(e.depositPaidCents)}` }] : []),
              ...(e.depositPaidCents > 0
                ? [{ label: 'Balance after deposit (invoiced after the move)', value: formatMoney(Math.max(e.subtotalCents + e.serviceTaxCents - e.depositPaidCents, 0)), strong: true }]
                : []),
            ],
            scopeOfWork: snap.scopeOfWork,
            valuation: snap.valuation,
            termsTitle: snap.termsTitle,
            termsBody: snap.termsBody,
            signature: e.signedAt
              ? `Signed by ${e.signatureName} on ${formatDateTime(e.signedAt)}${e.valuationInitials ? ` · valuation initialed ${e.valuationInitials}` : ''}.`
              : 'Not signed yet. Review and sign online with the link above.',
            link: e.status === 'signed' && e.depositPaidCents > 0 ? null : link,
          }),
        }),
      },
    ];
    if (termsPdf) {
      attachments.push({
        name: termsPdf.filename.toLowerCase().endsWith('.pdf') ? termsPdf.filename : `${termsPdf.filename}.pdf`,
        which: 'terms',
        make: async () => {
          const { file, bytes } = await readFile(s, termsPdf.fileId);
          return { filename: file.filename.toLowerCase().endsWith('.pdf') ? file.filename : `${file.filename}.pdf`, contentType: 'application/pdf', bytes, fileId: file.id };
        },
      });
    }
    return { kind, jobId: job.id, customerId: customer.id, estimateId: e.id, invoiceId: null, customerEmail: customer.email, values, link, attachments, title: `${e.estimateNumber} v${e.version}`, invites: [] };
  }

  const invoice = await loadInvoice(s, recordId);
  if (invoice.status === 'void') throw new ValidationError('This invoice is void.');
  const job = await loadJob(s, invoice.jobId);
  const customer = await loadCustomer(s, invoice.customerId);
  const balance = Math.max(balanceOf(invoice), 0);
  const link = balance > 0 ? invoiceLink(s, invoice, now) : null;
  const values = {
    ...common(s.ctx, customer, job),
    invoiceNumber: invoice.invoiceNumber,
    invoiceTotal: formatMoney(baseTotalCents(invoice)),
    depositPaid: formatMoney(invoice.depositReceivedCents),
    balanceDue: formatMoney(balance),
    balanceDueByCard: formatMoney(cardBalanceOf(invoice)),
    dueDate: formatDay(invoice.dueDate),
    link: link ?? '',
  };
  const filename = `Invoice-${safeName(invoice.invoiceNumber)}.pdf`;
  return {
    kind,
    jobId: job.id,
    customerId: customer.id,
    estimateId: null,
    invoiceId: invoice.id,
    customerEmail: customer.email,
    values,
    link,
    title: invoice.invoiceNumber,
    invites: [],
    attachments: [
      {
        name: filename,
        which: 'invoice',
        make: async () => {
          const lines = await invoiceLines(s, invoice.id);
          const paid = await s.db
            .select()
            .from(payments)
            .where(and(s.where(payments), eq(payments.subjectType, 'hhmc.invoice'), eq(payments.subjectId, invoice.id), eq(payments.status, 'succeeded')))
            .orderBy(payments.createdAt);
          const base = invoice.subtotalCents + invoice.serviceTaxCents;
          return {
            filename,
            contentType: 'application/pdf',
            fileId: null,
            bytes: invoicePdf({
              brand,
              invoiceNumber: invoice.invoiceNumber,
              void: false,
              customer: { name: personName(customer), email: customer.email, phone: customer.phone },
              facts: [
                ['Moving from', job.originAddress ?? '—'],
                ['Moving to', job.destinationAddress ?? '—'],
                ['Work request', job.jobNumber],
                ['Move date', job.moveDate ? formatDay(job.moveDate) : '—'],
                ['Invoice date', formatDay(invoice.invoiceDate)],
                ['Terms', TERMS_LABELS[invoice.terms]],
                ['Due', formatDay(invoice.dueDate)],
                ...(invoice.poNumber ? ([['PO', invoice.poNumber]] as [string, string][]) : []),
              ],
              lines: lines.map((l): PdfLine => ({ ...l, description: l.serviceDate ? formatDay(l.serviceDate) : null, totalCents: lineTotalCents(l) })),
              totals: [
                { label: 'Subtotal', value: formatMoney(invoice.subtotalCents) },
                ...(invoice.serviceTaxOn ? [{ label: `Service tax ${pct(invoice.serviceTaxBp)}`, value: formatMoney(invoice.serviceTaxCents) }] : []),
                { label: 'Total', value: formatMoney(base), strong: true },
                { label: 'Deposit received', value: `-${formatMoney(invoice.depositReceivedCents)}` },
                { label: 'Payments received', value: `-${formatMoney(invoice.paidCents)}` },
                { label: 'Balance due', value: formatMoney(balance), strong: true },
                ...(invoice.convenienceFeeOn && balance > 0
                  ? [{ label: `If paid by credit card (+${pct(invoice.convenienceFeeBp)} card fee; debit cards: no fee)`, value: formatMoney(cardBalanceOf(invoice)), muted: true }]
                  : []),
                ...(invoice.refundedCents > 0 ? [{ label: 'Refunded to you', value: formatMoney(invoice.refundedCents), muted: true }] : []),
              ],
              payments: paid.map(
                (p) =>
                  `${formatDateTime(p.paidAt ?? p.createdAt)} · ${p.cardLast4 ? `${p.cardBrand ?? 'Card'} ending ${p.cardLast4}` : p.method} · ${formatMoney(p.amountCents)}` +
                  (p.feeCents > 0 ? ` (${formatMoney(p.amountCents - p.feeCents)} toward the invoice + ${formatMoney(p.feeCents)} credit card fee)` : '') +
                  (p.refundedCents > 0 ? ` · ${formatMoney(p.refundedCents)} refunded` : ''),
              ),
              remarks: invoice.remarks,
              closing: balance > 0 ? `Please pay ${formatMoney(balance)} by ${formatDay(invoice.dueDate)}.` : 'Paid in full. Thank you!',
              link,
            }),
          };
        },
      },
    ],
  };
}

function common(ctx: BusinessContext, customer: Awaited<ReturnType<typeof loadCustomer>>, job: Awaited<ReturnType<typeof loadJob>>) {
  return {
    businessName: ctx.business.name,
    firstName: customer.firstName || personName(customer),
    customerName: personName(customer),
    jobNumber: job.jobNumber,
    moveDate: job.moveDate ? formatDay(job.moveDate) : 'to be set',
    originAddress: job.originAddress ?? '',
    destinationAddress: job.destinationAddress ?? '',
  };
}

function permissionFor(kind: EmailKind) {
  return kind === 'estimate' ? P.estimatesWrite : kind === 'invoice' ? P.invoicesWrite : P.jobsWrite;
}

/** The record an email is about: the estimate, the invoice, or (booking) the work request. */
const recordOf = (e: { kind: string; estimateId: string | null; invoiceId: string | null; jobId: string }) =>
  e.kind === 'booking' ? e.jobId : e.kind === 'invoice' ? e.invoiceId : e.estimateId;

export type EmailDraft = {
  kind: EmailKind;
  recordId: string;
  title: string;
  jobId: string;
  to: string;
  cc: string;
  subject: string;
  body: string;
  link: string | null;
  attachments: { name: string; which: 'estimate' | 'invoice' | 'terms' }[];
  rule: SendingRule;
  /** The email this preview repeats (Resend). */
  resendOfId: string | null;
  /** Booking: the calendar invites that go out with it. */
  invites: { label: string; location: string }[];
};

/** What the preview shows. With `resendOf`, To, CC, subject and body come from that email. */
export async function emailDraft(ctx: BusinessContext, kind: EmailKind, recordId: string, options: { resendOf?: string } = {}): Promise<EmailDraft> {
  if (!isEmailKind(kind)) throw new NotFoundError();
  const draft = await withScope(ctx, permissionFor(kind), async (s) => {
    const b = await build(s, kind, recordId, new Date());
    const template = await loadTemplate(s, TEMPLATE_KEYS[kind]);
    let to = b.customerEmail ?? '';
    let cc = '';
    let subject = renderTemplate(template?.subject || DEFAULT_SUBJECT[kind], b.values);
    let body = renderTemplate(template?.body || DEFAULT_BODY[kind], b.values);
    let resendOfId: string | null = null;
    if (options.resendOf && isUuid(options.resendOf)) {
      const [previous] = await s.db
        .select()
        .from(hhmcCustomerEmails)
        .where(and(s.where(hhmcCustomerEmails), eq(hhmcCustomerEmails.id, options.resendOf)))
        .limit(1);
      if (previous && previous.kind === kind && recordOf(previous) === recordId) {
        to = previous.requestedTo.join(', ');
        cc = previous.requestedCc.join(', ');
        subject = previous.subject;
        body = previous.body;
        resendOfId = previous.id;
      }
    }
    return {
      kind,
      recordId,
      title: b.title,
      jobId: b.jobId,
      to,
      cc,
      subject,
      body,
      link: b.link,
      attachments: b.attachments.map((a) => ({ name: a.name, which: a.which })),
      resendOfId,
      invites: b.invites.map((i) => ({ label: i.label, location: i.location })),
    };
  });
  return { ...draft, rule: await sendingRule(ctx) };
}

/** A preview attachment, opened from the preview before sending (nothing is stored). */
export async function draftAttachment(ctx: BusinessContext, kind: EmailKind, recordId: string, which: string): Promise<LinkFile> {
  if (!isEmailKind(kind)) throw new NotFoundError();
  return withScope(ctx, permissionFor(kind), async (s) => {
    const b = await build(s, kind, recordId, new Date());
    const a = b.attachments.find((x) => x.which === which);
    if (!a) throw new NotFoundError();
    // The Terms PDF is a stored file: reading it needs files.read.
    if (a.which === 'terms') authorize(ctx, CORE.filesRead);
    const made = await a.make();
    return { filename: made.filename, contentType: made.contentType, bytes: made.bytes };
  });
}

const DEFAULT_SUBJECT: Record<EmailKind, string> = {
  estimate: 'Your estimate from {{businessName}}',
  invoice: 'Your invoice from {{businessName}}',
  booking: "You're booked! Your move on {{moveDate}}",
};

const DEFAULT_BODY: Record<EmailKind, string> = {
  booking:
    "Hi {{firstName}},\n\nYou're booked! Your move with Hired Hands is confirmed:\n{{moveDays}}\n\nOur crew will arrive in your arrival window ({{arrivalWindow}}). A calendar invitation for each day comes in a separate email: accept it to add the move to your calendar.\n\nYour signed estimate is attached. Any questions? Just reply to this email.\n\nBest,\nThe Hired Hands Team",
  estimate:
    'Hi {{firstName}},\n\nThank you for choosing Hired Hands! Your estimate {{estimateNumber}} for your move on {{moveDate}} is attached ({{estimateTotal}}).\n\nReview it, sign it and pay the deposit to hold your date here:\n{{link}}\n\nThe Terms & Conditions are attached too. Any questions? Just reply to this email.\n\nBest,\nThe Hired Hands Team',
  invoice:
    'Hi {{firstName}},\n\nThank you for moving with Hired Hands! Your invoice {{invoiceNumber}} is attached. Balance due: {{balanceDue}} by {{dueDate}}.\n\nYou can pay online by card here:\n{{link}}\n\nAny questions? Just reply to this email.\n\nBest,\nThe Hired Hands Team',
};

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The manager's plain text as a simple HTML email (paragraphs, clickable links). */
export function bodyHtml(text: string, banner: string | null): string {
  const linkify = (s: string) => escapeHtml(s).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}">${url}</a>`);
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${linkify(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const top = banner
    ? `<div style="margin:0 0 16px;padding:10px 12px;border:2px solid #b45309;background:#fffbeb;color:#78350f;font-weight:bold">${escapeHtml(banner).replace(/\n/g, '<br>')}</div>`
    : '';
  return `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.45;color:#18181b">${top}${paragraphs}</body></html>`;
}

export type SendInput = {
  kind: EmailKind;
  recordId: string;
  to: string;
  cc: string;
  subject: string;
  body: string;
  attemptKey: string;
  resendOfId?: string | null;
  /** The manager ticked "I checked the preview" (the confirm step). */
  confirmed: boolean;
};

export type SendOutcome = { email: typeof hhmcCustomerEmails.$inferSelect; alreadySent: boolean };

/**
 * Sends the email the manager previewed. Throws ValidationError with the reason when it was not
 * sent (the failed attempt stays in the history with the provider's error).
 */
export async function sendCustomerEmail(ctx: BusinessContext, input: SendInput, now: Date = new Date()): Promise<SendOutcome> {
  if (!isEmailKind(input.kind)) throw new NotFoundError();
  authorize(ctx, CORE.notificationsWrite);
  authorize(ctx, permissionFor(input.kind));
  if (ctx.link) throw new ForbiddenError(CORE.notificationsWrite, 'Only staff send emails.');
  if (!input.confirmed) throw new ValidationError('Confirm the email before it is sent.');
  const attemptKey = input.attemptKey.trim();
  if (!/^[A-Za-z0-9-]{8,80}$/.test(attemptKey)) throw new ValidationError('Open the preview again and send from there.');
  const requestedTo = parseAddresses(input.to, 'To');
  const requestedCc = parseAddresses(input.cc, 'CC').filter((a) => !requestedTo.includes(a));
  if (requestedTo.length === 0) throw new ValidationError('Enter the customer’s email address in To.');
  const subject = input.subject.replace(/[\r\n]+/g, ' ').trim();
  const body = input.body.replace(/\r\n?/g, '\n').trim();
  if (!subject) throw new ValidationError('The subject is empty.');
  if (subject.length > 250) throw new ValidationError('The subject is too long (250 characters at most).');
  if (!body) throw new ValidationError('The message is empty.');
  if (body.length > 20_000) throw new ValidationError('The message is too long.');

  const rule = await sendingRule(ctx);
  if (rule.mode === 'blocked') throw new ValidationError(rule.reason);
  const test = rule.mode === 'test';
  const to = test ? [rule.redirectTo] : requestedTo;
  const cc = test ? [] : requestedCc;
  if (!test) {
    const allowed = allowedRecipients();
    const refused = allowed ? [...to, ...cc].filter((a) => !allowed.has(a)) : [];
    if (refused.length) throw new ValidationError(`This server may only email ${[...allowed!].join(', ')} for now. Not allowed: ${refused.join(', ')}. Nothing was sent.`);
  }
  const channel = mailChannel()!;
  const from = mailFrom();
  const finalSubject = test ? `[TEST] ${subject}` : subject;
  const banner = test
    ? `[TEST] Sent from SAI Test mode. Only ${rule.redirectTo} receives Test mode emails.\nIn Live this would go to: ${requestedTo.join(', ')}${requestedCc.length ? `; CC: ${requestedCc.join(', ')}` : ''}.`
    : null;

  // 1. Build, store the attachments, and record the attempt (one per attemptKey).
  // Storing the record of what was sent is part of sending: it does not need the sender's files.write.
  const recordCtx: BusinessContext = { ...ctx, permissions: new Set([...ctx.permissions, CORE.filesWrite, CORE.filesRead]) };
  const prepared = await withScope(recordCtx, permissionFor(input.kind), async (s) => {
    const [existing] = await s.db
      .select()
      .from(hhmcCustomerEmails)
      .where(and(s.where(hhmcCustomerEmails, 'include'), eq(hhmcCustomerEmails.attemptKey, attemptKey)))
      .limit(1);
    if (existing) return { existing, row: null, mail: null, job: null, days: [] };
    const b = await build(s, input.kind, input.recordId, now);
    const mailAttachments: MailAttachment[] = [];
    const stored: CustomerEmailAttachment[] = [];
    for (const a of b.attachments) {
      const made = await a.make();
      let fileId = made.fileId;
      if (!fileId) {
        const file = await saveFile(s, {
          filename: made.filename,
          contentType: made.contentType,
          bytes: made.bytes,
          subjectType: b.invoiceId ? invoiceEntity.key : b.estimateId ? estimateEntity.key : jobEntity.key,
          subjectId: (b.invoiceId ?? b.estimateId ?? b.jobId)!,
        });
        fileId = file.id;
      }
      mailAttachments.push({ filename: made.filename, contentType: made.contentType, bytes: made.bytes });
      stored.push({ filename: made.filename, contentType: made.contentType, fileId, bytes: made.bytes.byteLength });
    }
    let resendOfId: string | null = null;
    if (input.resendOfId && isUuid(input.resendOfId)) {
      const [prev] = await s.db
        .select({ id: hhmcCustomerEmails.id })
        .from(hhmcCustomerEmails)
        .where(and(s.where(hhmcCustomerEmails), eq(hhmcCustomerEmails.id, input.resendOfId)))
        .limit(1);
      resendOfId = prev?.id ?? null;
    }
    const row = await createRecord(s, customerEmailEntity, {
      kind: input.kind,
      jobId: b.jobId,
      customerId: b.customerId,
      estimateId: b.estimateId,
      invoiceId: b.invoiceId,
      fromAddress: from,
      toAddresses: to,
      ccAddresses: cc,
      requestedTo,
      requestedCc,
      subject: finalSubject,
      body: banner ? `${banner}\n\n${body}` : body,
      link: b.link,
      attachments: stored,
      status: 'sending',
      provider: channel.name,
      testMode: test,
      sentByName: ctx.actor.name,
      resendOfId,
      attemptKey,
    });
    const job = input.kind === 'booking' ? await loadJob(s, b.jobId) : null;
    const days = job ? await jobDaysOf(s, job.id) : [];
    return { existing: null, row, mail: { attachments: mailAttachments }, job, days };
  });
  if (prepared.existing) {
    if (prepared.existing.status === 'failed') throw new ValidationError(`Not sent: ${prepared.existing.error ?? 'the mail provider refused it'}`);
    return { email: prepared.existing, alreadySent: true };
  }
  const row = prepared.row!;

  // 2. Send (outside any transaction: a slow provider never holds database locks).
  const result = await channel.send({
    from,
    to,
    cc,
    subject: finalSubject,
    html: bodyHtml(body, banner),
    attachments: prepared.mail!.attachments,
    trackingId: row.id,
  });

  // 2b. Booking: the calendar invites, one per move day (Exchange sends them from the mailbox).
  let inviteError: string | null = null;
  let invites: CalendarInvite[] | null = null;
  if (result.ok && input.kind === 'booking' && prepared.job) {
    if (!channel.calendar) inviteError = 'Calendar invites are not set up on this server: only the email was sent.';
    else {
      const r = await syncInvites(ctx, channel.calendar, prepared.job, prepared.days, to, test, row.id, test ? banner : null);
      invites = r.invites;
      if (r.errors.length) inviteError = `The email was sent, but ${r.errors.length === prepared.days.length ? 'the calendar invite was not' : 'some calendar invites were not'}: ${r.errors.join(' · ')}`;
    }
  }

  // 3. Record the outcome. A sent invoice that was still a draft is now issued.
  const email = await withScope(ctx, permissionFor(input.kind), async (s) => {
    if (invites) await saveInvites(s, row.jobId, invites);
    const updated = await updateRecord(s, customerEmailEntity, row.id, result.ok
      ? { status: 'sent', sentAt: now, providerMessageId: result.messageId, error: inviteError ? inviteError.slice(0, 1000) : null }
      : { status: 'failed', error: result.error.slice(0, 1000) });
    if (input.kind === 'estimate' && row.estimateId)
      await markEstimateDelivery(s, row.estimateId, result.ok ? { deliveryStatus: 'sent', deliveredAt: now, deliveryTo: to.join(', '), deliveryError: null } : { deliveryStatus: 'failed', deliveryTo: to.join(', '), deliveryError: result.error.slice(0, 500) });
    if (result.ok && input.kind === 'invoice' && row.invoiceId) {
      const invoice = await loadInvoice(s, row.invoiceId);
      if (invoice.status === 'draft') await issueInvoiceWithoutEmail(s, invoice.id, now);
    }
    return updated;
  });
  if (!result.ok) throw new ValidationError(`Not sent: ${result.error}`);
  return { email, alreadySent: false };
}

/** The history of a work request or a contact, newest first. */
export async function customerEmailsFor(ctx: BusinessContext, match: { jobId?: string; customerId?: string }) {
  if (!can(ctx, P.jobsRead)) return null;
  return withScope(ctx, P.jobsRead, async (s) => {
    const where = match.jobId
      ? eq(hhmcCustomerEmails.jobId, match.jobId)
      : match.customerId
        ? eq(hhmcCustomerEmails.customerId, match.customerId)
        : undefined;
    if (!where) return [];
    return s.db
      .select()
      .from(hhmcCustomerEmails)
      .where(and(s.where(hhmcCustomerEmails), where))
      .orderBy(desc(hhmcCustomerEmails.createdAt))
      .limit(200);
  });
}

/** One sent email, exactly as it went out (View email). */
export async function loadCustomerEmail(ctx: BusinessContext, id: string) {
  if (!isUuid(id)) throw new NotFoundError();
  return withScope(ctx, P.jobsRead, async (s) => {
    const [row] = await s.db
      .select({ email: hhmcCustomerEmails, customer: customers })
      .from(hhmcCustomerEmails)
      .innerJoin(customers, eq(customers.id, hhmcCustomerEmails.customerId))
      .where(and(s.where(hhmcCustomerEmails), eq(hhmcCustomerEmails.id, id)))
      .limit(1);
    if (!row) throw new NotFoundError();
    const fileIds = row.email.attachments.map((a) => a.fileId).filter((f): f is string => Boolean(f));
    const stored = fileIds.length
      ? await s.db.select({ id: files.id }).from(files).where(and(s.where(files, 'include'), inArray(files.id, fileIds)))
      : [];
    return { ...row, storedFileIds: new Set(stored.map((f) => f.id)) };
  });
}

const STATUS_WINDOW_MS = 7 * 24 * 3600 * 1000;

/**
 * Asks the mail provider about recent emails: bounces, and the Message-ID of a send that was
 * cut off before it was confirmed. Runs on the hosting's schedule and from "Check status".
 */
/** Keeps the estimate's own delivery record (apart from its status) in step with its emails. */
export async function markEstimateDelivery(s: Scope, estimateId: string, patch: Partial<Pick<typeof hhmcEstimates.$inferInsert, 'deliveryStatus' | 'deliveredAt' | 'deliveryTo' | 'deliveryError'>>) {
  const system: Scope = { ...s, ctx: { ...s.ctx, permissions: new Set([...s.ctx.permissions, P.estimatesWrite]) } };
  await updateRecord(system, estimateEntity, estimateId, patch);
}

export async function refreshEmailStatusesInScope(s: Scope, now: Date, only?: { jobId?: string; customerId?: string }) {
  const channel = mailChannel();
  if (!channel?.check) return { checked: 0, bounced: 0, confirmed: 0 };
  const since = new Date(now.getTime() - STATUS_WINDOW_MS);
  const rows = await s.db
    .select()
    .from(hhmcCustomerEmails)
    .where(
      and(
        s.where(hhmcCustomerEmails),
        eq(hhmcCustomerEmails.provider, channel.name),
        inArray(hhmcCustomerEmails.status, ['sending', 'sent']),
        gte(hhmcCustomerEmails.createdAt, since),
        only?.jobId ? eq(hhmcCustomerEmails.jobId, only.jobId) : undefined,
        only?.customerId ? eq(hhmcCustomerEmails.customerId, only.customerId) : undefined,
        // A "sending" row younger than 2 minutes may still be in flight.
        or(eq(hhmcCustomerEmails.status, 'sent'), lt(hhmcCustomerEmails.createdAt, new Date(now.getTime() - 120_000))),
        or(isNull(hhmcCustomerEmails.statusCheckedAt), lt(hhmcCustomerEmails.statusCheckedAt, new Date(now.getTime() - 60_000))),
      ),
    )
    .limit(100);
  if (rows.length === 0) return { checked: 0, bounced: 0, confirmed: 0 };
  const reports = await channel.check(rows.map((r) => ({ trackingId: r.id, messageId: r.providerMessageId, sentAt: r.sentAt ?? r.createdAt })));
  let bounced = 0;
  let confirmed = 0;
  for (const r of rows) {
    const report = reports.get(r.id);
    const patch: Partial<typeof hhmcCustomerEmails.$inferInsert> = { statusCheckedAt: now };
    if (report?.messageId && !r.providerMessageId) patch.providerMessageId = report.messageId;
    if (report?.status === 'bounced') {
      patch.status = 'bounced';
      patch.error = report.detail ?? 'The email could not be delivered.';
      bounced++;
    } else if (report?.status === 'delivered') {
      patch.status = 'delivered';
    } else if (report && r.status === 'sending') {
      // Found in the Sent folder: it did go out, the confirmation was lost.
      patch.status = 'sent';
      patch.sentAt = r.createdAt;
      patch.error = null;
      confirmed++;
    }
    await updateRecord(s, customerEmailEntity, r.id, patch);
    if (r.kind === 'estimate' && r.estimateId && (patch.status === 'bounced' || (patch.status === 'sent' && r.status === 'sending')))
      await markEstimateDelivery(s, r.estimateId, patch.status === 'bounced' ? { deliveryStatus: 'bounced', deliveryError: patch.error ?? null } : { deliveryStatus: 'sent', deliveredAt: r.createdAt, deliveryError: null });
  }
  return { checked: rows.length, bounced, confirmed };
}

/** "Check status" on a work request or contact. */
export async function refreshEmailStatuses(ctx: BusinessContext, only: { jobId?: string; customerId?: string }, now: Date = new Date()) {
  return withScope(ctx, P.jobsWrite, (s) => refreshEmailStatusesInScope(s, now, only));
}

/** Pages: is this estimate/invoice in a state that can be emailed? (null = yes) */
export function estimateEmailBlocker(e: Pick<typeof hhmcEstimates.$inferSelect, 'status' | 'expiresAt' | 'signedAt'>, now: Date = new Date()): string | null {
  if (e.status === 'void') return 'void';
  if (!e.signedAt && e.expiresAt && e.expiresAt.getTime() <= now.getTime()) return 'expired';
  return null;
}

export function invoiceEmailBlocker(i: Pick<typeof hhmcInvoices.$inferSelect, 'status'>): string | null {
  return i.status === 'void' ? 'void' : null;
}
