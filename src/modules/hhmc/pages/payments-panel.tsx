/**
 * Payments on a job or an invoice, for staff: what was paid (with the card fee on its own
 * line), what was refunded, a dispute if the bank opened one; and, for managers only, "Charge
 * remaining balance" on the saved card and "Refund".
 */
import Link from 'next/link';
import { randomUUID } from 'node:crypto';
import type { payments } from '@/core/db/schema/tenant';
import { can } from '@/core/rbac/permissions';
import { withScope } from '@/core/db/scope';
import type { BusinessContext } from '@/core/tenancy/context';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatMoney } from '@/ui/format';
import { Field, inputClass } from '@/ui/layout';
import { chargeBalanceAction, checkPendingPaymentAction, invoiceLinkAction, refundPaymentAction, verifyRefundAction } from '../actions';
import { CORE, P } from '../permissions';
import type { hhmcInvoices } from '../schema';
import { receiptWillBeEmailed } from '../services/automations';
import { balanceChargePreview, pendingRefundsFor } from '../services/card-payments';
import { PAYMENT_METHOD_LABELS } from '../services/manual-payment';
import { cardLabel } from '../services/saved-cards';
import { CopyLinkButton } from './copy-link';
import { Disclosure } from './disclosure';
import { Note } from './parts';

type Payment = typeof payments.$inferSelect;

function methodLabel(p: Payment): string {
  // A refused charge of a saved card may come back without the card's brand and last four.
  const card = p.cardLast4 ? ` · ${cardLabel(p)}` : '';
  if (p.provider === 'authorizenet') return `Card (Authorize.net)${card}`;
  if (p.provider === 'stripe') return `Card (Stripe, past payment)${card}`;
  if (p.provider === 'mock') return `Test card${card}`;
  return PAYMENT_METHOD_LABELS[p.method];
}

