/**
 * TODAY: the first screen for HHMC staff (launch review, Dec 3, 2026). Two questions, answered
 * at a glance: what is leaving (next departures: time, pickup, trucks, crew, a phone to call)
 * and what needs a person (each exception with ONE clear action). The numbers moved to the
 * Performance tab, with their drill-downs.
 */
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatMoney, formatPhone, formatTime, formatWeekday, telHref } from '@/ui/format';
import { EmptyState, Field, PageHeader, inputClass } from '@/ui/layout';
import { bookJobAction, refundPaymentAction, retryReconciliationAction, verifyRefundAction } from '../actions';
import { CORE, P } from '../permissions';
import { addDays } from '../rules';
import { todayFor, type Departure, type TodayException } from '../services/today';
import { DialogButton } from './dialog-button';
import { HomeTabs } from './home-tabs';
import { formatDay } from './parts';

const KIND_LABEL: Record<TodayException['kind'], string> = {
  paid_needs_scheduling: 'Booking',
  no_truck: 'Truck',
  missing_hours: 'Hours',
  email_failed: 'Email',
  invite_update: 'Calendar invite',
  estimate_prepared: 'Estimate',
  refund_pending: 'Refund',
  payment_check_failed: 'Payment check',
  payment_check_stale: 'Payment check',
  payment_mismatch: 'Payment check',
};

function dayHeading(date: string, today: string): string {
  if (date === today) return `Today · ${formatWeekday(date)}`;
  if (date === addDays(today, 1)) return `Tomorrow · ${formatWeekday(date)}`;
  return `${formatWeekday(date)}`;
}

