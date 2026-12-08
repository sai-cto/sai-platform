/**
 * Electronic signatures on estimates (docs/legal/esignature-compliance.md).
 *
 * What the customer does on their estimate link, on one page. Two flows (SIGN-1, Dec 2026: many
 * customers are elderly and the manager asked for one signature that covers all the terms):
 *
 * Moves within New York (Local, Intrastate), "single":
 * 1. reads the estimate, the valuation and the consumer information (no initials);
 * 2. ticks one box: they have read and agree to the Terms & Conditions (a link to the moving
 *    contract, from Settings) and agree to sign electronically (E-SIGN 15 U.S.C. §7001(c));
 * 3. types their full name under a statement that typing it is their signature (intent).
 *
 * Interstate moves, "initials" (unchanged: the federal valuation waiver needs initials and a
 * signature, 49 U.S.C. §14706(f)): the consent box, initials on each clause (valuation, terms,
 * consumer booklets) next to its text, then the typed name.
 *
 * What we keep, in hhmc_signature_records (append-only: the database refuses changes):
 * which flow was used, the tick box (its words and that it was ticked), the valuation agreed to,
 * the Terms & Conditions link in effect, the consent, every clause shown (and its initials, if
 * any) with a SHA-256 fingerprint of the exact text it sat next to,
 * the intent statement, the name typed, time, IP address and browser, the estimate number and
 * version, the Terms & Conditions version and the PDF's fingerprint, a fingerprint of the whole
 * signed document, and a fingerprint of the record itself chained to the previous record. The
 * customer can download the signed copy (with this record printed on it) from their link.
 */
import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { takeLock } from '@/core/db/lock';
import { readFile, saveFile } from '@/core/files/files';
import { ValidationError } from '@/core/errors';
import { createRecord } from '@/core/records/records';
import { signatureRecordEntity } from '../entities';
import { hhmcSignatureRecords, type ConsentCheckbox, type EsignConsent, type EstimateSnapshot, type hhmcEstimates, type InitialedClause, type ServiceType, type SignedValuation, type SigningFlow } from '../schema';
import { termsPdfBytes, termsPdfForEstimate } from './terms-pdf';

export const ESIGN_CONSENT_VERSION = 'esign-consent-v2-2026-12';

/** The e-sign disclosure the customer agrees to before signing (15 U.S.C. §7001(c)(1)). */
export const ESIGN_CONSENT_TEXT = [
  'You may sign this estimate electronically instead of on paper. By ticking the box you agree to use electronic records and signatures for this estimate, its Terms & Conditions and the deposit.',
  'Paper instead: you can ask us for a paper copy to sign by hand, at no charge, by replying to our email or calling us. Choosing paper does not change your price.',
  'Withdrawing consent: you can withdraw your consent at any time before or after signing by telling us in writing (email is fine). Withdrawing applies from then on; it does not undo what you already signed. We will then send further documents on paper.',
  'Copies: right after signing you can download your signed copy from this page; please save or print it. At any time you can ask us for another copy, on paper or by email, at no charge.',
  'What you need: a device with an up-to-date web browser and an email address. The signed copy is a web page (HTML) that opens in any browser and can be printed or saved as PDF. Keep us informed if your email address changes.',
  'By ticking the box you also confirm that you can read this page, which is the same format as your signed copy.',
].join('\n');

/** The statement printed directly above the name box (intent to sign). */
export const SIGNATURE_INTENT =
  'By typing my full name below and pressing "Sign", I intend to sign this estimate electronically. My typed name is my signature and has the same effect as signing by hand. I agree to the estimate, the pricing and services described in it, and its Terms & Conditions.';

/** The consumer information booklets the customer confirms they received (with links). */
export const BOOKLETS = [
  { label: 'NYSDOT "Summary of Information" (moves within New York State)', url: 'https://www.dot.ny.gov/divisions/operating/osss/repository/Summary%20of%20Information%20Booklet%20Revised%2011%2025.pdf' },
  { label: 'FMCSA "Your Rights and Responsibilities When You Move" (moves between states)', url: 'https://www.fmcsa.dot.gov/protect-your-move' },
  { label: 'FMCSA "Ready to Move?" (moves between states)', url: 'https://www.fmcsa.dot.gov/sites/fmcsa.dot.gov/files/ReadytoMoveBrochure_2022Update.pdf' },
] as const;

/** NY moves sign once; interstate moves keep the initials (federal valuation waiver: initials and signature). */
export function signingFlowFor(serviceType: ServiceType): SigningFlow {
  return serviceType === 'interstate' ? 'initials' : 'single';
}

