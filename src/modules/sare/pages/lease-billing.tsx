/** On a lease: add a charge or credit, recurring charges, and voiding a line posted here. */
import type { BusinessContext } from '@/core/tenancy/context';
import { ActionForm } from '@/ui/action-form';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatMoney } from '@/ui/format';
import { Card, Field, inputClass } from '@/ui/layout';
import { addLeaseChargeAction, addRecurringChargeAction, endRecurringChargeAction, voidLedgerLineAction } from '../actions';
import { monthLabel, monthOf, nextMonth } from '../billing-rules';
import type { sareLedgerEntries, sareRecurringCharges } from '../schema';
import { CHARGE_ACCOUNTS } from '../services/billing-adjustments';
import { today } from '../services/portfolio';
import { Select } from './parts';

type Recurring = typeof sareRecurringCharges.$inferSelect;
type Line = typeof sareLedgerEntries.$inferSelect;

/** Only a charge posted in the console, with nothing paid against it, can be voided. */
export function VoidLineButton({ ctx, line }: { ctx: BusinessContext; line: Line }) {
  if (!line.billingKey || line.kind !== 'charge' || (line.paidCents ?? 0) !== 0) return null;
  return (
    <ConfirmButton action={voidLedgerLineAction.bind(null, ctx.business.slug, ctx.environment, line.id)} confirmTitle="Void this line?" confirmBody="It comes off the ledger and the balance. The activity log keeps a record." confirmLabel="Void" variant="ghost" size="sm">
      Void
    </ConfirmButton>
  );
}

function CreditBox({ id }: { id: string }) {
  return (
    <label htmlFor={id} className="flex h-9 items-center gap-2 text-sm">
      <input id={id} name="credit" type="checkbox" className="size-4" /> Credit
    </label>
  );
}

export function LeaseBillingCard({ ctx, leaseId, here, recurring, canBill }: { ctx: BusinessContext; leaseId: string; here: boolean; recurring: Recurring[]; canBill: boolean }) {
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const from = nextMonth(monthOf(today()));
  return (
    <Card title="Billing" description={here ? 'One-off charges and credits go straight on the ledger, charged to the resident who holds the rent. Recurring charges are added with the rent on the 1st.' : 'AppFolio still bills this lease. Recurring charges you set up here start once it is switched to the console.'}>
      <h3 className="text-sm font-medium text-zinc-900">Recurring charges</h3>
      {recurring.length === 0 ? (
        <p className="mt-1 text-sm text-zinc-500">None. Rent is billed from the lease itself.</p>
      ) : (
        <ul className="mt-1 divide-y divide-zinc-100 text-sm">
          {recurring.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2">
              <span>{r.description} <span className="text-zinc-500">· {r.account} · {monthLabel(r.fromMonth)} – {r.toMonth ? monthLabel(r.toMonth) : 'end of lease'}</span></span>
              <span className="flex items-center gap-3">
                <span className="tabular-nums">{formatMoney(r.amountCents)} a month</span>
                {canBill ? <ConfirmButton action={endRecurringChargeAction.bind(null, slug, mode, r.id)} confirmTitle="Stop this recurring charge?" confirmBody="Charges already posted stay on the ledger." confirmLabel="Stop" variant="ghost" size="sm">Stop</ConfirmButton> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canBill ? (
        <>
          <ActionForm action={addRecurringChargeAction.bind(null, slug, mode, leaseId)} submitLabel="Add recurring charge" submitVariant="secondary" className="mt-3 grid grid-cols-1 items-end gap-2 sm:grid-cols-2 xl:grid-cols-[9rem_minmax(0,1fr)_8rem_9rem_9rem_auto_auto]">
            <Field label="Account" htmlFor="rc-account"><input id="rc-account" name="account" required maxLength={100} placeholder="Parking" className={inputClass} /></Field>
            <Field label="What for" htmlFor="rc-description"><input id="rc-description" name="description" required maxLength={200} placeholder="Parking space" className={inputClass} /></Field>
            <Field label="Each month ($)" htmlFor="rc-amount"><input id="rc-amount" name="amount" required inputMode="decimal" placeholder="75.00" className={inputClass} /></Field>
            <Field label="From" htmlFor="rc-from"><input id="rc-from" name="fromMonth" type="month" required defaultValue={from} className={inputClass} /></Field>
            <Field label="Until (optional)" htmlFor="rc-to"><input id="rc-to" name="toMonth" type="month" className={inputClass} /></Field>
            <CreditBox id="rc-credit" />
          </ActionForm>

          {here ? <h3 className="mt-5 text-sm font-medium text-zinc-900">Add a charge or credit</h3> : null}
          {here ? <ActionForm action={addLeaseChargeAction.bind(null, slug, mode, leaseId)} submitLabel="Add to ledger" className="mt-1 grid grid-cols-1 items-end gap-2 sm:grid-cols-2 xl:grid-cols-[13rem_minmax(0,1fr)_8rem_10rem_auto_auto]">
            <Field label="Account" htmlFor="lc-account">
              <Select id="lc-account" name="account" defaultValue="Cleaning">{CHARGE_ACCOUNTS.map((a) => <option key={a} value={a}>{a}</option>)}</Select>
            </Field>
            <Field label="What for" htmlFor="lc-description"><input id="lc-description" name="description" required maxLength={200} placeholder="Move-out cleaning fee" className={inputClass} /></Field>
            <Field label="Amount ($)" htmlFor="lc-amount"><input id="lc-amount" name="amount" required inputMode="decimal" placeholder="195.00" className={inputClass} /></Field>
            <Field label="Date" htmlFor="lc-day"><input id="lc-day" name="day" type="date" defaultValue={today()} className={inputClass} /></Field>
            <CreditBox id="lc-credit" />
          </ActionForm> : null}
        </>
      ) : null}
    </Card>
  );
}