export async function TodayPage({ ctx, basePath, searchParams }: PortalPageProps) {
  // An old Dashboard link (?list=…, a date range) opens the same list on the Performance tab.
  if (searchParams.list || searchParams.range || searchParams.from || searchParams.to)
    redirect(`${basePath}/performance?${new URLSearchParams(Object.entries(searchParams).filter((e): e is [string, string] => typeof e[1] === 'string')).toString()}`);
  const now = new Date();
  const tz = ctx.business.timeZone;
  const { today, departures, exceptions } = await todayFor(ctx, now);
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canBook = can(ctx, P.jobsBook) && can(ctx, P.jobsWrite);
  const canRefund = can(ctx, P.paymentsRefund) && can(ctx, CORE.paymentsWrite) && can(ctx, P.jobsWrite);
  const canSeeSchedule = can(ctx, CORE.schedulingRead);
  const red = exceptions.filter((e) => e.severity === 'red').length;

  const byDay = new Map<string, Departure[]>();
  for (const d of departures) byDay.set(d.date, [...(byDay.get(d.date) ?? []), d]);
  const todayCount = byDay.get(today)?.length ?? 0;

  const action = (e: TodayException) => {
    const jobHref = e.jobId ? `${basePath}/jobs/${e.jobId}` : null;
    switch (e.action.type) {
      case 'open_job':
        return jobHref ? (
          <Link href={`${jobHref}${e.action.anchor ? `#${e.action.anchor}` : ''}`} className={buttonClass({ variant: 'primary', size: 'sm' })}>
            {e.action.label}
          </Link>
        ) : null;
      case 'book_or_refund': {
        const { depositPaymentId, depositCents } = e.action;
        return (
          <>
            {canBook && e.jobId ? (
              <ConfirmButton
                action={bookJobAction.bind(null, slug, mode, e.jobId, false)}
                variant="primary"
                confirmTitle="Try to book this move again?"
                confirmBody="Reserves the trucks for its days. If a day is still full, nothing changes and you are told why: then change the date on the work request (or add a truck), or refund the deposit."
                confirmLabel="Book now"
              >
                Rebook
              </ConfirmButton>
            ) : null}
            {canRefund && depositPaymentId ? (
              <DialogButton label="Refund deposit" title={`Refund the deposit to ${e.customerName ?? 'the customer'}?`} variant="danger" testId={`refund-${e.jobId}`}>
                <ActionForm action={refundPaymentAction.bind(null, slug, mode, depositPaymentId)} submitLabel="Refund" submitVariant="danger">
                  <p className="text-sm text-zinc-700">Sends the money back to the card it came from. It cannot be undone. The work request stays open; mark it lost or cancelled afterwards if the customer is not moving with us.</p>
                  <Field label={`Amount ($, up to ${formatMoney(depositCents)})`} htmlFor={`today-rf-${e.jobId}`}>
                    <input id={`today-rf-${e.jobId}`} name="amount" inputMode="decimal" required defaultValue={(depositCents / 100).toFixed(2)} className={inputClass} />
                  </Field>
                  <Field label="Reason" htmlFor={`today-rf-reason-${e.jobId}`}>
                    <input id={`today-rf-reason-${e.jobId}`} name="reason" required minLength={3} maxLength={300} className={inputClass} placeholder="e.g. Date sold out, customer chose a refund" />
                  </Field>
                </ActionForm>
              </DialogButton>
            ) : canRefund && jobHref ? (
              // Paid another way (cash, check, a card payment recorded by hand): refund it from the work request.
              <Link href={`${jobHref}#payments`} className={buttonClass({ variant: 'danger', size: 'sm' })} data-testid={`refund-${e.jobId}`}>
                Refund deposit
              </Link>
            ) : null}
            {jobHref ? (
              <Link href={`${jobHref}#job-days`} className={buttonClass({ variant: "ghost", size: "sm" })}>
                Change date
              </Link>
            ) : null}
          </>
        );
      }
      case 'open_email':
        return (
          <Link href={`${basePath}/emails/${e.action.emailId}`} className={buttonClass({ variant: 'primary', size: 'sm' })}>
            {e.action.label}
          </Link>
        );
      case 'email_estimate':
        return can(ctx, CORE.notificationsWrite) ? (
          <Link href={`${basePath}/email/estimate/${e.action.estimateId}`} className={buttonClass({ variant: 'primary', size: 'sm' })}>
            Email estimate
          </Link>
        ) : null;
      case 'verify_refund':
        return canRefund ? (
          <ConfirmButton action={verifyRefundAction.bind(null, slug, mode, e.action.paymentId)} variant="primary">
            Check with Authorize.net
          </ConfirmButton>
        ) : null;
      case 'retry_check':
        return (
          <ConfirmButton action={retryReconciliationAction.bind(null, slug, mode, e.action.day)} variant="primary">
            Retry now
          </ConfirmButton>
        );
      case 'open_payments':
        return can(ctx, P.paymentMethodsRead) ? (
          <Link href={`${basePath}/payment-methods#checks`} className={buttonClass({ variant: 'primary', size: 'sm' })}>
            {e.action.label}
          </Link>
        ) : null;
    }
  };

  return (
    <>
      <PageHeader
        title="Today"
        description={`${formatWeekday(today)}, ${today.slice(0, 4)} · ${todayCount === 0 ? 'no moves today' : `${todayCount} move${todayCount === 1 ? '' : 's'} today`} · ${exceptions.length === 0 ? 'nothing needs action' : `${exceptions.length} thing${exceptions.length === 1 ? '' : 's'} to do`}`}
      />
      <HomeTabs basePath={basePath} current="today" />
      <p data-testid="how-to-test-banner" className="mb-5 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900 print:hidden">
        Testing the new app? Read <Link href={`${basePath}/how-to-test`} className="font-medium underline">How to test</Link>: what to try, how to use test mode, and how to send feedback.
      </p>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section aria-labelledby="needs-action" className="min-w-0" data-testid="today-exceptions">
          <h2 id="needs-action" className="mb-3 flex items-center gap-2 text-base font-semibold text-zinc-900">
            Needs action
            {exceptions.length ? <Badge tone={red ? 'red' : 'amber'}>{exceptions.length}</Badge> : null}
          </h2>
          {exceptions.length === 0 ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50">
              <EmptyState title="All clear.">No unbooked deposits, missing hours, failed emails or payment checks.</EmptyState>
            </div>
          ) : (
            <ul className="space-y-3">
              {exceptions.map((e) => (
                <li
                  key={e.key}
                  data-testid="today-exception"
                  data-kind={e.kind}
                  className={cn('rounded-lg border border-l-4 bg-white p-4 shadow-xs', e.severity === 'red' ? 'border-zinc-200 border-l-red-600' : 'border-zinc-200 border-l-amber-500')}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <p className="text-base font-semibold text-zinc-900">
                      {e.title}
                      <span className="ml-2 align-middle text-xs font-medium tracking-wide text-zinc-500 uppercase">{KIND_LABEL[e.kind]}</span>
                    </p>
                    {e.when ? <span className="text-sm text-zinc-600 tabular-nums">{formatDay(e.when)}</span> : null}
                  </div>
                  {e.jobId ? (
                    <p className="mt-0.5 text-sm">
                      <Link href={`${basePath}/jobs/${e.jobId}`} className="font-medium text-sky-800 underline-offset-2 hover:underline">
                        {[e.customerName, e.jobNumber].filter(Boolean).join(' · ')}
                      </Link>
                    </p>
                  ) : null}
                  <p className="mt-1 text-sm text-zinc-700">{e.detail}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">{action(e)}</div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="departures" className="min-w-0 max-lg:order-first" data-testid="today-departures">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 id="departures" className="text-base font-semibold text-zinc-900">Next departures</h2>
            {canSeeSchedule ? (
              <Link href={`${basePath}/schedule?view=day&date=${today}`} className="text-sm font-medium text-sky-800 hover:underline">
                Calendar →
              </Link>
            ) : null}
          </div>
          {!canSeeSchedule ? (
            <p className="text-sm text-zinc-600">The calendar is not shared with your role.</p>
          ) : departures.length === 0 ? (
            <div className="rounded-lg border border-zinc-200 bg-white">
              <EmptyState title="No moves today or in the next three days." />
            </div>
          ) : (
            <div className="space-y-5">
              {[...byDay.entries()].map(([date, list]) => (
                <div key={date}>
                  <h3 className="mb-2 text-sm font-semibold text-zinc-700">{dayHeading(date, today)}</h3>
                  <ul className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-white">
                    {list.map((d) => (
                      <li key={d.dayId} className="flex gap-3 p-3 sm:p-4" data-testid="departure">
                        <div className="w-20 shrink-0">
                          <p className="text-base font-semibold whitespace-nowrap text-zinc-900 tabular-nums">{formatTime(d.startsAt, tz)}</p>
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <Link href={`${basePath}/jobs/${d.jobId}`} className="font-semibold text-zinc-900 hover:underline">
                              {d.customerName}
                            </Link>
                            <span className="text-xs text-zinc-500">{d.jobNumber}</span>
                          </p>
                          {d.arrivalWindow ? <p className="text-sm text-zinc-600">{`Crew arrives ${d.arrivalWindow}`}</p> : null}
                          {d.pickup ? (
                            <p className="text-sm text-zinc-700">
                              <span className="text-zinc-500">From </span>
                              {d.pickup}
                              {d.dropoff ? (
                                <>
                                  <span className="text-zinc-500"> to </span>
                                  {d.dropoff}
                                </>
                              ) : null}
                            </p>
                          ) : null}
                          <p className="flex flex-wrap items-center gap-1.5 text-sm">
                            {d.trucksNeeded === 0 ? (
                              <Badge tone="neutral">Labor only</Badge>
                            ) : d.missingTrucks > 0 ? (
                              <Badge tone="red">{`No truck${d.truckNames.length ? ` for ${d.missingTrucks}` : ''}`}</Badge>
                            ) : null}
                            {d.truckNames.map((t) => (
                              <Badge key={t} tone="blue">{t}</Badge>
                            ))}
                            <Badge tone="neutral">{`${d.crewSize} movers`}</Badge>
                          </p>
                          {d.phone ? (
                            <a href={telHref(d.phone)} className="inline-flex min-h-11 items-center text-sm font-medium text-sky-800 underline-offset-2 hover:underline sm:min-h-0">
                              {`Call ${formatPhone(d.phone)}`}
                            </a>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