/** The one tick box on a NY move. The page links the words "Terms & Conditions" to the Settings link. */
export const SINGLE_CONSENT_LABEL = 'I have read and agree to the Terms & Conditions and agree to sign electronically.';
/** The consent tick box on an interstate move (unchanged). */
export const INITIALS_CONSENT_LABEL = 'I agree to sign electronically and to receive this estimate and its records electronically, as explained above.';

export const consentLabelFor = (flow: SigningFlow): string => (flow === 'single' ? SINGLE_CONSENT_LABEL : INITIALS_CONSENT_LABEL);

const VALUATION_TITLE = 'Valuation (liability for loss or damage)';

/** A clause the customer initials: exactly what the page shows (the fingerprint covers text and links). */
export type ClauseDef = { key: string; title: string; text: string; links?: { label: string; url: string }[] };

const sha256 = (data: string | Uint8Array): string => crypto.createHash('sha256').update(data).digest('hex');

/**
 * The clauses shown with the signature, each with the exact words the page shows (the page renders
 * these, so what is fingerprinted is what was on screen). Interstate: each is initialed, the
 * valuation first. NY: only the consumer information is shown, without initials; the valuation stays
 * in the signed paperwork (the estimate snapshot, its PDF and the signed copy) and is recorded with
 * the signature, and the Terms & Conditions are agreed to by the one tick box (Joe, Dec 2026). The
 * full Terms & Conditions text is part of the estimate snapshot, which the document fingerprint covers.
 */
export function clausesFor(snapshot: EstimateSnapshot, termsVersion: string, hasTermsPdf: boolean, flow: SigningFlow = 'initials'): ClauseDef[] {
  const valuation: ClauseDef = { key: 'valuation', title: VALUATION_TITLE, text: snapshot.valuation };
  const booklets: ClauseDef = { key: 'booklets', title: 'Consumer information', text: 'I have received the consumer information for my move by these links:', links: BOOKLETS.map((b) => ({ label: b.label, url: b.url })) };
  if (flow === 'single') return [booklets];
  return [
    valuation,
    { key: 'terms', title: `${snapshot.termsTitle} (version: ${termsVersion})`, text: `I have read and agree to the ${snapshot.termsTitle} shown above${hasTermsPdf ? ', including the full Terms & Conditions PDF' : ''}.` },
    booklets,
  ];
}

/** What is fingerprinted for one clause: its words, then each link. */
export function clauseText(c: ClauseDef): string {
  return [c.text, ...(c.links ?? []).map((l) => `- ${l.label}: ${l.url}`)].join('\n');
}

/** Stable JSON: keys sorted, so the same content always gives the same fingerprint. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

/** The fingerprint of exactly what is being signed: the frozen estimate and its terms. */
export function documentSha256(estimate: Pick<typeof hhmcEstimates.$inferSelect, 'estimateNumber' | 'version' | 'snapshot' | 'subtotalCents' | 'serviceTaxCents' | 'totalCents' | 'depositCents'>, termsPdfSha256: string | null): string {
  return sha256(
    canonical({
      estimateNumber: estimate.estimateNumber,
      version: estimate.version,
      snapshot: estimate.snapshot,
      totals: { subtotalCents: estimate.subtotalCents, serviceTaxCents: estimate.serviceTaxCents, totalCents: estimate.totalCents, depositCents: estimate.depositCents },
      termsPdfSha256,
    }),
  );
}

export type EsignInput = {
  consent: boolean;
  /** Initials per clause key. */
  initials: Record<string, string>;
  signatureName: string;
  ip: string | null;
  userAgent: string | null;
};

const INITIALS = /^[\p{L}.\- ]{1,6}$/u;

/** Checks the form before anything is written. Throws a message the customer can act on. */
export function validateEsign(input: EsignInput, clauses: ClauseDef[], flow: SigningFlow = 'initials'): { name: string; initials: Record<string, string> } {
  if (!input.consent)
    throw new ValidationError(
      flow === 'single'
        ? 'Tick the box to agree to the Terms & Conditions and to sign electronically (or ask us for a paper copy).'
        : 'Tick the box to agree to sign electronically (or ask us for a paper copy).',
    );
  const initials: Record<string, string> = {};
  // NY moves: one signature, no initials (SIGN-1). Anything sent as initials is ignored.
  for (const c of flow === 'single' ? [] : clauses) {
    const value = (input.initials[c.key] ?? '').trim();
    if (!INITIALS.test(value)) throw new ValidationError(`Initial the "${c.title.split(' (')[0]}" section (up to 6 letters).`);
    initials[c.key] = value;
  }
  const name = input.signatureName.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120 || !/\p{L}/u.test(name)) throw new ValidationError('Type your full name to sign.');
  return { name, initials };
}

type Estimate = typeof hhmcEstimates.$inferSelect;

