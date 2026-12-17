/**
 * THE JOB PAGE: everything about one move on one page (prompt "Job page"; ref §10 "one Job
 * page"). Summary, addresses, the quote with live totals, estimates, booking, job days,
 * invoices, payments, notes and calls, and emails. (The history is on the Activity log tab.)
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { customerName } from '@/core/records/core-entities';
import { ActionForm } from '@/ui/action-form';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatClock, formatDateTime, formatMoney, formatPhone, telHref } from '@/ui/format';
import { buttonClass } from '@/ui/button';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import {
  actualTimeAction,
  addJobDayAction,
  addJobNoteAction,
  addQuoteLineAction,
  bookJobAction,
  bookPastMoveAction,
  bookWithoutDepositAction,
  cancelJobAction,
  createInvoiceAction,
  estimateLinkAction,
  markLostAction,
  optInAction,
  quoteDiscountAction,
  quoteOptionsAction,
  recordDepositAction,
  releaseBookingAction,
  rescheduleJobAction,
  removeJobDayAction,
  updateJobDayAction,
  removeQuoteLineAction,
  updateQuoteLineAction,
  reopenJobAction,
  makeEstimateAction,
  saveCrewInstructionsAction,
  saveScopeOfWorkAction,
  updateJobAction,
  voidEstimateAction,
} from '../actions';
import { CORE, P } from '../permissions';
import { CALL_OUTCOME_LABELS, localDate, quoteEditable, TERMS_LABELS } from '../rules';
import { INVOICE_TERMS } from '../schema';
import { depositDueByCard } from '../services/estimates';
import { balanceOf } from '../services/invoices';
import { baseTotalCents } from '../services/pricing';
import { jobPage } from '../services/views';
import { CopyLinkButton } from './copy-link';
import { PhonePreviewButton } from './phone-preview';
import { AttemptKey } from './attempt-key';
import { Disclosure } from './disclosure';
import { JobFields, areaClass } from './jobs';
import { ManualPaymentFields } from './payment-fields';
import { EstimateStatusBadge, Fact, InvoiceStatusBadge, Note, Select, StageBadge, formatDay, formatTime } from './parts';
import { QuoteEditor } from './quote-editor';
import { MoveDetails } from './move-details';
import { EstimateBuilder } from './estimate-builder';
import { loadSettings } from '../settings';
import { directionsLink, embedMapUrl, formatRoute, mapsConfigured, routeStops } from '../services/maps';
import { depositCovered } from '../services/booking';
import { setMileageAction } from '../actions';
import { crewInstructionsDraft } from '../crew-instructions';
import { CREW_INSTRUCTIONS_MAX, SCOPE_OF_WORK_MAX } from '../services/jobs';
import { CrewInstructionsEditor } from './crew-instructions';
import { SourceRecords } from './source-records';
import { cardOnFileLabel } from '../services/saved-cards';
import { ChargeBalance, PaymentList } from './payments-panel';
import { JobEmailList } from './emails';
import { estimateEmailBlocker, invoiceEmailBlocker } from '../services/email/compose';
import { inviteState } from '../services/email/booking-invites';
import { sendCalendarChangeAction } from '../actions';
import { randomUUID } from 'node:crypto';
import { DialogButton } from './dialog-button';
import { teamNames } from '../services/team';
import { timeDecisionAction } from '../actions';
import { jobEmails, jobStatus } from '../services/job-status';
import { pendingRefundsFor } from '../services/card-payments';
import { isPastDue } from '../rules';
import { timeEntriesOf } from '../services/booking';
import { JobStatusBar } from './job-status-bar';

const emailButtonClass = 'inline-flex h-11 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-900 hover:bg-zinc-50 sm:h-8';
const emailLinkClass = 'inline-flex min-h-11 items-center text-xs font-medium text-zinc-900 underline sm:min-h-0';

/** The hours entered for a day, as one line ("2 h @ $100 + 3 h @ $200"). */
function timeText(d: { actualTime: { minutes: number; rateCents: number | null }[]; actualMinutes: number | null; timeDecision: 'bill_estimate' | 'no_time' | null }): string {
  const entries = timeEntriesOf(d);
  if (entries.length) return entries.map((e) => `${(e.minutes / 60).toFixed(2).replace(/\.?0+$/, '')} h${e.rateCents !== null ? ` @ ${formatMoney(e.rateCents)}` : ''}`).join(' + ');
  if (d.timeDecision === 'bill_estimate') return 'As estimated';
  if (d.timeDecision === 'no_time') return 'None to bill';
  return '—';
}

