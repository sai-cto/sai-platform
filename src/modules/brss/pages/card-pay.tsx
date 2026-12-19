/**
 * Taking a card payment: a saved card is charged at once; a new card is typed by the customer on
 * Stripe's own page (Checkout), so no card number ever reaches this server. Shared by the order
 * page (office) and the crew's visit screen. Test mode only, for now (payments/index.ts).
 */
import type { ReactNode } from 'react';
import type { ActionResult } from '@/ui/action-form';
import { ActionForm } from '@/ui/action-form';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatMoney } from '@/ui/format';
import { cn } from '@/ui/cn';
import { Field, inputClass } from '@/ui/layout';
import type { CardOptions, SavedCard } from '../services/payments';
import { AttemptKey } from './attempt-key';
import { Check, Note } from './parts';

type Action = (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;

export function cardLabel(card: Pick<SavedCard, 'brand' | 'last4' | 'expMonth' | 'expYear'>): string {
  const expiry = card.expMonth && card.expYear ? `, expires ${String(card.expMonth).padStart(2, '0')}/${String(card.expYear).slice(-2)}` : '';
  return `${card.brand} ending ${card.last4}${expiry}`;
}

/** Why card payments are not offered here (live mode, or no Stripe test key). */
export function CardsOff({ reason }: { reason: string }) {
  return (
    <Note tone="blue" title="Card payments: Test mode only" testId="card-payments-off">
      {reason}
    </Note>
  );
}

/** A card page that is open, or the last tries that did not go through. */
export function CardAttemptNotes({ options, cancelAction }: { options: CardOptions; cancelAction?: () => Promise<ActionResult> }) {
  return (
    <>
      {options.open ? (
        <Note tone="amber" title={options.open.status === 'waiting' ? 'A card payment is open on Stripe’s page' : 'A card charge is waiting for Stripe’s answer'} testId="card-open">
          <p>
            {formatMoney(options.open.amountCents)}, started {formatDateTime(options.open.createdAt)}. Nothing is marked paid until Stripe confirms it, and no other payment can be taken on this order meanwhile.
          </p>
          {cancelAction && options.open.status === 'waiting' ? (
            <ConfirmButton action={cancelAction} variant="secondary" size="sm" confirmTitle="Close the card page?" confirmBody="If the customer already paid there, the payment is recorded instead." confirmLabel="Close it">
              Customer left: close the card page
            </ConfirmButton>
          ) : null}
        </Note>
      ) : null}
      {options.recent.length > 0 && !options.open ? (
        <p className="text-xs text-zinc-500" data-testid="card-recent">
          Last card try: {options.recent[0].failureReason ?? 'not charged'} ({formatDateTime(options.recent[0].settledAt ?? options.recent[0].createdAt)}).
        </p>
      ) : null}
    </>
  );
}

export function CardPayForm({
  action,
  options,
  dueCents,
  submitLabel,
  extra,
  big = false,
}: {
  action: Action;
  options: Extract<CardOptions, { available: true }>;
  dueCents: number;
  submitLabel: string;
  /** Tip and discount fields. */
  extra?: ReactNode;
  big?: boolean;
}) {
  const hasCards = options.cards.length > 0;
  const radio = cn('flex min-h-11 items-center gap-2 rounded-md border border-zinc-200 px-3 text-sm has-[:checked]:border-zinc-900 has-[:checked]:bg-zinc-50', big ? 'py-2' : 'sm:min-h-9');
  return (
    <ActionForm action={action} submitLabel={submitLabel}>
      <AttemptKey />
      <fieldset className="space-y-2" data-testid="card-choice">
        <legend className="mb-1 text-sm font-medium text-zinc-800">Which card?</legend>
        {options.cards.map((card, i) => (
          <label key={card.id} className={radio}>
            <input type="radio" name="savedCardId" value={card.id} defaultChecked={i === 0} className="size-4" data-testid="saved-card" />
            <span>
              Saved card: <strong>{cardLabel(card)}</strong>
            </span>
          </label>
        ))}
        <label className={radio}>
          <input type="radio" name="savedCardId" value="" defaultChecked={!hasCards} className="size-4" data-testid="new-card" />
          <span>New card: the customer types it on Stripe’s secure page</span>
        </label>
      </fieldset>
      <Check name="saveCard" defaultChecked label="Save a new card for fees and later charges (the customer agrees)" testId="save-card" />
      {extra}
      <p className="text-xs text-zinc-500">
        Due now {formatMoney(dueCents)} plus any tip, less any discount. {options.provider === 'simulator' ? 'Simulator: pretend money, no Stripe account.' : options.live ? 'The card is really charged.' : 'Stripe test mode: use a test card such as 4242 4242 4242 4242; no real money moves.'}
      </p>
    </ActionForm>
  );
}

export function TipDiscountFields({ idPrefix, tipHelp, discountHelp, big }: { idPrefix: string; tipHelp?: string; discountHelp?: string; big?: boolean }) {
  const cls = cn(inputClass, big && 'h-12 text-base');
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Tip ($)" htmlFor={`${idPrefix}-tip`} help={tipHelp}>
        <input id={`${idPrefix}-tip`} name="tip" inputMode="decimal" className={cls} />
      </Field>
      <Field label="Discount ($)" htmlFor={`${idPrefix}-discount`} help={discountHelp}>
        <input id={`${idPrefix}-discount`} name="discount" inputMode="decimal" className={cls} />
      </Field>
    </div>
  );
}
