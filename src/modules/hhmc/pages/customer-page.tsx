/**
 * The customer's pages, opened from an emailed link (src/core/links), no account needed.
 *
 * Estimate link: ONE page. The estimate (move details, lines, totals), the full Terms &
 * Conditions, then the e-sign part (consent, initials on each required clause, typed name) and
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
import { SERVICE_TYPE_LABELS, TERMS_LABELS } from '../rules';
import type { hhmcEstimates } from '../schema';
import { brandOf, loadSettings, type Brand } from '../settings';
import { PURPOSE } from '../services/common';
import { cardFormConfig, cardMode, receiptByLink, savedCardForLink, type ReceiptLine } from '../services/card-payments';
import { clausesFor, ESIGN_CONSENT_TEXT, SIGNATURE_INTENT } from '../services/esign';
import type { SignPart } from './sign-and-pay';
import { bookingOutcomeByLink, depositDueByCard, openEstimateByLink, SIGNED_COPY_LINK_NAME, type BookingOutcome } from '../services/estimates';
import { balanceOf, cardBalanceOf, openInvoiceByLink } from '../services/invoices';
import { baseTotalCents, formatQty, lineTotalCents, SECTIONS } from '../services/pricing';
import { formatDay } from './parts';
import { PrintButton } from './print-button';
import { SignAndPay } from './sign-and-pay';

const pct = (bp: number) => `${bp / 100}%`;

/** What was paid, with the card fee shown on its own line (the customer's receipt). */
function Receipt({ lines }: { lines: ReceiptLine[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="rounded-md border border-zinc-200 bg-white p-3" data-testid="receipt">
      <p className="text-sm font-semibold text-zinc-900">Receipt</p>
      <ul className="mt-1 space-y-2 text-sm tabular-nums">
        {lines.map((l) => (
          <li key={l.id}>
            <div className="flex justify-between gap-3"><span>{`Paid ${formatDateTime(l.paidAt)}${l.card ? ` · ${l.card}` : ''}`}</span><span className="font-medium">{formatMoney(l.amountCents)}</span></div>
            {l.feeCents > 0 ? <div className="flex justify-between gap-3 text-xs text-zinc-600"><span>{`Toward your move ${formatMoney(l.amountCents - l.feeCents)} + credit card fee`}</span><span>{formatMoney(l.feeCents)}</span></div> : null}
            {l.refundedCents > 0 ? <div className="flex justify-between gap-3 text-xs text-zinc-600"><span>Refunded to you</span><span>{`− ${formatMoney(l.refundedCents)}`}</span></div> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Prices({ e }: { e: typeof hhmcEstimates.$inferSelect }) {
  const s = e.snapshot;
  return (
    <dl className="space-y-1 text-sm tabular-nums">
      {SECTIONS.filter((sec) => s.lines.some((l) => l.section === sec.key)).map((sec) => (
        <div key={sec.key} className="flex justify-between"><dt>{sec.label}</dt><dd>{formatMoney(s.sections[sec.key] ?? 0)}</dd></div>
      ))}
      <div className="flex justify-between border-t border-zinc-200 pt-1"><dt>Subtotal</dt><dd>{formatMoney(e.subtotalCents)}</dd></div>
      {s.serviceTaxOn ? <div className="flex justify-between"><dt>{`Service tax ${pct(s.serviceTaxBp)}`}</dt><dd>{formatMoney(e.serviceTaxCents)}</dd></div> : null}
      <div className="flex justify-between text-base font-semibold"><dt>Total</dt><dd>{formatMoney(baseTotalCents(e))}</dd></div>
      {s.convenienceFeeOn ? (
        <div className="flex justify-between text-zinc-700"><dt>{`If you pay by credit card (+${pct(s.convenienceFeeBp)} card fee; debit cards: no fee)`}</dt><dd>{formatMoney(e.totalCents)}</dd></div>
      ) : null}
    </dl>
  );
}

function Shell({ business, title, brand, children }: { business: string; title: string; brand?: Brand; children: ReactNode }) {
  // The shipped footer carries a "[PLACEHOLDER – manager to replace]" note for managers: never show it to a customer.
  const footer = (brand?.footer ?? '').replace(/\s*\[?\(?PLACEHOLDER[^\])]*[\])]?/gi, '').trim();
  return (
    <div className="space-y-4">
      <header className="space-y-3">
        {brand ? (
          <div className="rounded-md px-4 py-3 text-white" style={{ backgroundColor: brand.color }}>
            <p className="font-medium">{brand.header}</p>
            {brand.contact ? <p className="text-xs opacity-90">{brand.contact}</p> : null}
          </div>
        ) : (
          <p className="text-sm text-zinc-500">{business}</p>
        )}
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900">{title}</h1>
      </header>
      {children}
      {footer ? <footer className="border-t border-zinc-200 pt-3 text-xs text-zinc-600">{footer}</footer> : null}
    </div>
  );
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

async function EstimateReview({ ctx, basePath }: PortalPageProps) {
  const { estimate: e, settings, expired, termsPdf } = await openEstimateByLink(ctx);
  const s = e.snapshot;
  const business = ctx.business.name;
  const brand = brandOf(await loadSettings(ctx), business);
  if (e.status === 'void')
    return (
      <Shell business={business} brand={brand} title="This estimate is no longer valid">
        <Card><p className="text-sm">It was replaced or withdrawn. If you were sent a newer one, open the link in that email, or reply to us.</p></Card>
      </Shell>
    );
  const deposit = depositDueByCard(e);
  const mode = cardMode(ctx);
  const signed = e.status === 'signed';
  const paid = e.depositPaidCents > 0;
  const receipt = paid ? await receiptByLink(ctx) : [];
  // What the page says about the date comes from the booking itself, never from the payment.
  const outcome = paid ? await bookingOutcomeByLink(ctx) : null;
  const anet = !paid && !expired ? await cardFormConfig(ctx) : null;
  // The same clauses (and words) the server fingerprints when the customer signs.
  const termsVersion = termsPdf?.version ?? NO_TERMS_PDF;
  const sign: SignPart | null = signed
    ? null
    : {
        consentText: ESIGN_CONSENT_TEXT,
        intent: SIGNATURE_INTENT,
        clauses: clausesFor(s, termsVersion, Boolean(termsPdf)),
      };
  const origin = (s.originAddress ?? '').split(',').map((x) => x.trim());
  const stateZip = /([A-Z]{2})\s+(\d{5})/.exec(s.originAddress ?? '');

  return (
    <Shell business={business} brand={brand} title={s.title}>
      <p className="text-sm text-zinc-600">
        {`Estimate ${e.estimateNumber} (version ${e.version}) · `}
        {signed ? `signed ${formatDateTime(e.signedAt)}` : `valid until ${formatDateTime(e.expiresAt)}`}
      </p>
      {expired ? <Card><p className="text-sm font-medium text-red-800">This estimate has expired. Reply to our email and we will send a new one.</p></Card> : null}

      {signed && paid && outcome ? (
        <section className="space-y-3" aria-label="Your payment and booking" data-testid="after-payment">
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4">
            <p className="text-base font-semibold text-emerald-950">{`✓ Deposit received: ${formatMoney(e.depositPaidCents)}`}</p>
            <p className="mt-0.5 text-sm text-emerald-900">{`Signed by ${e.signatureName} on ${formatDateTime(e.signedAt)}.`}</p>
            <div className="mt-3"><Receipt lines={receipt} /></div>
          </div>
          <BookingStatus outcome={outcome} />
          <SignedCopyLink basePath={basePath} />
        </section>
      ) : !expired ? (
        <section className="rounded-lg border-2 border-zinc-900/10 bg-white p-4 shadow-sm" aria-label="Summary" data-testid="pay-summary">
          <dl className="grid grid-cols-2 gap-4">
            <div>
              <dt className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Move date</dt>
              <dd className="mt-0.5 text-lg leading-tight font-semibold text-zinc-900" data-testid="summary-move-date">{s.moveDate ? `${formatWeekday(s.moveDate)}, ${s.moveDate.slice(0, 4)}` : 'To be set'}</dd>
              {s.arrivalWindow ? <dd className="text-sm text-zinc-600">{`Arrival ${s.arrivalWindow}`}</dd> : null}
            </div>
            <div className="text-right">
              <dt className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Due today</dt>
              {s.convenienceFeeOn && deposit.cardFeeCents > 0 && mode === 'mock' ? (
                <>
                  {/* Only one way to pay here (a card, fee included): the headline is what the button charges. */}
                  <dd className="mt-0.5 text-2xl leading-tight font-bold text-zinc-900 tabular-nums" data-testid="summary-due-today">{formatMoney(deposit.totalDueCents)}</dd>
                  <dd className="text-xs text-zinc-600">{`deposit ${formatMoney(deposit.depositCents)} + card fee ${formatMoney(deposit.cardFeeCents)}`}</dd>
                </>
              ) : (
                <>
                  <dd className="mt-0.5 text-2xl leading-tight font-bold text-zinc-900 tabular-nums" data-testid="summary-due-today">{formatMoney(deposit.depositCents)}</dd>
                  <dd className="text-xs text-zinc-600">{s.convenienceFeeOn && deposit.cardFeeCents > 0 ? `deposit by debit card · ${formatMoney(deposit.totalDueCents)} by credit card` : 'deposit'}</dd>
                </>
              )}
            </div>
          </dl>
          <p className="mt-3 text-sm text-zinc-700">{`Estimated total ${formatMoney(baseTotalCents(e))}. The rest is invoiced after your move, from the hours actually worked.`}</p>
          <nav aria-label="On this page" className="mt-3 flex flex-wrap gap-2">
            <a href="#price" className="inline-flex min-h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-900 hover:bg-zinc-50">Price breakdown ↓</a>
            <a href="#sign" className="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold text-white" style={{ backgroundColor: brand.color }}>{signed ? 'Pay deposit ↓' : 'Sign and pay ↓'}</a>
          </nav>
        </section>
      ) : null}

      <Card title="Your move">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-zinc-500">For</dt><dd>{s.customerName}</dd></div>
          <div><dt className="text-xs text-zinc-500">Move date</dt><dd>{`${formatDay(s.moveDate)}${s.arrivalWindow ? ` · arrival ${s.arrivalWindow}` : ''}`}</dd></div>
          <div><dt className="text-xs text-zinc-500">From</dt><dd>{s.originAddress ?? '—'}</dd></div>
          <div><dt className="text-xs text-zinc-500">To</dt><dd>{s.destinationAddress ?? '—'}</dd></div>
          {s.extraStops.length ? <div><dt className="text-xs text-zinc-500">Extra stops</dt><dd>{s.extraStops.join('; ')}</dd></div> : null}
          <div><dt className="text-xs text-zinc-500">Service</dt><dd>{`${SERVICE_TYPE_LABELS[s.serviceType]} · ${s.jobType} · ${s.crewSize} movers, ${s.trucks} truck${s.trucks === 1 ? '' : 's'}`}</dd></div>
        </dl>
      </Card>

      <div id="price" className="scroll-mt-4" />
      <Card title="Estimate">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="text-xs text-zinc-500"><th className="py-1">Description</th><th className="py-1 text-right">Qty</th><th className="hidden py-1 text-right sm:table-cell">Rate</th><th className="py-1 text-right">Total</th></tr></thead>
            {SECTIONS.filter((sec) => s.lines.some((l) => l.section === sec.key)).map((sec) => (
              <tbody key={sec.key}>
                <tr><td colSpan={4} className="pt-3 pb-1 text-xs font-semibold text-zinc-700">{sec.label}</td></tr>
                {s.lines.filter((l) => l.section === sec.key).map((l, i) => (
                  <tr key={i} className="border-t border-zinc-100 align-top">
                    <td className="py-1 pr-2">{l.name}<span className="block text-xs text-zinc-500 sm:hidden">{`@ ${formatMoney(l.rateCents)}`}</span></td>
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
        <p className="mt-3 text-xs text-zinc-600">{`${signed && paid ? 'Deposit (paid)' : 'Deposit due now'}: ${pct(s.depositBp)} = ${formatMoney(deposit.depositCents)}${s.convenienceFeeOn ? ` (+ ${pct(s.convenienceFeeBp)} card fee ${formatMoney(deposit.cardFeeCents)} = ${formatMoney(deposit.totalDueCents)} by credit card; no fee by debit card)` : ''}. The rest is invoiced after your move.`}</p>
        {s.scopeOfWork?.trim() ? (
          <>
            <h2 className="mt-5 text-sm font-semibold">Scope of work</h2>
            <p className="text-sm whitespace-pre-wrap text-zinc-700">{s.scopeOfWork}</p>
          </>
        ) : null}
      </Card>

      <Card title={s.termsTitle}>
        <div className="max-h-96 overflow-y-auto rounded border border-zinc-200 p-3 text-sm whitespace-pre-wrap text-zinc-700" tabIndex={0} aria-label="Terms and Conditions">{s.termsBody}</div>
        {termsPdf ? <TermsPdfLink basePath={basePath} /> : null}
        <div className="mt-2 print:hidden"><PrintButton /></div>
      </Card>

      {signed && paid ? null : expired ? null : (
        <div id="sign" className="scroll-mt-4">
        <Card title={signed ? 'Pay your deposit' : 'Sign and pay your deposit'}>
          {signed ? (
            <div className="mb-3 space-y-1 text-sm">
              <p>{`✓ Signed by ${e.signatureName} on ${formatDateTime(e.signedAt)}`}</p>
              <SignedCopyLink basePath={basePath} />
            </div>
          ) : null}
          <SignAndPay
            token={tokenFrom(basePath)}
            mode={mode}
            anet={anet}
            sign={sign}
            kind="deposit"
            debitTotalCents={deposit.depositCents}
            creditTotalCents={deposit.totalDueCents}
            feeLabel={deposit.cardFeeCents > 0 ? `+${pct(s.convenienceFeeBp)} card fee ${formatMoney(deposit.cardFeeCents)}` : null}
            billing={{ ...splitName(s.customerName), address: origin[0] ?? '', city: origin.length > 2 ? origin[origin.length - 2] : '', state: stateZip?.[1] ?? '', zip: stateZip?.[2] ?? '' }}
            savedCard={null}
            brandColor={brand.color}
          />
          <p className="mt-3 text-xs text-zinc-500">{`The deposit is ${settings.depositPercent}% of the price before any card fee. Once it is paid we reserve your crew and truck, and this page shows whether your date is booked.`}</p>
        </Card>
        </div>
      )}
    </Shell>
  );
}

/** After the deposit: the real state of the booking (booked, or our office will confirm). */
function BookingStatus({ outcome }: { outcome: BookingOutcome }) {
  if (outcome.booked)
    return (
      <div className="rounded-lg border border-emerald-300 bg-white p-4" data-testid="booking-outcome" data-booked="true">
        <p className="text-base font-semibold text-zinc-900">Your move is booked</p>
        <ul className="mt-1 space-y-0.5 text-sm text-zinc-800">
          {outcome.days.map((d) => (
            <li key={`${d.date}-${d.startTime}`}>{`${formatWeekday(d.date)}, ${d.date.slice(0, 4)}${outcome.arrivalWindow ? ` · crew arrives ${outcome.arrivalWindow}` : ` · starts ${formatClock(d.startTime)}`}`}</li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-zinc-600">The rest is invoiced after your move, from the hours actually worked.</p>
      </div>
    );
  if (outcome.cancelled)
    return (
      <div className="rounded-lg border border-zinc-300 bg-white p-4" data-testid="booking-outcome" data-booked="false">
        <p className="text-base font-semibold text-zinc-900">This move is cancelled</p>
        <p className="mt-1 text-sm text-zinc-700">Questions about your deposit? Reply to our email or call our office.</p>
      </div>
    );
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-4" data-testid="booking-outcome" data-booked="false">
      <p className="text-base font-semibold text-amber-950">Your move date is not confirmed yet</p>
      <p className="mt-1 text-sm text-amber-950">Your deposit is recorded. Our office will contact you to confirm your date before your move. You do not need to pay again.</p>
    </div>
  );
}

function SignedCopyLink({ basePath }: { basePath: string }) {
  return (
    <p className="mt-3 text-sm">
      <a className="inline-flex min-h-11 items-center underline sm:min-h-0" href={`${basePath}/file/${SIGNED_COPY_LINK_NAME}`} target="_blank" rel="noopener noreferrer" data-testid="signed-copy">
        Download your signed copy ↗
      </a>
    </p>
  );
}

/** The token is the last part of the base path: "/l/<token>". */
function tokenFrom(basePath: string): string {
  return basePath.split('/').pop() ?? '';
}

async function InvoicePay({ ctx, basePath }: PortalPageProps) {
  const { invoice, lines } = await openInvoiceByLink(ctx);
  const balance = balanceOf(invoice);
  const byCard = cardBalanceOf(invoice);
  const pctOf = (bp: number) => `${bp / 100}%`;
  const mode = cardMode(ctx);
  const brand = brandOf(await loadSettings(ctx), ctx.business.name);
  const receipt = await receiptByLink(ctx);
  const open = invoice.status !== 'paid' && invoice.status !== 'void' && balance > 0;
  const anet = open ? await cardFormConfig(ctx) : null;
  const saved = open ? await savedCardForLink(ctx) : null;
  return (
    <Shell business={ctx.business.name} brand={brand} title={`Invoice ${invoice.invoiceNumber}`}>
      <Card>
        <p className="mb-3 text-sm text-zinc-600">{`${formatDay(invoice.invoiceDate)} · ${TERMS_LABELS[invoice.terms]} · due ${formatDay(invoice.dueDate)}`}</p>
        <ul className="space-y-1 text-sm">
          {lines.map((l) => (
            <li key={l.id} className="flex justify-between gap-2"><span>{`${l.name} · ${formatQty(l.qtyHundredths)} ${l.unit}`}</span><span className="tabular-nums">{formatMoney(lineTotalCents(l))}</span></li>
          ))}
        </ul>
        <dl className="mt-3 space-y-1 border-t border-zinc-200 pt-2 text-sm tabular-nums">
          {invoice.serviceTaxOn ? <div className="flex justify-between"><dt>{`Service tax ${pctOf(invoice.serviceTaxBp)}`}</dt><dd>{formatMoney(invoice.serviceTaxCents)}</dd></div> : null}
          <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{formatMoney(baseTotalCents(invoice))}</dd></div>
          <div className="flex justify-between"><dt>Deposit received</dt><dd>{`− ${formatMoney(invoice.depositReceivedCents)}`}</dd></div>
          <div className="flex justify-between"><dt>Payments received</dt><dd>{`− ${formatMoney(invoice.paidCents)}`}</dd></div>
          <div className="flex justify-between text-base font-semibold"><dt>Balance due</dt><dd>{formatMoney(Math.max(balance, 0))}</dd></div>
          {invoice.convenienceFeeOn && balance > 0 ? (
            <div className="flex justify-between text-zinc-700"><dt>{`Paid by credit card (+${pctOf(invoice.convenienceFeeBp)} card fee; debit cards: no fee)`}</dt><dd>{formatMoney(byCard)}</dd></div>
          ) : null}
          {invoice.refundedCents > 0 ? <div className="flex justify-between text-zinc-700"><dt>Refunded to you</dt><dd>{formatMoney(invoice.refundedCents)}</dd></div> : null}
        </dl>
        <Receipt lines={receipt} />
      </Card>
      {invoice.status === 'paid' || balance <= 0 ? (
        <Card><p className="text-sm font-medium text-emerald-800" data-testid="invoice-paid">Paid in full. Thank you!</p></Card>
      ) : invoice.status === 'void' ? (
        <Card><p className="text-sm">This invoice was cancelled.</p></Card>
      ) : (
        <Card title="Pay now">
          <SignAndPay
            token={tokenFrom(basePath)}
            mode={mode}
            anet={anet}
            sign={null}
            kind="invoice"
            debitTotalCents={balance}
            creditTotalCents={byCard}
            feeLabel={byCard > balance ? `+${pctOf(invoice.convenienceFeeBp)} card fee ${formatMoney(byCard - balance)}` : null}
            billing={{ firstName: '', lastName: '', address: '', city: '', state: '', zip: '' }}
            savedCard={saved ? { label: saved.card, totalCents: saved.totalCents } : null}
            brandColor={brand.color}
          />
        </Card>
      )}
    </Shell>
  );
}

/** The full Terms & Conditions PDF, opened in a new tab (read before signing). */
function TermsPdfLink({ basePath }: { basePath: string }) {
  return (
    <p className="mt-2 text-sm">
      <a className="inline-flex min-h-11 items-center underline sm:min-h-0" href={`${basePath}/file/${TERMS_PDF_LINK_NAME}`} target="_blank" rel="noopener noreferrer">
        Read the full Terms &amp; Conditions (PDF) ↗
      </a>
    </p>
  );
}
