/**
 * The customer's pages, opened from an emailed link (src/core/links), no account needed.
 *
 * Estimate link: ONE page. The estimate (move details, lines, totals), the full Terms &
 * Conditions, then the e-sign part (NY moves: one tick box and the typed name; interstate: consent,
 * initials on each required clause, typed name) and
 * the card, with one "Sign and pay deposit" button (pages/sign-and-pay.tsx). After that: the
 * confirmation, the receipt and the signed copy to download.
 * Invoice link: the invoice, then pay with a new card or the card on file.
 */
import { NO_TERMS_PDF, TERMS_PDF_LINK_NAME } from '../services/terms-pdf';
import type { ReactNode } from 'react';
import { NotFoundError } from '@/core/errors';
import type { PortalPageProps } from '@/core/modules/contract';
import { formatClock, formatDateTime, formatMoney, formatWeekday } from '@/ui/format';
import { Card } from '@/ui/layout';
import { HHMC_LOGO_JPEG_BASE64, HHMC_LOGO_SIZE } from '../services/email/logo';
import { SERVICE_TYPE_LABELS, TERMS_LABELS } from '../rules';
import type { hhmcEstimates } from '../schema';
import { brandOf, loadSettings, termsUrlOf, type Brand } from '../settings';
import { PURPOSE } from '../services/common';
import { cardFormConfig, cardMode, hasPendingPaymentByLink, receiptByLink, savedCardForLink, type ReceiptLine } from '../services/card-payments';
import { clausesFor, consentLabelFor, ESIGN_CONSENT_TEXT, SIGNATURE_INTENT, signingFlowFor } from '../services/esign';
import type { SignPart } from './sign-and-pay';
import { bookingOutcomeByLink, depositDueByCard, openEstimateByLink, SIGNED_COPY_LINK_NAME, type BookingOutcome } from '../services/estimates';
import { balanceOf, cardBalanceOf, openInvoiceByLink } from '../services/invoices';
import { baseTotalCents, formatQty, lineTotalCents, SECTIONS } from '../services/pricing';
import { formatDay } from './parts';
import { PrintButton } from './print-button';
import { customerLineName, forCustomer } from '../imported-text';
import { CheckPayment } from './check-payment';
import { SignAndPay } from './sign-and-pay';

const pct = (bp: number) => `${bp / 100}%`;