/** The T&C PDF's fingerprint and version for this estimate (null fingerprint when there is none). */
export async function termsOf(s: Scope, estimate: Estimate, fallbackVersion: string): Promise<{ version: string; pdfSha256: string | null }> {
  const pdf = await termsPdfForEstimate(s, estimate.snapshot);
  if (!pdf) return { version: fallbackVersion, pdfSha256: null };
  const { bytes } = await termsPdfBytes(s, pdf.fileId);
  return { version: pdf.version, pdfSha256: sha256(bytes) };
}

/**
 * Writes the signature record (in the signing transaction). The signed copy (HTML) is stored with
 * the record printed on it. Returns the record.
 */
export async function recordSignature(
  s: Scope,
  input: {
    estimate: Estimate;
    customerId: string;
    name: string;
    initials: Record<string, string>;
    clauses: ClauseDef[];
    flow: SigningFlow;
    /** The Terms & Conditions link in effect when they signed (Settings). */
    termsUrl: string;
    terms: { version: string; pdfSha256: string | null };
    ip: string | null;
    userAgent: string | null;
    now: Date;
    /** Renders the signed copy with the certificate block. */
    render: (certificate: SignatureCertificate) => string;
  },
) {
  const at = input.now.toISOString();
  const consent: EsignConsent = { version: ESIGN_CONSENT_VERSION, text: ESIGN_CONSENT_TEXT, at };
  // NY moves: the clauses were shown, not initialed, so no initials are stored with them.
  const clauses: InitialedClause[] = input.clauses.map((c) => ({ key: c.key, title: c.title, textSha256: sha256(clauseText(c)), ...(input.flow === 'single' ? {} : { initials: input.initials[c.key] }), at }));
  const valuationClause = input.clauses.find((c) => c.key === 'valuation');
  const valuation: SignedValuation = { title: VALUATION_TITLE, text: valuationClause?.text ?? input.estimate.snapshot.valuation, textSha256: sha256(valuationClause ? clauseText(valuationClause) : input.estimate.snapshot.valuation) };
  const consentCheckbox: ConsentCheckbox = { label: consentLabelFor(input.flow), checked: true };
  const docSha = documentSha256(input.estimate, input.terms.pdfSha256);
  // One chain per business and mode: records are written one at a time.
  await takeLock(s, 'hhmc-esign-chain');
  const [previous] = await s.db.select({ hash: hhmcSignatureRecords.recordSha256 }).from(hhmcSignatureRecords).where(s.where(hhmcSignatureRecords, 'include')).orderBy(desc(hhmcSignatureRecords.signedAt), desc(hhmcSignatureRecords.createdAt)).limit(1);
  const body = {
    estimateId: input.estimate.id,
    jobId: input.estimate.jobId,
    customerId: input.customerId,
    estimateNumber: input.estimate.estimateNumber,
    estimateVersion: input.estimate.version,
    signerName: input.name,
    consent,
    clauses,
    intent: SIGNATURE_INTENT,
    termsVersion: input.terms.version.slice(0, 300),
    termsPdfSha256: input.terms.pdfSha256,
    documentSha256: docSha,
    ip: (input.ip ?? '').slice(0, 100) || null,
    userAgent: (input.userAgent ?? '').slice(0, 500) || null,
    signedAt: at,
    previousRecordSha256: previous?.hash ?? null,
    signingFlow: input.flow,
    consentCheckbox,
    valuation,
    termsUrl: input.termsUrl.slice(0, 500),
  };
  const recordSha = sha256(canonical(body));
  const certificate: SignatureCertificate = { ...body, recordSha256: recordSha };
  const file = await saveFile(s, {
    filename: `${input.estimate.estimateNumber}-v${input.estimate.version}-signed-copy.html`,
    contentType: 'text/html; charset=utf-8',
    bytes: new TextEncoder().encode(input.render(certificate)),
    subjectType: signatureRecordEntity.key,
    subjectId: input.estimate.id,
  });
  return createRecord(s, signatureRecordEntity, { ...body, signedAt: input.now, signedFileId: file.id, recordSha256: recordSha });
}

export type SignatureCertificate = {
  estimateNumber: string;
  estimateVersion: number;
  signerName: string;
  consent: EsignConsent;
  clauses: InitialedClause[];
  intent: string;
  termsVersion: string;
  termsPdfSha256: string | null;
  documentSha256: string;
  ip: string | null;
  userAgent: string | null;
  signedAt: string;
  previousRecordSha256: string | null;
  recordSha256: string;
  /** Signatures from SIGN-1 on (older signed copies do not have these). */
  signingFlow?: SigningFlow;
  consentCheckbox?: ConsentCheckbox;
  valuation?: SignedValuation;
  termsUrl?: string;
};

