/**
 * Back from Stripe's card page. What happened is read from Stripe itself (never from the address
 * bar), recorded, and shown with the way back to the visit, the order or the customer.
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { buttonClass } from '@/ui/button';
import { formatMoney } from '@/ui/format';
import { PageHeader } from '@/ui/layout';
import { assertCanOpenVisit } from '../services/crew';
import { finishCardReturn } from '../services/payments';
import { Note } from './parts';

export async function CardReturnPage({ ctx, params, basePath, searchParams }: PortalPageProps) {
  const view = await finishCardReturn(ctx, params.id ?? '', { cancelled: searchParams.cancelled === '1', canOpenVisit: assertCanOpenVisit });
  const { attempt, result } = view;
  const back =
    attempt.purpose === 'payment' && attempt.appointmentId
      ? { href: `${basePath}/visits/${attempt.appointmentId}`, label: 'Back to the visit' }
      : attempt.orderId
        ? { href: `${basePath}/orders/${attempt.orderId}`, label: `Back to order ${view.orderNumber ?? ''}`.trim() }
        : { href: `${basePath}/customers/${attempt.customerId}`, label: 'Back to the customer' };
  const savingCard = attempt.purpose === 'save_card';
  return (
    <div className="mx-auto max-w-xl space-y-4" data-testid="card-return">
      <PageHeader title={savingCard ? 'Saving a card' : 'Card payment'} />
      {result.status === 'paid' ? (
        <Note tone="green" title={`Paid: ${formatMoney(result.totalCents)}`} testId="card-paid">
          <p>The card was charged{attempt.appointmentId && attempt.purpose === 'payment' ? ' and the visit is complete' : ''}. The receipt is in the outbox.</p>
        </Note>
      ) : savingCard && attempt.status === 'succeeded' ? (
        <Note tone="green" title="The card is saved" testId="card-saved">
          <p>It can now be charged for fees and later payments.</p>
        </Note>
      ) : result.status === 'failed' ? (
        <Note tone="red" title={savingCard ? 'No card was saved' : 'The card was not charged'} testId="card-failed">
          <p>{result.reason}</p>
        </Note>
      ) : result.status === 'redirect' ? (
        <Note tone="amber" title="Stripe’s page is still open" testId="card-still-open">
          <p>Nothing has been charged yet.</p>
          <a href={result.url} className={buttonClass({ variant: 'primary' })}>
            Go back to Stripe’s page
          </a>
        </Note>
      ) : (
        <Note tone="amber" title="Waiting for Stripe" testId="card-waiting">
          <p>Stripe has not confirmed it yet. Nothing is marked paid until it does; this is checked again in a few minutes. Do not charge the card again.</p>
        </Note>
      )}
      <Link href={back.href} className={buttonClass({ variant: 'secondary' })} data-testid="card-return-back">
        {back.label}
      </Link>
    </div>
  );
}
