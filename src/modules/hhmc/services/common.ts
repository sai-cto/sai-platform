/** Lookups shared by the HHMC services. All take a Scope: they run inside the caller's transaction. */
import { and, asc, eq } from 'drizzle-orm';
import { customers, resources } from '@/core/db/schema/tenant';
import type { Scope } from '@/core/db/scope';
import { NotFoundError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { siteUrl } from '@/core/demo/pilot';
import { signLink } from '@/core/links/links';
import { customerLinkBase, saveShortLink } from '@/core/links/short';
import { customerName } from '@/core/records/core-entities';
import { formatMoney } from '@/ui/format';
import { renderTemplate } from '../rules';
import {
  hhmcEstimates,
  hhmcInvoices,
  hhmcJobs,
  hhmcLeads,
  hhmcQuotes,
  hhmcTemplates,
} from '../schema';

export async function loadJob(s: Scope, id: string) {
  if (!isUuid(id)) throw new NotFoundError();
  const [row] = await s.db
    .select()
    .from(hhmcJobs)
    .where(and(s.where(hhmcJobs), eq(hhmcJobs.id, id)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

export async function loadLead(s: Scope, id: string) {
  if (!isUuid(id)) throw new NotFoundError();
  const [row] = await s.db
    .select()
    .from(hhmcLeads)
    .where(and(s.where(hhmcLeads), eq(hhmcLeads.id, id)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

export async function loadEstimate(s: Scope, id: string) {
  if (!isUuid(id)) throw new NotFoundError();
  const [row] = await s.db
    .select()
    .from(hhmcEstimates)
    .where(and(s.where(hhmcEstimates), eq(hhmcEstimates.id, id)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

export async function loadInvoice(s: Scope, id: string) {
  if (!isUuid(id)) throw new NotFoundError();
  const [row] = await s.db
    .select()
    .from(hhmcInvoices)
    .where(and(s.where(hhmcInvoices), eq(hhmcInvoices.id, id)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

export async function loadQuoteFor(s: Scope, jobId: string) {
  const [row] = await s.db
    .select()
    .from(hhmcQuotes)
    .where(and(s.where(hhmcQuotes), eq(hhmcQuotes.jobId, jobId)))
    .limit(1);
  return row ?? null;
}

/** The customer of a job (archived customers still count: the job still belongs to them). */
export async function loadCustomer(s: Scope, id: string) {
  const [row] = await s.db
    .select()
    .from(customers)
    .where(and(s.where(customers, 'include'), eq(customers.id, id)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

/** Live estimates of a job, newest first. */
export async function estimatesOf(s: Scope, jobId: string) {
  return s.db
    .select()
    .from(hhmcEstimates)
    .where(and(s.where(hhmcEstimates), eq(hhmcEstimates.jobId, jobId)))
    .orderBy(asc(hhmcEstimates.version));
}

export async function loadTemplate(s: Scope, key: string) {
  const [row] = await s.db
    .select()
    .from(hhmcTemplates)
    .where(and(s.where(hhmcTemplates), eq(hhmcTemplates.key, key)))
    .limit(1);
  return row ?? null;
}

/** A template filled in. A missing template gives a plain fallback so an email is never blank. */
export async function renderEmail(
  s: Scope,
  key: string,
  values: Record<string, string>,
): Promise<{ subject: string; body: string }> {
  const template = await loadTemplate(s, key);
  if (!template)
    return {
      subject: `${s.ctx.business.name}`,
      body: `Hello ${values.firstName ?? ''},\n\n${values.link ?? ''}\n\n${s.ctx.business.name}`,
    };
  return {
    subject: renderTemplate(template.subject, values),
    body: renderTemplate(template.body, values),
  };
}

export function personName(c: { kind: string; firstName: string; lastName: string; organizationName: string | null; email: string | null }) {
  return customerName(c as Record<string, unknown>);
}

/** Where the app is reached from outside (links in emails). */
export function appUrl(): string {
  // On Vercel the site's own address is known without configuration.
  return siteUrl();
}

export const PURPOSE = { estimate: 'hhmc.estimate', invoice: 'hhmc.invoice' } as const;
/** The letter each customer link's short form starts with (src/core/links/short.ts). */
export const SHORT_KIND = { estimate: 'e', invoice: 'i' } as const;

/**
 * The customer's link to review and sign an estimate: "<CUSTOMER_LINK_URL>/e/1042-k7Qp9xRm2a"
 * (src/core/links/short.ts). Valid until the estimate expires, or 90 days after signing.
 */
export async function estimateLink(
  s: Scope,
  estimate: { id: string; estimateNumber: string; expiresAt: Date | null; signedAt?: Date | null },
): Promise<string> {
  // A signed estimate's link stays usable for 90 days after signing (to pay the deposit).
  const base = estimate.expiresAt ?? new Date(Date.now() + 30 * 24 * 3600 * 1000);
  const afterSigning = estimate.signedAt ? estimate.signedAt.getTime() + 90 * 24 * 3600 * 1000 : 0;
  const expiresAt = new Date(Math.max(base.getTime(), afterSigning));
  const token = signLink(s.ctx, { purpose: PURPOSE.estimate, subjectId: estimate.id, expiresAt });
  const path = await saveShortLink(s, { kind: SHORT_KIND.estimate, documentNumber: estimate.estimateNumber, purpose: PURPOSE.estimate, subjectId: estimate.id, token, expiresAt });
  return `${customerLinkBase(appUrl())}/${path}`;
}

/** The customer's link to pay an invoice ("…/i/2210-m3Tz8aQw4e"). Valid for 90 days. */
export async function invoiceLink(s: Scope, invoice: { id: string; invoiceNumber: string }, now: Date = new Date()): Promise<string> {
  const expiresAt = new Date(now.getTime() + 90 * 24 * 3600 * 1000);
  const token = signLink(s.ctx, { purpose: PURPOSE.invoice, subjectId: invoice.id, expiresAt });
  const path = await saveShortLink(s, { kind: SHORT_KIND.invoice, documentNumber: invoice.invoiceNumber, purpose: PURPOSE.invoice, subjectId: invoice.id, token, expiresAt });
  return `${customerLinkBase(appUrl())}/${path}`;
}

export const money = (cents: number) => formatMoney(cents);

/** Active trucks (core resources of kind "truck"). */
export async function trucksOf(s: Scope) {
  return s.db
    .select()
    .from(resources)
    .where(and(s.where(resources), eq(resources.kind, 'truck'), eq(resources.isActive, true)))
    .orderBy(asc(resources.name));
}