const FLOW_LABEL: Record<SigningFlow, string> = {
  single: 'One signature: tick box and typed name (move within New York)',
  initials: 'Initials on each section and typed name (interstate move)',
};

const esc = (t: string | null | undefined) => (t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The "Electronic signature record" block printed at the end of the signed copy. */
export function certificateHtml(c: SignatureCertificate): string {
  const row = (k: string, v: string) => `<tr><th style="text-align:left;padding:2px 8px 2px 0;vertical-align:top">${esc(k)}</th><td style="padding:2px 0;word-break:break-all">${esc(v)}</td></tr>`;
  return `<section style="margin-top:32px;border-top:2px solid #333;padding-top:12px;font-size:12px">
<h2 style="font-size:15px">Electronic signature record</h2>
<table>
${row('Signed by', c.signerName)}
${row('Signed at (UTC)', c.signedAt)}
${row('Estimate', `${c.estimateNumber} version ${c.estimateVersion}`)}
${c.signingFlow ? row('How it was signed', FLOW_LABEL[c.signingFlow]) : ''}
${c.valuation ? row('Valuation agreed to', `${c.valuation.text} (text fingerprint ${c.valuation.textSha256})`) : ''}
${c.consentCheckbox ? row('Tick box', `"${c.consentCheckbox.label}": ${c.consentCheckbox.checked ? 'ticked' : 'not ticked'}`) : ''}
${c.termsUrl ? row('Terms & Conditions link', c.termsUrl) : ''}
${row('Terms & Conditions', c.termsVersion)}
${c.termsPdfSha256 ? row('T&C PDF fingerprint (SHA-256)', c.termsPdfSha256) : ''}
${row('Consent to sign electronically', `${c.consent.version}, given ${c.consent.at}`)}
${c.clauses.map((x) => (x.initials !== undefined ? row(`Initialed: ${x.title}`, `${x.initials} at ${x.at} (text fingerprint ${x.textSha256})`) : row(`Shown: ${x.title}`, `at ${x.at} (text fingerprint ${x.textSha256})`))).join('\n')}
${row('Statement signed', c.intent)}
${row('IP address', c.ip ?? 'not recorded')}
${row('Browser', c.userAgent ?? 'not recorded')}
${row('Document fingerprint (SHA-256)', c.documentSha256)}
${row('Record fingerprint (SHA-256)', c.recordSha256)}
${row('Previous record fingerprint', c.previousRecordSha256 ?? 'none (first record)')}
</table>
<p>The fingerprints let anyone check that this estimate and this record have not been changed since signing: the same content always gives the same fingerprint.</p>
<h3 style="font-size:13px">E-sign disclosure agreed to</h3>
<p style="white-space:pre-wrap">${esc(c.consent.text)}</p>
</section>`;
}

/** The signed copy for the customer's link (/l/<token>/file/signed-copy.html), or null before signing. */
export async function signedCopy(s: Scope, estimateId: string): Promise<{ filename: string; contentType: string; bytes: Uint8Array } | null> {
  const [record] = await s.db.select().from(hhmcSignatureRecords).where(and(s.where(hhmcSignatureRecords, 'include'), eq(hhmcSignatureRecords.estimateId, estimateId))).limit(1);
  if (!record?.signedFileId) return null;
  const { file, bytes } = await readFile(s, record.signedFileId);
  return { filename: file.filename, contentType: 'text/html; charset=utf-8', bytes };
}

/** Recomputes a record's fingerprint: true when nothing in it was changed. */
export function verifyRecord(record: typeof hhmcSignatureRecords.$inferSelect): boolean {
  const body = {
    estimateId: record.estimateId,
    jobId: record.jobId,
    customerId: record.customerId,
    estimateNumber: record.estimateNumber,
    estimateVersion: record.estimateVersion,
    signerName: record.signerName,
    consent: record.consent,
    clauses: record.clauses,
    intent: record.intent,
    termsVersion: record.termsVersion,
    termsPdfSha256: record.termsPdfSha256,
    documentSha256: record.documentSha256,
    ip: record.ip,
    userAgent: record.userAgent,
    signedAt: record.signedAt.toISOString(),
    previousRecordSha256: record.previousRecordSha256,
    // Added by SIGN-1: present on newer records only, so older records' fingerprints still match.
    ...(record.signingFlow !== null ? { signingFlow: record.signingFlow } : {}),
    ...(record.consentCheckbox !== null ? { consentCheckbox: record.consentCheckbox } : {}),
    ...(record.valuation !== null ? { valuation: record.valuation } : {}),
    ...(record.termsUrl !== null ? { termsUrl: record.termsUrl } : {}),
  };
  return sha256(canonical(body)) === record.recordSha256;
}
