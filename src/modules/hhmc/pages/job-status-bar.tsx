/**
 * The top of a work request (launch review): who, when, three status pills (Payment, Booking,
 * Customer notified) and the one next thing to do, with its button. "Create invoice" lives here
 * once the move is booked, so it is never hidden down the page.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatPhone, formatWeekday, telHref } from '@/ui/format';
import type { ActionResult } from '@/ui/action-form';
import type { JobStatus, Pill } from '../services/job-status';

const PILL_TONES: Record<Pill['tone'], string> = {
  green: 'bg-emerald-100 text-emerald-900 ring-emerald-300',
  amber: 'bg-amber-100 text-amber-950 ring-amber-300',
  red: 'bg-red-100 text-red-900 ring-red-300',
  blue: 'bg-sky-100 text-sky-900 ring-sky-300',
  neutral: 'bg-zinc-100 text-zinc-800 ring-zinc-300',
};
const DOT: Record<Pill['tone'], string> = { green: 'bg-emerald-600', amber: 'bg-amber-500', red: 'bg-red-600', blue: 'bg-sky-600', neutral: 'bg-zinc-400' };

function StatusPill({ name, pill, testId }: { name: string; pill: Pill; testId: string }) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <dt className="text-xs font-medium tracking-wide text-zinc-500 uppercase">{name}</dt>
      <dd className="mt-1">
        <span className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-sm leading-tight font-semibold ring-1 ring-inset', PILL_TONES[pill.tone])}>
          <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DOT[pill.tone])} />
          <span>{pill.label}</span>
        </span>
        {pill.detail ? <span className="mt-1 block text-xs text-zinc-600">{pill.detail}</span> : null}
      </dd>
    </div>
  );
}

export function JobStatusBar({
  status,
  stageBadge,
  customer,
  phone,
  moveDate,
  arrivalWindow,
  basePath,
  jobId,
  invoice,
  canInvoiceNow,
  book,
}: {
  status: JobStatus;
  stageBadge: ReactNode;
  customer: string;
  phone: string | null;
  moveDate: string | null;
  arrivalWindow: string | null;
  basePath: string;
  jobId: string;
  invoice: { id: string; number: string } | null;
  canInvoiceNow: boolean;
  book: (() => Promise<ActionResult>) | null;
}) {
  const { next } = status;
  const anchor = (href: string, label: string, primary = true) => (
    <a href={href} className={buttonClass({ variant: primary ? 'primary' : 'secondary', size: 'md' })}>
      {label}
    </a>
  );
  const button = (() => {
    switch (next.kind) {
      case 'quote':
        return anchor('#quote', 'Go to the quote ↓');
      case 'email_estimate':
        return anchor('#estimates', 'Go to the estimate ↓');
      case 'record_deposit':
        return anchor('#estimates', 'Record a payment ↓', false);
      case 'add_day':
        return anchor('#job-days', 'Add the move day ↓');
      case 'book':
        return (
          <>
            {book ? (
              <ConfirmButton action={book} variant="primary" size="md" confirmTitle="Book this move?" confirmBody="Reserves the trucks and crew for each day. If a day is full, nothing changes and you are told why." confirmLabel="Book">
                Book this move
              </ConfirmButton>
            ) : null}
            {anchor('#payments', 'Refund instead ↓', false)}
          </>
        );
      case 'truck':
        return anchor('#reschedule', 'Reschedule ↓');
      case 'invite':
        return anchor('#calendar-invites', 'Send the update ↓');
      case 'email_booking':
        return (
          <Link href={`${basePath}/email/booking/${jobId}`} className={buttonClass({ variant: 'primary', size: 'md' })}>
            Preview booking email
          </Link>
        );
      case 'hours':
        return anchor('#hours', 'Enter hours ↓');
      case 'open_invoice':
        return invoice ? (
          <Link href={`${basePath}/invoices/${invoice.id}`} className={buttonClass({ variant: 'primary', size: 'md' })}>
            {`Go to ${invoice.number}`}
          </Link>
        ) : null;
      default:
        return null;
    }
  })();

  return (
    <section aria-label="Status" data-testid="job-status" className="mb-5 overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-xs">
      <dl className="grid gap-x-6 gap-y-4 p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_repeat(3,minmax(0,1.1fr))]">
        <div className="min-w-0">
          <dt className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Customer</dt>
          <dd className="mt-1">
            <span className="block truncate text-base font-semibold text-zinc-900">{customer}</span>
            {phone ? (
              <a href={telHref(phone)} className="inline-flex min-h-11 items-center text-sm font-medium text-sky-800 hover:underline sm:min-h-0">
                {formatPhone(phone)}
              </a>
            ) : null}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Move date</dt>
          <dd className="mt-1">
            <span className="block text-base font-semibold text-zinc-900">{moveDate ? `${formatWeekday(moveDate)}, ${moveDate.slice(0, 4)}` : 'Not set'}</span>
            {arrivalWindow ? <span className="text-sm text-zinc-600">{`Arrival ${arrivalWindow}`}</span> : null}
            <span className="mt-1 block">{stageBadge}</span>
          </dd>
        </div>
        <StatusPill name="Payment" pill={status.payment} testId="pill-payment" />
        <StatusPill name="Booking" pill={status.booking} testId="pill-booking" />
        <StatusPill name="Customer notified" pill={status.notified} testId="pill-notified" />
      </dl>
      <div className="flex flex-wrap items-center gap-3 border-t border-zinc-200 bg-zinc-50 px-4 py-3">
        <span className="inline-flex items-center gap-2">
          <span className="text-xs font-semibold tracking-wide text-zinc-600 uppercase">Next</span>
        </span>
        <p className="min-w-0 flex-1 basis-64 text-sm font-medium text-zinc-900" data-testid="next-action">{next.text}</p>
        <div className="flex flex-wrap items-center gap-2">
          {button}
          {canInvoiceNow ? (
            <a href="#create-invoice" className={buttonClass({ variant: next.kind === 'create_invoice' ? 'primary' : 'secondary', size: 'md' })} data-testid="header-create-invoice">
              Create invoice ↓
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
