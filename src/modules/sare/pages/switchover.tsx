/** Moving from AppFolio: the card on Billing (all leases, payments still reaching AppFolio) and the one on a lease. */
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { ActionForm } from '@/ui/action-form';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatMoney } from '@/ui/format';
import { Card, Field, Table, Td, Th, inputClass } from '@/ui/layout';
import { monthLabel, monthOf, nextMonth } from '../billing-rules';
import { settleLatePaymentAction, switchAllLeasesAction, switchBackAction, switchLeaseAction } from '../lease-actions';
import { P } from '../permissions';
import type { sareLeases } from '../schema';
import { today } from '../services/portfolio';
import type { switchoverStatus } from '../services/switchover';
import { runHere } from '../switchover';
import { PageLink, formatDay } from './parts';

type Status = Awaited<ReturnType<typeof switchoverStatus>>;
type Lease = typeof sareLeases.$inferSelect;

const canSwitch = (ctx: BusinessContext) => can(ctx, P.billingWrite) && can(ctx, P.recordsWrite) && can(ctx, P.moneyRead);

function MonthField({ id }: { id: string }) {
  return <Field label="First month billed here" htmlFor={id}><input id={id} name="month" type="month" required min={monthOf(today())} defaultValue={nextMonth(monthOf(today()))} className={inputClass} /></Field>;
}

/** Payments AppFolio took for a lease the console bills: a manager says what each was for. */
function LatePayments({ ctx, basePath, payments }: { ctx: BusinessContext; basePath: string; payments: Status['payments'] }) {
  if (payments.length === 0) return null;
  const bind = [ctx.business.slug, ctx.environment] as const;
  return (
    <Card title={`Paid in AppFolio after the switch (${payments.length})`} description="These residents paid in AppFolio although the console bills them now. Say what each payment was for. Until then, no late fee is charged on these leases." tone="amber" flush>
      <Table>
        <thead><tr><Th>Unit</Th><Th>Resident</Th><Th>Paid on</Th><Th className="text-right">Amount</Th>{can(ctx, P.billingWrite) ? <Th>What was it for?</Th> : null}</tr></thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id}>
              <Td><PageLink href={`${basePath}/leases/${p.leaseId}`}>{p.unitName}</PageLink></Td>
              <Td>{p.name ?? '—'}</Td>
              <Td className="whitespace-nowrap">{formatDay(p.day)}</Td>
              <Td className="text-right tabular-nums">{formatMoney(p.amountCents)}</Td>
              {can(ctx, P.billingWrite) ? (
                <Td>
                  <span className="flex flex-wrap gap-2">
                    <ConfirmButton action={settleLatePaymentAction.bind(null, ...bind, p.id, true)} confirmTitle="Use it for what is open here?" confirmBody={`${formatMoney(p.amountCents)} pays the oldest open charges on this lease. Anything left over waits as credit.`} confirmLabel="Use it here">Charges here</ConfirmButton>
                    <ConfirmButton action={settleLatePaymentAction.bind(null, ...bind, p.id, false)} confirmTitle="It paid an older AppFolio charge?" confirmBody="Nothing changes here. The next import marks that charge as paid." confirmLabel="Yes, an older charge" variant="ghost">An older AppFolio charge</ConfirmButton>
                  </span>
                </Td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

export function SwitchoverCard({ ctx, basePath, status }: { ctx: BusinessContext; basePath: string; status: Status }) {
  const { here, inAppFolio, payments } = status;
  return (
    <>
      <LatePayments ctx={ctx} basePath={basePath} payments={payments} />
      {inAppFolio > 0 ? (
        <Card title="Moving from AppFolio" description={`AppFolio still runs ${inAppFolio} lease${inAppFolio === 1 ? '' : 's'}; the console runs ${here}. A lease is billed by one of them, never both.`} tone="amber">
          <p className="max-w-prose text-sm text-zinc-600">
            When a lease is switched, the console charges it from the month you choose, and an import no longer brings in AppFolio’s charges for it from then on. Before you switch: import once more, turn off AppFolio’s automatic rent for that month, and check for rent already paid ahead there.
          </p>
          {canSwitch(ctx) ? (
            <ActionForm action={switchAllLeasesAction.bind(null, ctx.business.slug, ctx.environment)} submitLabel={`Switch all ${inAppFolio}`} submitVariant="secondary" className="mt-3 flex flex-wrap items-end gap-3" resetOnSuccess={false}>
              <MonthField id="sw-month" />
              <label className="flex h-9 items-center gap-2 text-sm"><input name="sure" type="checkbox" required className="size-4" /> AppFolio will not charge rent for that month</label>
            </ActionForm>
          ) : null}
        </Card>
      ) : null}
    </>
  );
}

/** On a lease that came from AppFolio and has not ended: who runs it, and the switch. */
export function LeaseSwitchCard({ ctx, lease }: { ctx: BusinessContext; lease: Lease }) {
  if (lease.afKey === null || lease.status === 'past') return null;
  const bind = [ctx.business.slug, ctx.environment, lease.id] as const;
  if (runHere(lease)) {
    return (
      <Card title="Run in the console" description={`Billed here from ${monthLabel(lease.billedHereFrom!)}. AppFolio’s imports no longer change this lease.`}>
        {canSwitch(ctx) ? <ConfirmButton action={switchBackAction.bind(null, ...bind)} confirmTitle="Give this lease back to AppFolio?" confirmBody="AppFolio bills it again, and the next import replaces its dates, rent and people with AppFolio’s. Not possible once something was charged or paid here." confirmLabel="Give it back" variant="ghost">Give it back to AppFolio</ConfirmButton> : null}
      </Card>
    );
  }
  return (
    <Card title="Still run in AppFolio" description="Its dates, rent, people and charges come from AppFolio, and each import replaces them. Switch it to change and bill it here." tone="amber">
      {canSwitch(ctx) ? (
        <ActionForm action={switchLeaseAction.bind(null, ...bind)} submitLabel="Switch to the console" submitVariant="secondary" className="flex flex-wrap items-end gap-3" resetOnSuccess={false}>
          <MonthField id="sl-month" />
          <label className="flex h-9 items-center gap-2 text-sm"><input name="sure" type="checkbox" required className="size-4" /> AppFolio will not charge it for that month</label>
        </ActionForm>
      ) : null}
    </Card>
  );
}