export async function JobPage({ ctx, params, basePath }: PortalPageProps) {
  const data = await jobPage(ctx, params.id);
  const { job, customer, quote, estimates, liveEstimate, days, booked, invoices, notes, queue, emailLog, source } = data;
  const liveQueue = queue.filter((q) => q.status !== 'cancelled');
  const depositPaid = data.depositPaid;
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const tz = ctx.business.timeZone;
  const canWrite = can(ctx, P.jobsWrite);
  const canBook = can(ctx, P.jobsBook) && canWrite;
  const canBookPast = canBook && can(ctx, P.jobsBookPast);
  const canEstimate = can(ctx, P.estimatesWrite);
  const canInvoice = can(ctx, P.invoicesWrite);
  const canEmail = canEstimate && can(ctx, CORE.notificationsWrite);
  const canEmailInvoice = canInvoice && can(ctx, CORE.notificationsWrite);
  const canEmailBooking = canWrite && can(ctx, CORE.notificationsWrite);
  const invites = inviteState(job, days);
  const signedEstimate = estimates.some((e) => e.status === 'signed');
  const editable = canWrite && quoteEditable(job.stage) && !signedEstimate;
  const openInvoice = (invoices ?? []).find((i) => i.status !== 'void');
  const signed = liveEstimate?.status === 'signed' ? liveEstimate : null;
  // Confirmed = the 20% deposit is paid (managers' feedback round 1): bookJob refuses otherwise.
  const depositOk = signed !== null && depositCovered(depositPaid, signed.depositCents);
  const settings = await loadSettings(ctx);
  const bookedEmailText = settings.automaticCustomerEmails ? 'It also emails "You\'re booked".' : 'No email is sent: press Preview booking email next.';
  const stops = routeStops(job);
  const mapLink = directionsLink(stops);
  const embed = embedMapUrl(stops);
  const routeText = formatRoute(job.distanceTenths, job.driveMinutes);
  const mapsReady = mapsConfigured();
  const onFile = customer ? await cardOnFileLabel(ctx, customer.id) : null;
  const refundedCents = (data.payments ?? []).reduce((t, p) => t + p.refundedCents, 0);
  const team = canEstimate ? await teamNames(ctx) : [];
  const today = localDate(new Date(), tz);
  const pendingRefund = (await pendingRefundsFor(ctx, (data.payments ?? []).map((p) => p.id))).size > 0;
  const status = jobStatus({
    today,
    stage: job.stage,
    bookingStatus: job.bookingStatus,
    bookingIssue: job.bookingIssue,
    quoteLines: quote.lines.length,
    estimate: liveEstimate ? { status: liveEstimate.status, deliveryStatus: liveEstimate.deliveryStatus, depositCents: liveEstimate.depositCents, viewedAt: liveEstimate.viewedAt } : null,
    depositReceivedCents: depositPaid,
    depositCovered: depositOk,
    refundedCents,
    refundPending: pendingRefund,
    days: days.map((d) => ({ dayDate: d.dayDate, trucks: d.trucks, actualTime: d.actualTime, actualMinutes: d.actualMinutes, timeDecision: d.timeDecision })),
    invoice: openInvoice ? { status: openInvoice.status, balanceCents: Math.max(balanceOf(openInvoice), 0), dueDate: openInvoice.dueDate, pastDue: isPastDue(openInvoice.status, openInvoice.dueDate, today) } : null,
    emails: await jobEmails(ctx, job.id),
    invites: { active: invites.active.length, changes: invites.changes.length, shouldCancel: invites.shouldCancel },
  });
  // Days still to come: no hours yet, and no invoice until the move is done (QA, Dec 3 2026).
  const daysAhead = days.filter((d) => d.dayDate > today);
  const canInvoiceNow = canInvoice && canWrite && (job.stage === 'booked' || job.stage === 'completed') && !openInvoice && daysAhead.length === 0;
  // Days with no hours and no decision: the invoice asks what to bill for them.
  const undecidedDays = days.filter((d) => timeEntriesOf(d).length === 0 && d.timeDecision === null);
  const longDistance = job.distanceTenths !== null && job.distanceTenths > Math.round(settings.longDistanceMiles * 10);

  return (
    <>
      <PageHeader
        title={`${job.jobNumber} · ${customer ? customerName(customer) : 'Customer'}`}
        description={
          <>
            <Link href={`${basePath}/jobs`} className="hover:underline">← All work requests</Link>
            {customer ? <>{' · '}<Link href={`${basePath}/contacts/${customer.id}`} className="hover:underline">Contact</Link></> : null}
          </>
        }
        actions={
          <>
            <DialogButton label="Crew instructions" title="Instructions for the movers" testId="crew-instructions" wide>
              <CrewInstructionsEditor
                draft={crewInstructionsDraft({
                  moveDate: days[0]?.dayDate ?? job.moveDate,
                  today,
                  arrivalWindow: job.arrivalWindow,
                  crewSize: days[0]?.crewSize ?? job.crewSize,
                  trucks: job.trucks,
                  truckSize: job.truckSize,
                  ownTruck: job.ownTruck,
                  originAddress: job.originAddress,
                  extraStops: job.extraStops,
                  destinationAddress: job.destinationAddress,
                  customerName: customer ? customerName(customer) : 'the customer',
                  customerPhone: customer?.phone ?? null,
                  scopeOfWork: job.scopeOfWork,
                  customerComments: job.customerComments,
                })}
                saved={job.crewInstructions}
                save={canWrite ? saveCrewInstructionsAction.bind(null, slug, mode, job.id) : null}
                maxLength={CREW_INSTRUCTIONS_MAX}
              />
            </DialogButton>
            {openInvoice ? (
              <Link href={`${basePath}/invoices/${openInvoice.id}`} className={buttonClass({ variant: 'secondary' })} data-testid="header-open-invoice">
                {`Invoice ${openInvoice.invoiceNumber}`}
              </Link>
            ) : null}
            {canEmailBooking && (job.stage === 'booked' || job.stage === 'completed') && days.length > 0 ? (
              <Link href={`${basePath}/email/booking/${job.id}`} className={emailButtonClass} data-testid="email-booking">
                {invites.active.length ? 'Resend booking confirmation' : 'Email booking confirmation + calendar invite'}
              </Link>
            ) : null}
            {canBook && job.stage === 'estimate_sent' && signed && depositOk && days.length > 0 ? (
              <ConfirmButton
                action={bookJobAction.bind(null, slug, mode, job.id)}
                variant="primary"
                confirmTitle="Confirm this move?"
                confirmBody={`The deposit is paid. Check the date with the customer first. Puts ${days.length} job day${days.length === 1 ? '' : 's'} on the calendar as the official work order. ${bookedEmailText} The balance stays due.`}
                confirmLabel="Confirm"
              >
                Confirm move
              </ConfirmButton>
            ) : null}
            {canBook && job.stage === 'estimate_sent' && signed && !depositOk && days.length > 0 && days[0].dayDate >= today ? (
              <DialogButton label="Confirm move (no deposit)" title="Confirm this move without the deposit?" testId="book-no-deposit">
                <ActionForm action={bookWithoutDepositAction.bind(null, slug, mode, job.id)} submitLabel="Confirm move">
                  <p className="text-sm text-zinc-700">
                    {`The deposit (${formatMoney(signed.depositCents)}) is not paid${depositPaid > 0 ? ` (received ${formatMoney(depositPaid)})` : ''}. Confirming puts ${days.length} job day${days.length === 1 ? '' : 's'} on the calendar. ${bookedEmailText} The whole amount stays due. The reason is kept in the notes.`}
                  </p>
                  <Field label="Reason (required)" htmlFor="bnd-reason">
                    <input id="bnd-reason" name="noDepositReason" required minLength={5} maxLength={300} className={inputClass} placeholder="e.g. Pays by check on the day; regular customer" />
                  </Field>
                </ActionForm>
              </DialogButton>
            ) : null}
            {canBookPast && job.stage === 'estimate_sent' && signed && days.length > 0 && days[0].dayDate < today ? (
              <DialogButton label="Record as a past move" title="Record a move that already happened?" testId="book-past-move">
                <ActionForm action={bookPastMoveAction.bind(null, slug, mode, job.id)} submitLabel="Record past move">
                  <p className="text-sm text-zinc-700">
                    {`The move date (${formatDay(days[0].dayDate)}) is before today, so it cannot be confirmed as a new booking. Record it only if the move really happened. No email or reminder goes to the customer. The reason is kept in the notes and the activity log.`}
                  </p>
                  <Field label="Reason (required)" htmlFor="bp-reason">
                    <input id="bp-reason" name="pastMoveReason" required minLength={5} maxLength={300} className={inputClass} placeholder="e.g. Moved on the 2nd; entered late after the import" />
                  </Field>
                </ActionForm>
              </DialogButton>
            ) : null}
            {canBook && job.stage === 'booked' ? (
              <ConfirmButton action={releaseBookingAction.bind(null, slug, mode, job.id)} confirmTitle="Take it off the calendar?" confirmBody="Its appointments are cancelled and the job goes back to Estimate sent." confirmLabel="Release">
                Release (unconfirm)
              </ConfirmButton>
            ) : null}
            {canWrite && job.stage === 'lost' ? <ConfirmButton action={reopenJobAction.bind(null, slug, mode, job.id)}>Reopen</ConfirmButton> : null}
          </>
        }
      />

      <JobStatusBar
        status={status}
        stageBadge={<StageBadge stage={job.stage} prepared={liveEstimate?.status === 'sent' && liveEstimate.deliveryStatus === 'not_sent'} />}
        customer={customer ? customerName(customer) : 'Customer'}
        phone={customer?.phone ?? null}
        moveDate={days[0]?.dayDate ?? job.moveDate}
        arrivalWindow={job.arrivalWindow}
        basePath={basePath}
        jobId={job.id}
        invoice={openInvoice ? { id: openInvoice.id, number: openInvoice.invoiceNumber } : null}
        canInvoiceNow={canInvoiceNow}
        book={canBook && job.stage === 'estimate_sent' && depositOk && days.length > 0 ? bookJobAction.bind(null, slug, mode, job.id, false) : null}
      />

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="min-w-0 space-y-5 xl:col-span-2">
          <Card title="Customer" tone="sky" description={customer ? <Link className="hover:underline" href={`${basePath}/contacts/${customer.id}`}>Open contact</Link> : undefined}>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4" data-testid="customer-section">
              <Fact label="Name">
                {customer ? <Link className="inline-flex min-h-11 items-center font-medium hover:underline sm:min-h-0" href={`${basePath}/contacts/${customer.id}`}>{customerName(customer)}</Link> : 'Hidden'}
                {job.companyName ? <span className="block text-sm text-zinc-600">{job.companyName}</span> : null}
              </Fact>
              <Fact label="Email"><span className="break-all">{customer?.email ?? 'No email'}</span></Fact>
              <Fact label="Phone">{customer?.phone ? <a className="hover:underline" href={telHref(customer.phone)}>{formatPhone(customer.phone)}</a> : 'No phone'}</Fact>
              <Fact label="Card on file"><span data-testid="card-on-file">{onFile ?? 'None'}</span></Fact>
              <Fact label="Follow-up emails">
                {job.automationOptIn ? 'On' : 'Off'}
                {canWrite ? (
                  <span className="ml-2">
                    <ConfirmButton action={optInAction.bind(null, slug, mode, job.id, !job.automationOptIn)} variant="ghost">{job.automationOptIn ? 'Turn off' : 'Turn on'}</ConfirmButton>
                  </span>
                ) : null}
              </Fact>
            </dl>
          </Card>

          <Card title="Route and mileage" tone="sky" flush>
            <div className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0 space-y-1 text-sm">
                <p className="text-2xl font-semibold tabular-nums" data-testid="route-miles">
                  {routeText ?? 'Mileage not set'}
                </p>
                <p className="text-xs text-zinc-500">
                  {job.distanceSource === 'maps'
                    ? `From Google Maps, through ${stops.length} stop${stops.length === 1 ? '' : 's'}.`
                    : job.distanceSource === 'manual'
                      ? 'Typed in by staff.'
                      : stops.length < 2
                        ? 'Add both addresses to get the mileage.'
                        : mapsReady
                          ? 'Google Maps could not find these addresses exactly. Check the street number, town and ZIP and save the addresses again, or a manager can enter the miles below.'
                          : 'Automatic mileage is not set up yet. A manager can enter the miles below.'}
                  {routeText ? (longDistance ? ` Long distance (over ${settings.longDistanceMiles} mi).` : ` Local (up to ${settings.longDistanceMiles} mi).`) : ''}
                </p>
                <ol className="mt-2 space-y-0.5 text-sm">
                  {stops.map((stop, i) => (
                    <li key={`${i}-${stop}`}>
                      <span className="mr-1.5 inline-block w-14 text-xs text-zinc-500">{i === 0 ? 'Pick-up' : i === stops.length - 1 ? 'Drop-off' : `Stop ${i}`}</span>
                      {stop}
                    </li>
                  ))}
                </ol>
              </div>
              <div className="flex flex-wrap gap-2">
                {mapLink ? (
                  <a href={mapLink} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-50 sm:min-h-0">
                    Open in Google Maps ↗
                  </a>
                ) : null}
              </div>
            </div>
            {canBook && editable && stops.length >= 2 ? (
              <div className="border-t border-zinc-200 px-4 py-3">
                <Disclosure summary={job.distanceTenths === null ? 'Enter the miles by hand' : 'Override the miles'}>
                  <ActionForm action={setMileageAction.bind(null, slug, mode, job.id)} submitLabel="Set miles" resetOnSuccess={false}>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Miles" htmlFor="mi-miles"><input id="mi-miles" name="miles" inputMode="decimal" required className={inputClass} placeholder="e.g. 212.4" defaultValue={job.distanceTenths !== null ? (job.distanceTenths / 10).toFixed(1) : ''} /></Field>
                      <Field label="Drive time in minutes (optional)" htmlFor="mi-minutes"><input id="mi-minutes" name="driveMinutes" inputMode="numeric" className={inputClass} placeholder="e.g. 245" defaultValue={job.driveMinutes ?? ''} /></Field>
                    </div>
                    <p className="text-xs text-zinc-500">Used for pricing and the service type. The change is logged in the notes.</p>
                  </ActionForm>
                </Disclosure>
              </div>
            ) : null}
            {embed ? (
              <iframe
                title="Route map"
                src={embed}
                className="h-96 w-full border-t border-zinc-200"
                loading="lazy"
                referrerPolicy="strict-origin-when-cross-origin"
              />
            ) : null}
          </Card>

        </div>

        <div className="min-w-0 space-y-5">
          <Card title="Log a call or note">
            {canWrite ? (
              <ActionForm action={addJobNoteAction.bind(null, slug, mode, job.id)} submitLabel="Save">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Kind" htmlFor="jn-kind">
                    <Select id="jn-kind" name="kind" defaultValue="call">
                      <option value="call">Call</option>
                      <option value="note">Note</option>
                    </Select>
                  </Field>
                  <Field label="Call outcome" htmlFor="jn-outcome">
                    <Select id="jn-outcome" name="callOutcome" defaultValue="spoke">
                      {Object.entries(CALL_OUTCOME_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </Select>
                  </Field>
                </div>
                <Field label="Note" htmlFor="jn-body"><textarea id="jn-body" name="body" rows={2} className={areaClass} /></Field>
              </ActionForm>
            ) : null}
            <LeadNotes lead={data.lead} job={job} />
            {notes.length ? (
              // Long histories scroll here, so the quote stays right under the map.
              <ul className="mt-4 max-h-72 space-y-2 overflow-y-auto text-sm" tabIndex={0} aria-label="Past calls and notes">
                {notes.map((n) => (
                  <li key={n.id} className="border-b border-zinc-100 pb-2">
                    <span className="font-medium">{n.kind === 'call' ? CALL_OUTCOME_LABELS[n.callOutcome ?? 'spoke'] : 'Note'}</span>
                    {n.body ? ` — ${n.body}` : ''}
                    <span className="block text-xs text-zinc-500">{`${n.authorName} · ${formatDateTime(n.createdAt)}${n.jobId !== job.id && data.lead ? ` · from lead ${data.lead.leadNumber}` : ''}`}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>

          {data.payments !== null ? (
            <div id="payments" className="scroll-mt-24">
            <Card title="Payments" tone="emerald" description={<Link className="hover:underline" href={`/console/${slug}/${mode}/data/core.payment`}>All payments</Link>}>
              <PaymentList ctx={ctx} rows={data.payments} />
            </Card>
            </div>
          ) : null}
        </div>
      </div>

      {/* The quote sits right under the map and, like everything after it, uses the full width (managers, Dec 2026). */}
      <div className="mt-5 min-w-0 space-y-5" data-testid="job-main-full">
          <div id="quote" className="scroll-mt-24" />
          <Card
            title="Quote"
            tone="amber"
            description={editable ? 'The move details and the one price for this move. Making an estimate freezes a versioned copy.' : 'Locked: the signed estimate is the price.'}
            actions={
              canWrite && job.stage !== 'closed' && job.stage !== 'cancelled' ? (
                <DialogButton label="Edit" title="Edit move details" description="Dates, crew, trucks, addresses and notes. Saving looks the route up again when an address changes." testId="edit-move-details" wide>
                  <ActionForm action={updateJobAction.bind(null, slug, mode, job.id)} submitLabel="Save" resetOnSuccess={false}>
                    <JobFields show="all" job={job} dateLocked={job.stage === 'booked' ? 'Confirmed: change the date with Reschedule.' : job.stage === 'completed' ? 'The move is done.' : undefined} />
                  </ActionForm>
                </DialogButton>
              ) : null
            }
            flush
          >
            <MoveDetails
              showCustomer={false}
              showScope={false}
              job={job}
              customer={customer}
              dayDates={days.map((d) => d.dayDate)}
              source={source}
              lead={data.lead}
              basePath={basePath}
              localMaxMiles={settings.localServiceMaxMiles}
            />
            {editable ? (
              <Disclosure summary="Build the estimate from the move details" startOpen={quote.lines.length === 0}>
                <EstimateBuilder
                  slug={slug}
                  mode={mode}
                  job={job}
                  catalog={data.catalog.map((c) => ({ id: c.id, name: c.name, section: c.section, unit: c.unit, rateCents: c.rateCents, category: c.category }))}
                  hasLines={quote.lines.length > 0}
                  cornellianPerHour={settings.cornellianDiscountPerHour}
                  route={{ text: routeText, embed }}
                />
              </Disclosure>
            ) : null}
            <QuoteEditor
              lines={quote.lines.map((l) => ({ id: l.id, section: l.section, name: l.name, unit: l.unit, qtyHundredths: l.qtyHundredths, rateCents: l.rateCents, discountType: l.discountType, discountValue: l.discountValue, description: l.description, catalogItemId: l.catalogItemId }))}
              catalog={data.catalog.map((c) => ({ id: c.id, name: c.name, section: c.section, unit: c.unit, rateCents: c.rateCents, category: c.category }))}
              options={quote.options}
              editable={editable}
              addLine={addQuoteLineAction.bind(null, slug, mode, job.id)}
              removeLine={editable ? Object.fromEntries(quote.lines.map((l) => [l.id, removeQuoteLineAction.bind(null, slug, mode, job.id, l.id)])) : null}
              editLine={editable ? Object.fromEntries(quote.lines.map((l) => [l.id, updateQuoteLineAction.bind(null, slug, mode, job.id, l.id)])) : null}
              routeMiles={job.distanceTenths !== null ? (job.distanceTenths / 10).toFixed(1) : null}
              saveOptions={quoteOptionsAction.bind(null, slug, mode, job.id)}
            />
            {editable && data.discounts.length ? (
              <Disclosure summary="Apply a discount to every line">
                <ActionForm action={quoteDiscountAction.bind(null, slug, mode, job.id)} submitLabel="Apply" submitVariant="secondary">
                  <Field label="Discount" htmlFor="q-discount">
                    <Select id="q-discount" name="discountId">
                      {data.discounts.map((d) => <option key={d.id} value={d.id}>{`${d.name} (${d.percentBp / 100}%)`}</option>)}
                    </Select>
                  </Field>
                </ActionForm>
              </Disclosure>
            ) : null}
            {/* Scope of work, under all the itemized sections (Joe, Dec 2026). Each estimate freezes its own copy. */}
            <div className="border-t border-zinc-200 p-4" data-testid="scope-of-work">
              {canWrite && job.stage !== 'closed' && job.stage !== 'cancelled' ? (
                <ActionForm action={saveScopeOfWorkAction.bind(null, slug, mode, job.id)} submitLabel="Save scope of work" submitVariant="secondary" resetOnSuccess={false}>
                  <Field label="Scope of work (optional)" htmlFor="q-scope" help="Boxes, types of furniture, entrances at each home. Shown on the estimate, its email and the PDF. Each estimate you make keeps the words it had then.">
                    <textarea id="q-scope" name="scopeOfWork" rows={4} maxLength={SCOPE_OF_WORK_MAX} defaultValue={job.scopeOfWork ?? ''} className={areaClass} data-testid="scope-of-work-input" />
                  </Field>
                </ActionForm>
              ) : (
                <dl><Fact label="Scope of work">{job.scopeOfWork || '—'}</Fact></dl>
              )}
            </div>
            {/* Sending the estimate sits after the itemized sections and the scope of work (Joe, Dec 2026). */}
            <div className="flex flex-wrap items-center gap-2 border-t border-zinc-200 p-4 empty:hidden" data-testid="estimate-actions">
              {canEstimate && (job.stage === 'qualified' || job.stage === 'estimate_sent') && !signed && quote.lines.length > 0 ? (
                <Link href={`${basePath}/jobs/${job.id}/estimate-preview`} className={buttonClass({ variant: 'secondary' })} data-testid="preview-estimate">
                  Preview estimate PDF
                </Link>
              ) : null}
              {canEstimate && (job.stage === 'qualified' || job.stage === 'estimate_sent') && !signed ? (
                <DialogButton
                  label={liveEstimate ? 'Make new version' : 'Make estimate'}
                  title={liveEstimate ? `Make version ${liveEstimate.version + 1}?` : 'Make the estimate?'}
                  variant="primary"
                  testId="make-estimate"
                >
                  <ActionForm action={makeEstimateAction.bind(null, slug, mode, job.id)} submitLabel={liveEstimate ? 'Make new version' : 'Make estimate'}>
                    <p className="text-sm text-zinc-700">
                      Freezes the quote as the customer&apos;s estimate, for {formatMoney(baseTotalCents(quote.totals))}.
                      {liveEstimate ? ` Version ${liveEstimate.version} will be voided.` : ''} No email is sent: then press &quot;Email estimate to customer&quot; to preview and send it.
                    </p>
                    <Field label="Sent by" htmlFor="me-sender" help="The name on the estimate. The activity log still records who pressed the button.">
                      <Select id="me-sender" name="sentByName" defaultValue={ctx.actor.name}>
                        {team.map((n) => <option key={n} value={n}>{n === ctx.actor.name ? `${n} (you)` : n}</option>)}
                      </Select>
                    </Field>
                    {quote.lines.length > 0 ? (
                      <Link href={`${basePath}/jobs/${job.id}/estimate-preview`} className="inline-flex min-h-11 items-center text-sm font-medium text-sky-800 underline sm:min-h-0">
                        Preview the PDF first
                      </Link>
                    ) : null}
                  </ActionForm>
                </DialogButton>
              ) : null}
              {canEmail && liveEstimate && !estimateEmailBlocker(liveEstimate) ? (
                <Link href={`${basePath}/email/estimate/${liveEstimate.id}`} className={emailButtonClass} data-testid="email-estimate">
                  Email estimate to customer
                </Link>
              ) : null}
            </div>
          </Card>

          {canBook && job.stage === 'booked' ? (
          <Card title="Reschedule" tone="violet" flush className="scroll-mt-24">
              <span id="reschedule" />
              <Disclosure summary="Move every day to a new date" startOpen>
                <ActionForm action={rescheduleJobAction.bind(null, slug, mode, job.id)} submitLabel="Reschedule">
                  <p className="text-sm text-zinc-600">{`Every day moves by the same number of days (now ${days.map((d) => formatDay(d.dayDate)).join(', ')}). Trucks and crew are not checked: look at the Calendar first.`}</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="New move date" htmlFor="rs-date"><input id="rs-date" name="date" type="date" required min={canBookPast ? undefined : today} defaultValue={days[0]?.dayDate ?? ''} className={inputClass} /></Field>
                    <Field label="New start time (optional)" htmlFor="rs-time"><input id="rs-time" name="startTime" type="time" className={inputClass} /></Field>
                    <Field label="Reason (optional)" htmlFor="rs-reason"><input id="rs-reason" name="reason" maxLength={300} className={inputClass} placeholder="e.g. Customer asked" /></Field>
                  </div>
                  {canBookPast ? (
                    <Field label="Only for a date before today: why (managers)" htmlFor="rs-past" help="A past date is refused unless you give a reason. Use it only to record when a move really happened.">
                      <input id="rs-past" name="pastMoveReason" maxLength={300} className={inputClass} placeholder="Leave empty for a normal reschedule" />
                    </Field>
                  ) : null}
                </ActionForm>
              </Disclosure>
          </Card>
          ) : null}

          <div id="estimates" className="scroll-mt-24" />
          <Card title="Estimates" tone="violet" description="Frozen snapshots of the quote. Only one is ever in force." flush>
            {estimates.length === 0 ? (
              <EmptyState title="No estimate sent yet." />
            ) : (
              <ul className="divide-y divide-zinc-100">
                {estimates.map((e) => {
                  const due = depositDueByCard(e);
                  const waiting = e.status === 'sent' || e.status === 'viewed';
                  return (
                    <li key={e.id} className="space-y-2 px-4 py-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{`${e.estimateNumber} v${e.version}`}</span>
                        <EstimateStatusBadge status={e.status} delivery={e.deliveryStatus} />
                        <span className="tabular-nums">{formatMoney(baseTotalCents(e))}</span>
                        <span className="text-xs text-zinc-500">
                          {[`Made${e.createdByName ? ` by ${e.createdByName}` : ''} ${formatDateTime(e.sentAt)}`, e.viewedAt ? `viewed ${formatDateTime(e.viewedAt)}` : null, e.signedAt ? `signed ${formatDateTime(e.signedAt)} by ${e.signatureName}` : null, e.expiresAt && waiting ? `expires ${formatDateTime(e.expiresAt)}` : null].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                      {e.status === 'signed' ? (
                        e.depositPaidCents > 0 ? (
                          <Note tone="green" title={`Deposit paid: ${formatMoney(e.depositPaidCents)}`} />
                        ) : (
                          <Note title={`Deposit not paid yet: ${formatMoney(due.depositCents)}${due.totalDueCents !== due.depositCents ? ` (${formatMoney(due.totalDueCents)} by card)` : ''}`}>
                            {can(ctx, CORE.paymentsWrite) && canWrite && can(ctx, P.estimatesWrite) && (job.stage === 'estimate_sent' || job.stage === 'booked') && !openInvoice ? (
                              <ActionForm action={recordDepositAction.bind(null, slug, mode, e.id)} submitLabel="Record deposit" submitVariant="secondary">
                                <AttemptKey />
                                <ManualPaymentFields id={`dep-${e.id}`} today={localDate(new Date(), ctx.business.timeZone)} amountFor={(m) => formatMoney(m === 'card' ? due.totalDueCents : due.depositCents)} />
                              </ActionForm>
                            ) : null}
                          </Note>
                        )
                      ) : null}
                      {e.status === 'void' && e.voidReason ? <p className="text-xs text-zinc-500">{e.voidReason}</p> : null}
                      <Link href={`${basePath}/estimates/${e.id}/print`} className="inline-flex min-h-11 items-center text-xs text-zinc-600 underline hover:text-zinc-900 sm:min-h-0">
                        Print / PDF
                      </Link>
                      {canEstimate && (waiting || e.status === 'signed') ? (
                        <div className="flex flex-wrap gap-2">
                          <CopyLinkButton action={estimateLinkAction.bind(null, slug, mode, e.id)} />
                          <PhonePreviewButton action={estimateLinkAction.bind(null, slug, mode, e.id)} />
                          {canEmail && !estimateEmailBlocker(e) ? (
                            <Link href={`${basePath}/email/estimate/${e.id}`} className={emailLinkClass}>Email estimate to customer</Link>
                          ) : null}
                          {waiting ? (
                            <ConfirmButton action={voidEstimateAction.bind(null, slug, mode, e.id)} variant="danger" confirmTitle="Void this estimate?" confirmBody="The customer's link stops working and its follow-up emails are cancelled." confirmLabel="Void">
                              Void
                            </ConfirmButton>
                          ) : null}
                          {e.documentFileId && can(ctx, CORE.filesRead) ? (
                            <Link className="text-xs text-zinc-600 underline" href={`/console/${slug}/${mode}/data/core.file/${e.documentFileId}`}>Stored document</Link>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <div id="job-days" className="scroll-mt-24" />
          <Card title="Job days" tone="violet" description="Each day of the move. Booking puts them on the calendar." flush>
            {invites.active.length ? (
              <div id="calendar-invites" className="scroll-mt-24 border-b border-zinc-100 px-4 py-3 text-sm" data-testid="calendar-invites">
                <p>
                  <span aria-hidden>📅 </span>
                  {`Calendar invite${invites.active.length === 1 ? '' : 's'} sent to ${[...new Set(invites.active.flatMap((i) => i.attendees))].join(', ')} for ${invites.active.length} day${invites.active.length === 1 ? '' : 's'}${invites.active.some((i) => i.testMode) ? ' (Test mode)' : ''}.`}
                </p>
                {invites.changes.length ? (
                  <Note title="The days changed since the invite was sent">
                    <ul className="list-disc pl-5 text-sm">{invites.changes.map((c) => <li key={c}>{c}</li>)}</ul>
                    {canEmailBooking ? (
                      <div className="mt-2">
                        <ConfirmButton action={sendCalendarChangeAction.bind(null, slug, mode, job.id, 'update', randomUUID())} variant="primary" confirmTitle="Send the updated calendar invite?" confirmBody="The customer's calendar is updated to the days above (an update email from the hiredhands@ calendar)." confirmLabel="Send update">
                          Send updated calendar invite
                        </ConfirmButton>
                      </div>
                    ) : null}
                  </Note>
                ) : null}
                {invites.shouldCancel ? (
                  <Note tone="red" title="This move is no longer booked, but the customer still has the calendar invite">
                    {canEmailBooking ? (
                      <ConfirmButton action={sendCalendarChangeAction.bind(null, slug, mode, job.id, 'cancel', randomUUID())} variant="danger" confirmTitle="Send the calendar cancellation?" confirmBody="The move is removed from the customer's calendar (a cancellation from the hiredhands@ calendar)." confirmLabel="Send cancellation">
                        Send calendar cancellation
                      </ConfirmButton>
                    ) : null}
                  </Note>
                ) : null}
              </div>
            ) : null}
            {days.length === 0 ? (
              <EmptyState title="No days yet." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Day</Th>
                    <Th>Start</Th>
                    <Th>Hours</Th>
                    <Th>Crew</Th>
                    <Th>Booked</Th>
                    <Th>Actual</Th>
                    <Th className="relative"><span className="sr-only">Actions</span></Th>
                  </tr>
                </thead>
                <tbody>
                  {days.map((d) => {
                    const appts = booked.filter((b) => b.appointment.subjectId === d.id && b.appointment.status !== 'canceled');
                    return (
                      <tr key={d.id}>
                        <Td className="whitespace-nowrap">{formatDay(d.dayDate)}</Td>
                        <Td className="whitespace-nowrap">{formatClock(d.startTime)}</Td>
                        <Td>{(d.durationMinutes / 60).toFixed(1)}</Td>
                        <Td className="whitespace-nowrap">{`M:${d.crewSize} / T:${d.trucks}`}</Td>
                        <Td>{appts.length ? `Booked ${formatTime(appts[0].appointment.startsAt, tz)}` : '—'}</Td>
                        <Td>{timeText(d)}</Td>
                        <Td className="sticky right-0 bg-white text-right">
                          {canWrite && quoteEditable(job.stage) ? <ConfirmButton action={removeJobDayAction.bind(null, slug, mode, job.id, d.id)} variant="ghost">Remove</ConfirmButton> : null}
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
            {canWrite && (job.stage === 'booked' || job.stage === 'completed') && !openInvoice && days.length > 0 ? (
              <div id="hours" className="scroll-mt-24 space-y-4 border-t border-zinc-200 p-4" data-testid="hours">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900">Hours worked</h3>
                  <p className="text-sm text-zinc-600">The invoice bills each day from these hours. Crew changed during the day? Enter the hours at each rate (e.g. 2 h at $100, then 3 h at $200). Leave the rate empty for the estimate&apos;s rate.</p>
                </div>
                {days.map((d) => {
                  const entries = timeEntriesOf(d);
                  const blank = { minutes: null, rateCents: null };
                  // Room for a second rate from the start (e.g. 2 h at $100, then 3 h at $200).
                  const rows = entries.length === 0 ? [blank, blank] : [...entries, blank];
                  if (d.dayDate > today)
                    return (
                      <div key={d.id} className="rounded-md border border-zinc-200 p-3 text-sm">
                        <p className="font-medium text-zinc-900">{formatDay(d.dayDate)}</p>
                        <p className="text-zinc-600">Enter the hours after this day&apos;s move.</p>
                      </div>
                    );
                  return (
                    <div key={d.id} className="rounded-md border border-zinc-200 p-3">
                      <p className="mb-2 text-sm font-medium text-zinc-900">{`${formatDay(d.dayDate)}${entries.length ? '' : d.timeDecision === 'bill_estimate' ? ' · billed as estimated' : d.timeDecision === 'no_time' ? ' · nothing to bill' : ''}`}</p>
                      <ActionForm action={actualTimeAction.bind(null, slug, mode, job.id, d.id)} submitLabel="Save" submitVariant="secondary" resetOnSuccess={false}>
                        <div className="space-y-2">
                          {rows.map((r, i) => (
                            <div key={i} className="grid grid-cols-2 gap-2 sm:max-w-md">
                              <Field label={i === 0 ? 'Hours' : 'More hours (another rate)'} htmlFor={`h-${d.id}-${i}`}>
                                <input id={`h-${d.id}-${i}`} aria-label={i === 0 ? `Actual hours ${d.dayDate}` : `More hours ${d.dayDate}`} name="hours" inputMode="decimal" defaultValue={r.minutes !== null ? String(r.minutes / 60) : ''} placeholder="e.g. 3.5" className={inputClass} />
                              </Field>
                              <Field label="Rate per hour ($)" htmlFor={`r-${d.id}-${i}`}>
                                <input id={`r-${d.id}-${i}`} aria-label={`Rate per hour ${d.dayDate}${i ? ` (${i + 1})` : ''}`} name="rate" inputMode="decimal" defaultValue={r.rateCents !== null ? (r.rateCents / 100).toFixed(2) : ''} placeholder="Estimate rate" className={inputClass} />
                              </Field>
                            </div>
                          ))}
                        </div>
                      </ActionForm>
                      {entries.length === 0 && d.dayDate < today ? (
                        <ActionForm action={timeDecisionAction.bind(null, slug, mode, job.id, d.id)} submitLabel="Save decision" submitVariant="ghost" resetOnSuccess={false} className="mt-3">
                          <Field label="No hours to enter?" htmlFor={`td-${d.id}`} help="The invoice waits until each day has hours or a decision.">
                            <Select id={`td-${d.id}`} name="decision" defaultValue={d.timeDecision ?? ''}>
                              <option value="">Not decided</option>
                              <option value="bill_estimate">Bill this day as estimated</option>
                              <option value="no_time">No time to bill for this day</option>
                            </Select>
                          </Field>
                        </ActionForm>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
            {canWrite && quoteEditable(job.stage) ? (
              <>
              {days.map((d) => (
                <Disclosure key={d.id} summary={`Change ${formatDay(d.dayDate)} (start time, hours, crew)`}>
                  <ActionForm action={updateJobDayAction.bind(null, slug, mode, job.id, d.id)} submitLabel="Save day" resetOnSuccess={false}>
                    <input type="hidden" name="dayDate" value={d.dayDate} />
                    <input type="hidden" name="notes" value={d.notes ?? ''} />
                    <div className="grid gap-3 sm:grid-cols-4">
                      <Field label="Start" htmlFor={`jd-start-${d.id}`}><input id={`jd-start-${d.id}`} name="startTime" type="time" required defaultValue={d.startTime.slice(0, 5)} className={inputClass} /></Field>
                      <Field label="Hours" htmlFor={`jd-hours-${d.id}`}><input id={`jd-hours-${d.id}`} name="hours" inputMode="decimal" required defaultValue={String(d.durationMinutes / 60)} className={inputClass} /></Field>
                      <Field label="Movers" htmlFor={`jd-crew-${d.id}`}><input id={`jd-crew-${d.id}`} name="crewSize" type="number" min={1} required defaultValue={d.crewSize} className={inputClass} /></Field>
                      <Field label="Trucks" htmlFor={`jd-trucks-${d.id}`}><input id={`jd-trucks-${d.id}`} name="trucks" type="number" min={0} required defaultValue={d.trucks} className={inputClass} /></Field>
                    </div>
                  </ActionForm>
                </Disclosure>
              ))}
              <Disclosure summary="Add a day (multi-day move)">
                <ActionForm action={addJobDayAction.bind(null, slug, mode, job.id)} submitLabel="Add day">
                  <div className="grid gap-3 sm:grid-cols-5">
                    <Field label="Day" htmlFor="jd-day"><input id="jd-day" name="dayDate" type="date" required defaultValue={job.moveDate ?? ''} className={inputClass} /></Field>
                    <Field label="Start" htmlFor="jd-start"><input id="jd-start" name="startTime" type="time" defaultValue="08:00" className={inputClass} /></Field>
                    <Field label="Hours" htmlFor="jd-hours"><input id="jd-hours" name="hours" inputMode="decimal" defaultValue="4" className={inputClass} /></Field>
                    <Field label="Movers" htmlFor="jd-crew"><input id="jd-crew" name="crewSize" type="number" min={1} defaultValue={job.crewSize} className={inputClass} /></Field>
                    <Field label="Trucks" htmlFor="jd-trucks"><input id="jd-trucks" name="trucks" type="number" min={0} defaultValue={job.trucks} className={inputClass} /></Field>
                  </div>
                </ActionForm>
              </Disclosure>
              </>
            ) : null}
          </Card>

          {invoices !== null ? (
            <Card title="Invoices" tone="emerald" flush>
              {invoices.length === 0 ? (
                <EmptyState title="No invoice yet.">Created after the move, from the signed estimate and the actual hours.</EmptyState>
              ) : (
                <ul className="divide-y divide-zinc-100">
                  {invoices.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
                      <Link className="inline-flex min-h-11 items-center font-medium hover:underline sm:min-h-0" href={`${basePath}/invoices/${i.id}`}>{i.invoiceNumber}</Link>
                      <InvoiceStatusBadge status={i.status} refund={{ refundedCents: i.refundedCents, receivedCents: i.paidCents + i.depositReceivedCents }} />
                      <span className="tabular-nums">{formatMoney(baseTotalCents(i))}</span>
                      <span className="text-xs text-zinc-500">{`Balance ${formatMoney(Math.max(balanceOf(i), 0))} · due ${formatDay(i.dueDate)}`}</span>
                      {i.status === 'draft' && balanceOf(i) > 0 ? <span className="text-xs text-zinc-500">Send the invoice, then the saved card can be charged.</span> : null}
                      {canEmailInvoice && !invoiceEmailBlocker(i) ? (
                        <Link href={`${basePath}/email/invoice/${i.id}`} className={emailLinkClass} data-testid="email-invoice">Email invoice to customer</Link>
                      ) : null}
                      <div className="w-full"><ChargeBalance ctx={ctx} invoice={i} payments={data.payments} /></div>
                    </li>
                  ))}
                </ul>
              )}
              {canInvoice && canWrite && (job.stage === 'booked' || job.stage === 'completed') && !openInvoice ? (
                <div id="create-invoice" className="scroll-mt-24 border-t border-zinc-200 bg-emerald-50/60 p-4">
                  {daysAhead.length ? (
                    <p className="text-sm text-zinc-700" data-testid="invoice-after-move">{`Create the invoice after the move: ${daysAhead.map((d) => formatDay(d.dayDate)).join(', ')} ${daysAhead.length === 1 ? 'is' : 'are'} still to come.`}</p>
                  ) : (
                  <ActionForm action={createInvoiceAction.bind(null, slug, mode, job.id)} submitLabel="Create invoice">
                    {undecidedDays.length ? (
                      <Field
                        label={`No hours entered for ${undecidedDays.map((d) => formatDay(d.dayDate)).join(', ')}`}
                        htmlFor="inv-missing"
                        help="Enter the hours above, or decide here what to bill for those days."
                      >
                        <Select id="inv-missing" name="missingTime" defaultValue="">
                          <option value="">Choose… (the invoice waits)</option>
                          <option value="bill_estimate">Bill those days as estimated</option>
                          <option value="no_time">No time to bill for those days</option>
                        </Select>
                      </Field>
                    ) : null}
                    <Field label="Terms" htmlFor="inv-terms" help="Each day is billed from its hours at its rates, by date; the deposit is subtracted.">
                      <Select id="inv-terms" name="terms" defaultValue="due_on_receipt">
                        {INVOICE_TERMS.map((t) => <option key={t} value={t}>{TERMS_LABELS[t]}</option>)}
                      </Select>
                    </Field>
                  </ActionForm>
                  )}
                </div>
              ) : null}
            </Card>
          ) : null}

          <Card title="Emails">
            <p className="mb-2 text-xs text-zinc-500">{settings.automaticCustomerEmails ? 'Automatic customer emails are ON (Settings).' : 'Automatic customer emails are off: customers are emailed only when a manager presses Send.'}</p>
            {/* Automatic emails are off by default: then the list (old, cancelled test entries) is hidden. */}
            {settings.automaticCustomerEmails ? (
              <>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Automatic emails</h3>
                {liveQueue.length === 0 ? (
                  <p className="text-sm text-zinc-500">No automatic emails.</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {liveQueue.map((q) => (
                      <li key={q.id}>
                        {q.ruleName}
                        <span className="block text-xs text-zinc-500">{q.status === 'queued' ? `Due ${formatDateTime(q.dueAt)}` : q.status === 'sent' ? `Sent ${formatDateTime(q.sentAt)}` : `${q.status}: ${q.cancelledReason ?? ''}`}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : null}
            {settings.automaticCustomerEmails ? <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">Emails sent</h3> : null}
            <JobEmailList ctx={ctx} basePath={basePath} jobId={job.id} logged={emailLog} />
          </Card>

          <SourceRecords records={source} />

          {canWrite && ['qualified', 'estimate_sent', 'booked'].includes(job.stage) ? (
            <Card title="Close this work request" tone="rose" flush>
            {canWrite && ['qualified', 'estimate_sent'].includes(job.stage) ? (
              <Disclosure summary="Mark lost">
                <ActionForm action={markLostAction.bind(null, slug, mode, job.id)} submitLabel="Mark lost" submitVariant="danger">
                  <Field label="Reason" htmlFor="lost-reason"><input id="lost-reason" name="reason" required className={inputClass} placeholder="e.g. Price, went with another mover" /></Field>
                </ActionForm>
              </Disclosure>
            ) : null}
            {canWrite && ['qualified', 'estimate_sent', 'booked'].includes(job.stage) && (job.stage !== 'booked' || can(ctx, CORE.schedulingWrite)) ? (
              <Disclosure summary="Cancel job">
                <ActionForm action={cancelJobAction.bind(null, slug, mode, job.id)} submitLabel="Cancel job" submitVariant="danger">
                  <Field label="Reason" htmlFor="cancel-reason"><input id="cancel-reason" name="reason" required className={inputClass} /></Field>
                  {depositPaid > 0 ? (
                    <Field label={`The deposit (${formatMoney(depositPaid)})`} htmlFor="cancel-deposit" help="Cancelling does not send money back by itself. To refund a card deposit, use Refund under Payments (before or after cancelling).">
                      <Select id="cancel-deposit" name="deposit" required defaultValue="">
                        <option value="" disabled>Choose…</option>
                        <option value="kept">Kept (not refunded)</option>
                        <option value="refund">To be refunded (use Refund under Payments)</option>
                      </Select>
                    </Field>
                  ) : null}
                </ActionForm>
              </Disclosure>
            ) : null}
            </Card>
          ) : null}
      </div>
    </>
  );
}

/** The notes typed on the lead, when the work request does not already carry them word for word. */
function LeadNotes({ lead, job }: { lead: { leadNumber: string; customerNote: string | null; internalNote: string | null } | null; job: { customerComments: string | null; internalNotes: string | null } }) {
  if (!lead) return null;
  const rows = [
    { label: 'Customer note', text: lead.customerNote, kept: job.customerComments },
    { label: 'Internal note', text: lead.internalNote, kept: job.internalNotes },
  ].filter((r) => r.text?.trim() && r.text.trim() !== r.kept?.trim());
  if (!rows.length) return null;
  return (
    <ul className="mt-4 space-y-2 text-sm">
      {rows.map((r) => (
        <li key={r.label} className="border-b border-zinc-100 pb-2">
          <span className="font-medium">{r.label}</span>
          {` — ${r.text}`}
          <span className="block text-xs text-zinc-500">{`From lead ${lead.leadNumber}`}</span>
        </li>
      ))}
    </ul>
  );
}
