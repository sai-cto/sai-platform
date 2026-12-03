/**
 * Data › Payment methods (managers only): each customer's card on file. The list shows only
 * the customer and "Visa •••• 4242". The rest (cardholder name, billing address, expiry, the
 * Authorize.net profile ids) appears when a manager presses "Show payment details", and each look is written to
 * the activity log with who and when. There is never a card number or security code to show:
 * the card itself is held by Authorize.net.
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { can } from '@/core/rbac/permissions';
import { Card, EmptyState, PageHeader } from '@/ui/layout';
import { revealCardAction } from '../actions';
import { listSavedCards } from '../services/saved-cards';
import { reconciliationsFor } from '../services/card-payments';
import { formatDateTime, formatMoney } from '@/ui/format';
import { RevealCard } from './reveal-card';

export async function PaymentMethodsPage({ ctx, basePath }: PortalPageProps) {
  const [cards, checks] = await Promise.all([listSavedCards(ctx), reconciliationsFor(ctx)]);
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
            Cards customers saved when they paid. The cards are held by Authorize.net; card numbers and security codes are never stored here.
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
      <h2 id="checks" className="mt-6 mb-2 scroll-mt-20 text-base font-semibold">Daily payment check</h2>
      <Card flush>
        {checks.length === 0 ? (
          <EmptyState title="No checks yet.">Every morning, yesterday&apos;s card payments are compared with what Authorize.net settled.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100 text-sm" data-testid="reconciliations">
            {checks.map((c) => (
              <li key={c.id} className="px-4 py-3">
                <p className="font-medium">{`${c.day} · ${c.status === 'ok' ? 'All matched' : c.status === 'failed' ? 'Could not run' : `${c.mismatches.length} to check`} · ${c.matchedCount} of ${c.settledCount} settled transactions matched${c.account === 'sandbox' ? ' (sandbox)' : ''}`}</p>
                {c.error ? <p className="text-xs text-red-700">{c.error}</p> : null}
                {c.mismatches.length ? (
                  <ul className="mt-1 space-y-1 text-xs text-zinc-700">
                    {c.mismatches.map((m, i) => (
                      <li key={i}>{`${m.kind.replace('_', ' ')} · ${m.invoiceNumber ?? ''} transaction ${m.transId ?? '—'} · ours ${m.oursCents === null ? '—' : formatMoney(m.oursCents)} · Authorize.net ${m.theirsCents === null ? '—' : formatMoney(m.theirsCents)}: ${m.note}`}</li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