/** What was paid, with the card fee shown on its own line (the customer's receipt). */
function Receipt({ lines }: { lines: ReceiptLine[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="rounded-md border border-zinc-200 bg-white p-3" data-testid="receipt">
      <p className="text-xl font-semibold text-zinc-900">Receipt</p>
      <ul className="mt-1 space-y-2 text-xl tabular-nums">
        {lines.map((l) => (
          <li key={l.id}>
            <div className="flex justify-between gap-3"><span>{`Paid ${formatDateTime(l.paidAt)}${l.card ? ` · ${l.card}` : ''}`}</span><span className="font-medium">{formatMoney(l.amountCents)}</span></div>
            {l.feeCents > 0 ? <div className="flex justify-between gap-3 text-lg text-zinc-600"><span>{`Toward your move ${formatMoney(l.amountCents - l.feeCents)} + credit card fee`}</span><span>{formatMoney(l.feeCents)}</span></div> : null}
            {l.refundedCents > 0 ? <div className="flex justify-between gap-3 text-lg text-zinc-600"><span>Refunded to you</span><span>{`− ${formatMoney(l.refundedCents)}`}</span></div> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Prices({ e }: { e: typeof hhmcEstimates.$inferSelect }) {
  const s = forCustomer(e.snapshot);
  return (
    <dl className="space-y-1 text-xl tabular-nums">
      {SECTIONS.filter((sec) => s.lines.some((l) => l.section === sec.key)).map((sec) => (
        <div key={sec.key} className="flex justify-between"><dt>{sec.label}</dt><dd>{formatMoney(s.sections[sec.key] ?? 0)}</dd></div>
      ))}
      <div className="flex justify-between border-t border-zinc-200 pt-1"><dt>Subtotal</dt><dd>{formatMoney(e.subtotalCents)}</dd></div>
      {s.serviceTaxOn ? <div className="flex justify-between"><dt>{`Service tax ${pct(s.serviceTaxBp)}`}</dt><dd>{formatMoney(e.serviceTaxCents)}</dd></div> : null}
      <div className="flex justify-between text-xl font-semibold"><dt>Total</dt><dd>{formatMoney(baseTotalCents(e))}</dd></div>
    </dl>
  );
}

/** The Hired Hands logo (the same one as on the PDFs), shown at the top of every customer page. */
const LOGO_SRC = `data:image/jpeg;base64,${HHMC_LOGO_JPEG_BASE64}`;

function Shell({ business, title, brand, children }: { business: string; title: string; brand?: Brand; children: ReactNode }) {
  const footer = brand?.footer ?? '';
  return (
    // Large type throughout: many customers are older and read this on a phone (managers, Dec 2026).
    <div className="space-y-5 text-xl leading-relaxed text-zinc-900">
      <header className="space-y-4" data-testid="customer-header">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b-4 pb-4" style={{ borderColor: brand?.color }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- an inline data image; nothing to optimise */}
          <img src={LOGO_SRC} alt={`${brand?.header ?? business} logo`} width={HHMC_LOGO_SIZE.width} height={HHMC_LOGO_SIZE.height} className="h-20 w-auto sm:h-24" data-testid="customer-logo" />
          <div className="min-w-0">
            <p className="text-xl font-semibold">{brand?.header ?? business}</p>
            <p className="text-xl text-zinc-700" data-testid="customer-company">A division of Student Agencies Inc.</p>
            {brand?.contact ? <p className="text-xl text-zinc-700">{brand.contact}</p> : null}
            <p className="mt-1 inline-flex items-center gap-1.5 text-base font-medium text-emerald-800" data-testid="secure-checkout">
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="size-4"><path fillRule="evenodd" d="M10 1a4.5 4.5 0 0 0-4.5 4.5V9H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-.5V5.5A4.5 4.5 0 0 0 10 1Zm3 8V5.5a3 3 0 1 0-6 0V9h6Z" clipRule="evenodd" /></svg>
              Secure checkout
            </p>
          </div>
        </div>
        <h1 className="text-3xl leading-tight font-bold tracking-tight">{title}</h1>
      </header>
      {children}
      {footer ? <footer className="border-t border-zinc-200 pt-4 text-lg text-zinc-700">{footer}</footer> : null}
    </div>
  );
}

/** A card with a larger title, for the customer pages. */
function BigCard({ title, children }: { title?: string; children: ReactNode }) {
  return <Card title={title} className="[&_h2]:text-2xl">{children}</Card>;
}

export async function CustomerPage(props: PortalPageProps) {
  const { ctx } = props;
  if (ctx.link?.purpose === PURPOSE.estimate) return EstimateReview(props);
  if (ctx.link?.purpose === PURPOSE.invoice) return InvoicePay(props);
  // Signed in to the console but no link: there is nothing for you here.
  throw new NotFoundError();
}

/** Splits "Jane Q Smith" into first and last name for the billing form. */
function splitName(full: string): { firstName: string; lastName: string } {
  const parts = full.trim().split(/\s+/);
  return parts.length < 2 ? { firstName: parts[0] ?? '', lastName: '' } : { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}

/** One numbered step on the estimate page: a big, bold, all-caps heading (PLEASE SIGN, PLEASE PAY). */
function StepCard({ step, title, brandColor, muted = false, children }: { step: number; title: string; brandColor: string; muted?: boolean; children: ReactNode }) {
  return (
    <section className={`rounded-lg border-4 bg-white p-5 shadow-sm ${muted ? 'opacity-70' : ''}`} style={{ borderColor: muted ? '#d4d4d8' : brandColor }} aria-label={title}>
      <h2 className="mb-4 text-4xl leading-tight font-extrabold tracking-wide uppercase sm:text-5xl" data-testid={`step-${step}`}>
        <span className="mr-3 inline-flex size-12 items-center justify-center rounded-full align-middle text-3xl text-on-accent" style={{ backgroundColor: muted ? '#a1a1aa' : brandColor }}>{step}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The card's billing address, filled in from the move's pick-up address. */
function billingOf(s: { customerName: string; originAddress: string | null }) {
  const origin = (s.originAddress ?? '').split(',').map((x) => x.trim());
  const stateZip = /([A-Z]{2})\s+(\d{5})/.exec(s.originAddress ?? '');
  return { ...splitName(s.customerName), address: origin[0] ?? '', city: origin.length > 2 ? origin[origin.length - 2] : '', state: stateZip?.[1] ?? '', zip: stateZip?.[2] ?? '' };
}

async function EstimateReview({ ctx, basePath, searchParams, linkToken }: PortalPageProps) {
  const preview = searchParams.preview === '1';
  const { estimate: e, settings, expired, termsPdf } = await openEstimateByLink(ctx, new Date(), { markViewed: !preview });
  const s = forCustomer(e.snapshot);
  const business = ctx.business.name;
  const brand = brandOf(await loadSettings(ctx), business);
  if (e.status === 'void')
    return (
      <Shell business={business} brand={brand} title="This estimate is no longer valid">
        <BigCard><p className="text-xl">It was replaced or withdrawn. If you were sent a newer one, open the link in that email, or reply to us.</p></BigCard>
      </Shell>
    );
  const deposit = depositDueByCard(e);
  const mode = cardMode(ctx);
  const signed = e.status === 'signed';
  const paid = e.depositPaidCents > 0;
  const receipt = paid ? await receiptByLink(ctx) : [];
  // What the page says about the date comes from the booking itself, never from the payment.
  const outcome = paid ? await bookingOutcomeByLink(ctx) : null;
  const checking = signed && !paid && (await hasPendingPaymentByLink(ctx));
  const anet = !paid && !expired && !preview && !checking ? await cardFormConfig(ctx) : null;
  // The same clauses (and words) the server fingerprints when the customer signs.
  const termsVersion = termsPdf?.version ?? NO_TERMS_PDF;
  // NY moves sign once; interstate moves keep the initials (SIGN-1).
  const flow = signingFlowFor(s.serviceType);
  const sign: SignPart | null = signed
    ? null
    : {
        flow,
        consentText: ESIGN_CONSENT_TEXT,
        consentLabel: consentLabelFor(flow),
        termsUrl: termsUrlOf(settings),
        intent: SIGNATURE_INTENT,
        clauses: clausesFor(s, termsVersion, Boolean(termsPdf), flow),
      };
  return (
    <Shell business={business} brand={brand} title={s.title}>
      <p className="text-xl text-zinc-600">
        {`Estimate ${e.estimateNumber} (version ${e.version}) · `}
        {signed ? `signed ${formatDateTime(e.signedAt)}` : `valid until ${formatDateTime(e.expiresAt)}`}
      </p>
      {expired ? <BigCard><p className="text-xl font-medium text-red-800">This estimate has expired. Reply to our email and we will send a new one.</p></BigCard> : null}

      {signed && paid && outcome ? (
        <section className="space-y-3" aria-label="Your payment and booking" data-testid="after-payment">
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4">
            <p className="text-xl font-semibold text-emerald-950">{`✓ Deposit received: ${formatMoney(e.depositPaidCents)}`}</p>
            <p className="mt-0.5 text-xl text-emerald-900">{`Signed by ${e.signatureName} on ${formatDateTime(e.signedAt)}.`}</p>
            <div className="mt-3"><Receipt lines={receipt} /></div>
          </div>
          <BookingStatus outcome={outcome} />
          <SignedCopyLink basePath={basePath} />
        </section>
      ) : null}

      <section className="rounded-lg border-2 border-zinc-900/15 bg-white p-5 shadow-sm" aria-labelledby="your-move" data-testid="pay-summary">
        <h2 id="your-move" className="text-2xl font-bold">Your move</h2>
        <dl className="mt-3 space-y-4">
          <div>
            <dt className="text-xl font-medium text-zinc-600">Move date</dt>
            <dd className="text-4xl leading-tight font-bold sm:text-5xl" data-testid="summary-move-date">{s.moveDate ? `${formatWeekday(s.moveDate)}, ${s.moveDate.slice(0, 4)}` : 'To be set'}</dd>
          </div>
          {s.arrivalWindow ? (
            <div>
              <dt className="text-xl font-medium text-zinc-600">Crew arrives</dt>
              <dd className="text-3xl leading-tight font-bold sm:text-4xl" data-testid="summary-arrival">{s.arrivalWindow}</dd>
            </div>
          ) : null}
          {!(signed && paid) && !expired ? (
            <div className="rounded-md bg-zinc-100 p-4">
              <dt className="text-xl font-medium text-zinc-600">Due today (deposit)</dt>
              <dd className="text-4xl leading-tight font-bold tabular-nums" data-testid="summary-due-today">{formatMoney(deposit.depositCents)}</dd>
              <dd className="mt-1 text-xl text-zinc-700">{`Estimated total ${formatMoney(baseTotalCents(e))}. The rest is invoiced after your move, from the hours actually worked.`}</dd>
            </div>
          ) : null}
          <div className="grid gap-4 border-t border-zinc-200 pt-4 sm:grid-cols-2">
            <div><dt className="text-xl font-medium text-zinc-600">For</dt><dd className="text-xl">{s.customerName}</dd></div>
            <div><dt className="text-xl font-medium text-zinc-600">Service</dt><dd className="text-xl">{`${SERVICE_TYPE_LABELS[s.serviceType]} · ${s.crewSize} movers, ${s.trucks} truck${s.trucks === 1 ? '' : 's'}`}</dd></div>
            <div><dt className="text-xl font-medium text-zinc-600">From</dt><dd className="text-xl">{s.originAddress ?? '—'}</dd></div>
            <div><dt className="text-xl font-medium text-zinc-600">To</dt><dd className="text-xl">{s.destinationAddress ?? '—'}</dd></div>
            {s.extraStops.length ? <div className="sm:col-span-2"><dt className="text-xl font-medium text-zinc-600">Extra stops</dt><dd className="text-xl">{s.extraStops.join('; ')}</dd></div> : null}
          </div>
        </dl>
        {!(signed && paid) && !expired ? (
          <nav aria-label="On this page" className="mt-5 flex flex-wrap gap-3">
            <a href={signed ? '#pay' : '#sign'} className="inline-flex min-h-14 items-center rounded-md px-5 text-xl font-extrabold tracking-wide text-on-accent" style={{ backgroundColor: brand.color }}>{signed ? 'PLEASE PAY ↓' : 'PLEASE SIGN ↓'}</a>
            <a href="#price" className="inline-flex min-h-14 items-center rounded-md border-2 border-zinc-300 bg-white px-5 text-xl font-medium hover:bg-zinc-50">Price breakdown ↓</a>
          </nav>
        ) : null}
      </section>

      <div id="price" className="scroll-mt-4" />
      <BigCard title="Estimate">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xl">
            <thead><tr className="text-lg text-zinc-500"><th className="py-1">Description</th><th className="py-1 text-right">Qty</th><th className="hidden py-1 text-right sm:table-cell">Rate</th><th className="py-1 text-right">Total</th></tr></thead>
            {SECTIONS.filter((sec) => s.lines.some((l) => l.section === sec.key)).map((sec) => (
              <tbody key={sec.key}>
                <tr><td colSpan={4} className="pt-3 pb-1 text-lg font-semibold text-zinc-700">{sec.label}</td></tr>
                {s.lines.filter((l) => l.section === sec.key).map((l, i) => (
                  <tr key={i} className="border-t border-zinc-100 align-top">
                    <td className="py-1 pr-2">{l.name}<span className="block text-lg text-zinc-500 sm:hidden">{`@ ${formatMoney(l.rateCents)}`}</span></td>
                    <td className="py-1 text-right whitespace-nowrap">{`${formatQty(l.qtyHundredths)} ${l.unit}`}</td>
                    <td className="hidden py-1 text-right sm:table-cell">{formatMoney(l.rateCents)}</td>
                    <td className="py-1 text-right">{formatMoney(lineTotalCents({ ...l, section: l.section }))}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
        <div className="mt-3 sm:ml-auto sm:max-w-sm"><Prices e={e} /></div>
        <p className="mt-3 text-lg text-zinc-600">{`${signed && paid ? 'Deposit (paid)' : 'Deposit due now'}: ${pct(s.depositBp)} = ${formatMoney(deposit.depositCents)}. The rest is invoiced after your move.`}</p>
        {s.scopeOfWork?.trim() ? (
          <>
            <h2 className="mt-5 text-xl font-semibold">Scope of work</h2>
            <p className="text-xl whitespace-pre-wrap text-zinc-700">{s.scopeOfWork}</p>
          </>
        ) : null}
      </BigCard>

      <BigCard title={s.termsTitle}>
        <div className="max-h-96 overflow-y-auto rounded border border-zinc-200 p-3 text-xl whitespace-pre-wrap text-zinc-700" tabIndex={0} aria-label="Terms and Conditions">{s.termsBody}</div>
        {termsPdf ? <TermsPdfLink basePath={basePath} /> : null}
        <div className="mt-2 print:hidden"><PrintButton /></div>
      </BigCard>

      {signed && paid ? null : expired ? null : (
        <>
          {signed ? null : (
            <div id="sign" className="scroll-mt-4">
              <StepCard step={1} title="Please sign" brandColor={brand.color}>
                <p className="mb-4 text-xl">{flow === 'single' ? 'Read the estimate and the terms above. Tick the box, type your full name, then press ' : 'Read the estimate and the terms above. Tick the box, put your initials in each box, type your full name, then press '}<strong>SIGN</strong>.</p>
                <SignAndPay key="sign" token={tokenOf({ linkToken, basePath })} mode={mode} anet={null} sign={sign} kind="deposit" debitTotalCents={deposit.depositCents} creditTotalCents={deposit.totalDueCents} feeLabel={null} billing={billingOf(s)} savedCard={null} brandColor={brand.color} preview={preview} />
              </StepCard>
            </div>
          )}
          <div id="pay" className="scroll-mt-4">
            <StepCard step={signed ? 1 : 2} title="Please pay" brandColor={brand.color} muted={!signed}>
              {signed ? (
                <>
                  <div className="mb-4 space-y-1 text-xl">
                    <p className="font-semibold text-emerald-800" data-testid="signed-done">{`✓ SIGNED by ${e.signatureName} on ${formatDateTime(e.signedAt)}`}</p>
                    <SignedCopyLink basePath={basePath} />
                  </div>
                  {checking ? <CheckPayment token={tokenOf({ linkToken, basePath })} preview={preview} /> : (<>
                  <p className="mb-4 text-xl">{`Pay the deposit: ${formatMoney(deposit.depositCents)} (${settings.depositPercent}% of the price). Then press `}<strong>PAY DEPOSIT</strong>.</p>
                  <SignAndPay key="pay" token={tokenOf({ linkToken, basePath })} mode={mode} anet={anet} sign={null} kind="deposit" debitTotalCents={deposit.depositCents} creditTotalCents={deposit.totalDueCents} feeLabel={null} billing={billingOf(s)} savedCard={null} brandColor={brand.color} preview={preview} />
                  </>)}
                  <p className="mt-4 text-xl text-zinc-600">Once the deposit is paid, our office confirms your move date with you.</p>
                </>
              ) : (
                <p className="text-xl text-zinc-700" data-testid="pay-after-sign">{`First sign above (step 1). Then you pay the deposit here: ${formatMoney(deposit.depositCents)}.`}</p>
              )}
            </StepCard>
          </div>
        </>
      )}
    </Shell>
  );
}

/** After the deposit: the real state of the booking (booked, or our office will confirm). */
function BookingStatus({ outcome }: { outcome: BookingOutcome }) {
  if (outcome.booked)
    return (
      <div className="rounded-lg border border-emerald-300 bg-white p-4" data-testid="booking-outcome" data-booked="true">
        <p className="text-xl font-semibold text-zinc-900">Your move is booked</p>
        <ul className="mt-1 space-y-0.5 text-xl text-zinc-800">
          {outcome.days.map((d) => (
            <li key={`${d.date}-${d.startTime}`}>{`${formatWeekday(d.date)}, ${d.date.slice(0, 4)}${outcome.arrivalWindow ? ` · crew arrives ${outcome.arrivalWindow}` : ` · starts ${formatClock(d.startTime)}`}`}</li>
          ))}
        </ul>
        <p className="mt-2 text-xl text-zinc-600">The rest is invoiced after your move, from the hours actually worked.</p>
      </div>
    );
  if (outcome.cancelled)
    return (
      <div className="rounded-lg border border-zinc-300 bg-white p-4" data-testid="booking-outcome" data-booked="false">
        <p className="text-xl font-semibold text-zinc-900">This move is cancelled</p>
        <p className="mt-1 text-xl text-zinc-700">Questions about your deposit? Reply to our email or call our office.</p>
      </div>
    );
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-4" data-testid="booking-outcome" data-booked="false">
      <p className="text-xl font-semibold text-amber-950">Your move date is not confirmed yet</p>
      <p className="mt-1 text-xl text-amber-950">Your deposit is recorded. Our office will contact you to confirm your date before your move. You do not need to pay again.</p>
    </div>
  );
}

function SignedCopyLink({ basePath }: { basePath: string }) {
  return (
    <p className="mt-3 text-xl">
      <a className="inline-flex min-h-11 items-center underline sm:min-h-0" href={`${basePath}/file/${SIGNED_COPY_LINK_NAME}`} target="_blank" rel="noopener noreferrer" data-testid="signed-copy">
        Download your signed copy ↗
      </a>
    </p>
  );
}

/** The signed token behind the page's link (short "/e/1042-…" or long "/l/<token>"). */
function tokenOf(props: Pick<PortalPageProps, 'linkToken' | 'basePath'>): string {
  return props.linkToken ?? props.basePath.split('/').pop() ?? '';
}

async function InvoicePay({ ctx, basePath, searchParams, linkToken }: PortalPageProps) {
  const preview = searchParams.preview === '1';
  const { invoice, lines } = await openInvoiceByLink(ctx);
  const balance = balanceOf(invoice);
  const byCard = cardBalanceOf(invoice);
  const pctOf = (bp: number) => `${bp / 100}%`;
  const mode = cardMode(ctx);
  const brand = brandOf(await loadSettings(ctx), ctx.business.name);
  const receipt = await receiptByLink(ctx);
  const open = invoice.status !== 'paid' && invoice.status !== 'void' && balance > 0;
  const checking = open && (await hasPendingPaymentByLink(ctx));
  const anet = open && !preview && !checking ? await cardFormConfig(ctx) : null;
  const saved = open ? await savedCardForLink(ctx) : null;
  return (
    <Shell business={ctx.business.name} brand={brand} title={`Invoice ${invoice.invoiceNumber}`}>
      <BigCard>
        <p className="mb-3 text-xl text-zinc-600">{`${formatDay(invoice.invoiceDate)} · ${TERMS_LABELS[invoice.terms]} · due ${formatDay(invoice.dueDate)}`}</p>
        <ul className="space-y-1 text-xl">
          {lines.map((l) => (
            <li key={l.id} className="flex justify-between gap-2"><span>{`${customerLineName(l.name)} · ${formatQty(l.qtyHundredths)} ${l.unit}`}</span><span className="tabular-nums">{formatMoney(lineTotalCents(l))}</span></li>
          ))}
        </ul>
        <dl className="mt-3 space-y-1 border-t border-zinc-200 pt-2 text-xl tabular-nums">
          {invoice.serviceTaxOn ? <div className="flex justify-between"><dt>{`Service tax ${pctOf(invoice.serviceTaxBp)}`}</dt><dd>{formatMoney(invoice.serviceTaxCents)}</dd></div> : null}
          <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{formatMoney(baseTotalCents(invoice))}</dd></div>
          <div className="flex justify-between"><dt>Deposit received</dt><dd>{`− ${formatMoney(invoice.depositReceivedCents)}`}</dd></div>
          <div className="flex justify-between"><dt>Payments received</dt><dd>{`− ${formatMoney(invoice.paidCents)}`}</dd></div>
          <div className="flex justify-between text-xl font-semibold"><dt>Balance due</dt><dd>{formatMoney(Math.max(balance, 0))}</dd></div>
          {invoice.refundedCents > 0 ? <div className="flex justify-between text-zinc-700"><dt>Refunded to you</dt><dd>{formatMoney(invoice.refundedCents)}</dd></div> : null}
        </dl>
        <Receipt lines={receipt} />
      </BigCard>
      {invoice.status === 'paid' || balance <= 0 ? (
        <BigCard><p className="text-xl font-medium text-emerald-800" data-testid="invoice-paid">Paid in full. Thank you!</p></BigCard>
      ) : invoice.status === 'void' ? (
        <BigCard><p className="text-xl">This invoice was cancelled.</p></BigCard>
      ) : (
        <StepCard step={1} title="Please pay" brandColor={brand.color}>
          {checking ? <CheckPayment token={tokenOf({ linkToken, basePath })} preview={preview} /> : <SignAndPay
            token={tokenOf({ linkToken, basePath })}
            mode={mode}
            anet={anet}
            sign={null}
            kind="invoice"
            debitTotalCents={balance}
            creditTotalCents={byCard}
            feeLabel={null}
            billing={{ firstName: '', lastName: '', address: '', city: '', state: '', zip: '' }}
            savedCard={saved ? { label: saved.card, totalCents: saved.totalCents } : null}
            brandColor={brand.color}
            preview={preview}
          />}
        </StepCard>
      )}
    </Shell>
  );
}

/** The full Terms & Conditions PDF, opened in a new tab (read before signing). */
function TermsPdfLink({ basePath }: { basePath: string }) {
  return (
    <p className="mt-2 text-xl">
      <a className="inline-flex min-h-11 items-center underline sm:min-h-0" href={`${basePath}/file/${TERMS_PDF_LINK_NAME}`} target="_blank" rel="noopener noreferrer">
        Read the full Terms &amp; Conditions (PDF) ↗
      </a>
    </p>
  );
}
