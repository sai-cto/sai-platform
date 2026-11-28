/**
 * Data › Payment methods (managers only): each customer's card on file. The list shows only
 * the customer and "Visa •••• 4242". The rest (cardholder name, billing address, expiry, the
 * Stripe ids) appears when a manager presses "Show payment details", and each look is written to
 * the activity log with who and when. There is never a card number or security code to show:
 * the card itself is held by Stripe.
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { formatDateTime } from '@/ui/format';
import { Card, EmptyState, PageHeader } from '@/ui/layout';
import { revealCardAction } from '../actions';
import { listSavedCards } from '../services/saved-cards';
import { RevealCard } from './reveal-card';

export async function PaymentMethodsPage({ ctx, basePath }: PortalPageProps) {
  const cards = await listSavedCards(ctx);
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const dataHref = `/console/${slug}/${mode}/data`;
  return (
    <>
      <PageHeader
        title="Payment methods"
        description={
          <>
            {can(ctx, 'business.data.read') ? <><Link href={dataHref} className="hover:underline">← All data</Link>{' · '}</> : null}
            Cards customers saved when they paid. The cards are held by Stripe; card numbers and security codes are never stored here.
          </>
        }
      />
      <Card flush>
        {cards.length === 0 ? (
          <EmptyState title="No cards on file yet.">A card is saved when a customer pays their deposit or an invoice by card.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100" data-testid="payment-methods">
            {cards.map((card) => (
              <li key={card.id} className="space-y-2 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`${basePath}/contacts/${card.customerId}`} className="font-medium text-zinc-900 hover:underline">{card.customer}</Link>
                    <span className="block text-zinc-700">{card.label}</span>
                    <span className="block text-xs text-zinc-500">{`Saved ${formatDateTime(card.savedAt)}${card.isDefault ? ' · used for "Charge remaining balance"' : ''}`}</span>
                  </div>
                  <RevealCard action={revealCardAction.bind(null, slug, mode, card.id)} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="mt-3 text-xs text-zinc-500">Every time someone shows a card&apos;s details, the activity log records who did and when.</p>
    </>
  );
}