export async function PaymentList({ ctx, rows }: { ctx: BusinessContext; rows: Payment[] }) {
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const canRefund = can(ctx, P.paymentsRefund) && can(ctx, CORE.paymentsWrite) && can(ctx, P.jobsWrite);
  const canCheck = [P.paymentsCharge, CORE.paymentsWrite, P.jobsWrite, P.estimatesWrite, P.invoicesWrite].every((key) => can(ctx, key));
  if (rows.length === 0) return <p className="text-sm text-zinc-500">None yet.</p>;
  // Launch review #7: a refund whose answer was lost is "Pending verification" until checked.
  const pending = await pendingRefundsFor(ctx, rows.map((p) => p.id));
  return (
    <ul className="space-y-3 text-sm" data-testid="payments">
      {rows.map((p) => {
        const left = p.amountCents - p.refundedCents;
        const ok = p.status === 'succeeded';
        return (
          <li key={p.id} className="space-y-1 border-b border-zinc-100 pb-2 last:border-0 last:pb-0" data-testid="payment">
            <div className="flex justify-between gap-2">
              <span className="min-w-0">
                {`${methodLabel(p)} · ${formatDateTime(p.paidAt ?? p.createdAt)}`}
                <span className="block text-xs break-words text-zinc-500">{p.description}</span>
              </span>
              <span className={ok ? 'tabular-nums' : p.status === 'pending' ? 'text-amber-800 tabular-nums' : 'text-red-700 tabular-nums'}>{ok ? formatMoney(p.amountCents) : p.status === 'pending' ? 'Being checked' : 'Failed'}</span>
            </div>
            {ok && p.feeCents > 0 ? <p className="text-xs text-zinc-600 tabular-nums">{`${formatMoney(p.amountCents - p.feeCents)} credited + ${formatMoney(p.feeCents)} credit card fee`}</p> : null}
            {p.status === 'pending' ? (
              <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950" data-testid="payment-being-checked">
                <p>{`${formatMoney(p.amountCents)}: ${p.failureReason ?? 'Not settled yet.'} Do not charge the customer again until it is checked.`}</p>
                {canCheck ? (
                  <ConfirmButton action={checkPendingPaymentAction.bind(null, slug, mode, p.id)} variant="primary">
                    Check with Authorize.net
                  </ConfirmButton>
                ) : null}
              </div>
            ) : null}
            {p.status === 'failed' && p.failureReason ? <p className="text-xs text-red-700">{p.failureReason}</p> : null}
            {p.refundedCents > 0 ? <p className="text-xs tabular-nums"><Badge tone="amber">{left <= 0 ? 'Refunded' : 'Partly refunded'}</Badge>{` ${formatMoney(p.refundedCents)} refunded`}</p> : null}
            {pending.has(p.id) ? (
              <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950" data-testid="refund-pending">
                <p><Badge tone="amber">Pending verification</Badge>{` A refund of ${formatMoney(pending.get(p.id) ?? 0)} got no answer from Authorize.net. Do not refund again until it is checked.`}</p>
                {canRefund ? (
                  <ConfirmButton action={verifyRefundAction.bind(null, slug, mode, p.id)} variant="primary">
                    Check with Authorize.net
                  </ConfirmButton>
                ) : null}
              </div>
            ) : null}
            {p.disputeStatus ? <p className="text-xs"><Badge tone="red">Disputed</Badge>{` ${p.disputeStatus.replace(/_/g, ' ')}: answer it with the card company.`}</p> : null}
            {ok && canRefund && left > 0 && p.provider !== 'stripe' && !pending.has(p.id) ? (
              <Disclosure summary="Refund">
                <ActionForm action={refundPaymentAction.bind(null, slug, mode, p.id)} submitLabel={p.provider === 'manual' ? 'Record refund' : 'Refund'} submitVariant="danger">
                  <p className="text-xs text-zinc-600">
                    {p.provider === 'authorizenet'
                      ? `Sends the money back to ${cardLabel(p)} through Authorize.net. Before tonight's settlement only the whole payment can be cancelled (voided: the customer is never charged); after that, all or part is refunded. It cannot be undone.`
                      : p.provider === 'manual'
                        ? 'Records the refund only: give the money back the way it was paid (cash, check, Shopify).'
                        : 'Refunds the test payment.'}
                  </p>
                  {/* Stacked: this form sits in the narrow side column. */}
                  <div className="grid gap-3">
                    <Field label={`Amount ($, up to ${formatMoney(left)})`} htmlFor={`rf-amount-${p.id}`}>
                      <input id={`rf-amount-${p.id}`} name="amount" inputMode="decimal" required defaultValue={(left / 100).toFixed(2)} className={inputClass} />
                    </Field>
                    <Field label="Reason" htmlFor={`rf-reason-${p.id}`}>
                      <input id={`rf-reason-${p.id}`} name="reason" required minLength={3} maxLength={300} className={inputClass} placeholder="e.g. Move cancelled by customer" />
                    </Field>
                  </div>
                </ActionForm>
              </Disclosure>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * "Charge remaining balance" for an open invoice (managers only), with the amount in the confirm
 * dialog; and, after a declined charge, the reason and the payment-link fallback.
 */
export async function ChargeBalance({ ctx, invoice, payments: rows }: { ctx: BusinessContext; invoice: typeof hhmcInvoices.$inferSelect; payments: Payment[] | null }) {
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  if (invoice.status !== 'sent' && invoice.status !== 'partially_paid') return null;
  const { quote, error } = await balanceChargePreview(ctx, invoice.id);
  const mayCharge = can(ctx, P.paymentsCharge) && can(ctx, CORE.paymentsWrite) && can(ctx, P.invoicesWrite);
  // Promise a receipt only when one will actually be emailed (launch review #6).
  const receipt = mayCharge ? await withScope(ctx, P.invoicesRead, (s) => receiptWillBeEmailed(s)) : false;
  // The newest payment on this invoice failed: say why, and offer the link.
  const latest = (rows ?? []).filter((p) => p.subjectId === invoice.id)[0];
  const declined = latest && latest.status === 'failed' ? latest : null;
  if (!mayCharge && !declined) return null;
  return (
    <div className="space-y-2" data-testid="charge-balance">
      {declined ? (
        <Note tone="red" title={`The card was declined on ${formatDateTime(declined.createdAt)}`}>
          <p className="text-sm">{declined.failureReason ?? 'The card was declined.'} The invoice is still open.</p>
          {can(ctx, P.invoicesWrite) ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {can(ctx, CORE.notificationsWrite) ? (
                <Link href={`/console/${slug}/${mode}/app/email/invoice/${invoice.id}`} className="inline-flex h-11 items-center rounded-md bg-zinc-900 px-3 text-sm font-medium text-white hover:bg-zinc-700 sm:h-7 sm:px-2.5 sm:text-xs">
                  Email payment link…
                </Link>
              ) : null}
              <CopyLinkButton action={invoiceLinkAction.bind(null, slug, mode, invoice.id)} label="Copy payment link" />
            </div>
          ) : null}
        </Note>
      ) : null}
      {mayCharge && quote ? (
        <ConfirmButton
          action={chargeBalanceAction.bind(null, slug, mode, invoice.id, quote.totalCents, randomUUID())}
          variant="primary"
          confirmTitle={`Charge ${formatMoney(quote.totalCents)} to ${quote.card}?`}
          confirmBody={
            <dl className="space-y-1 tabular-nums">
              <div className="flex justify-between gap-3"><dt>{`Balance of ${invoice.invoiceNumber} (invoice less deposit and payments)`}</dt><dd>{formatMoney(quote.baseCents)}</dd></div>
              <div className="flex justify-between gap-3 border-t border-zinc-200 pt-1 font-semibold text-zinc-900"><dt>{`Charged to ${quote.card}`}</dt><dd>{formatMoney(quote.totalCents)}</dd></div>
              <p className="pt-1 text-xs">{`The customer is charged now${receipt ? ' and gets a receipt by email' : '. No receipt email goes out automatically (Settings): send one from Emails if they want it'}. If the card is declined, the invoice stays open and you can send the payment link.`}</p>
            </dl>
          }
          confirmLabel={`Charge ${formatMoney(quote.totalCents)}`}
        >
          Charge remaining balance
        </ConfirmButton>
      ) : null}
      {mayCharge && !quote ? <p className="text-xs text-zinc-600">{error ?? 'No card on file to charge. Send the payment link, or record a payment.'}</p> : null}
    </div>
  );
}
