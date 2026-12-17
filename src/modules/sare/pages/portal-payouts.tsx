/** RESIDENT PORTAL › Payouts: what the payment service sent to the bank, matched with the payments in it. */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatMoney, formatNumber } from '@/ui/format';
import { Card, EmptyState, Field, inputClass, PageHeader, Stat, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { RowLink } from '@/ui/row-link';
import { P } from '../permissions';
import { livePaymentsOn, livePaymentSteps, rentProviderName } from '../portal/config';
import { checkPayoutsAction, markPayoutSeenAction, pretendPayoutAction, unmarkPayoutSeenAction } from '../portal/office-actions';
import { getPayout, lastCheck, listPayouts, notPaidOut, payoutsConnected } from '../portal/payouts';
import type { PayoutPlace } from '../portal/payout-rules';
import type { PayoutItemKind } from '../portal/schema';
import { pageOf } from '../services/leases';
import { today } from '../services/portfolio';
import { Fact, Facts, formatDay, hrefWith, PageLink } from './parts';
import { PortalTabs } from './portal-parts';

const PLACES: Record<PayoutPlace, { label: string; tone: 'green' | 'amber' | 'red' | 'neutral' }> = {
  on_the_way: { label: 'On its way', tone: 'neutral' }, check: { label: 'Look for it at the bank', tone: 'amber' }, late: { label: 'Not found at the bank yet', tone: 'red' },
  seen: { label: 'At the bank', tone: 'green' }, failed: { label: 'Failed', tone: 'red' },
};
const KINDS: Record<PayoutItemKind, string> = { payment: 'Payment', refund: 'Refund', return: 'Returned by the bank', fee: 'Stripe fee', other: 'Other' };

const PlaceBadge = ({ place }: { place: PayoutPlace }) => <Badge tone={PLACES[place].tone}>{PLACES[place].label}</Badge>;

/** Where real payments stand. Nothing here switches them on: that is done on the server, with the owner's approval. */
function LiveStatus({ ctx }: { ctx: BusinessContext }) {
  if (ctx.environment !== 'live') return null;
  const on = livePaymentsOn();
  return (
    <Card title={on ? 'Real payments are on' : 'Real payments are off'} description={on ? 'Residents can pay rent with real bank accounts and cards.' : 'No real money can be charged until every line below is done.'} tone={on ? 'emerald' : 'amber'}>
      <ul className="space-y-1 text-sm">
        {livePaymentSteps().map((step) => <li key={step.label} className="flex items-center gap-2"><Badge tone={step.done ? 'green' : 'neutral'}>{step.done ? 'Done' : 'To do'}</Badge> {step.label}</li>)}
      </ul>
    </Card>
  );
}

function Buttons({ ctx }: { ctx: BusinessContext }) {
  if (!can(ctx, P.billingWrite)) return null;
  const bind = [ctx.business.slug, ctx.environment] as const;
  if (payoutsConnected(ctx.environment)) return <ActionForm action={checkPayoutsAction.bind(null, ...bind)} submitLabel="Check Stripe now" submitVariant="secondary">{null}</ActionForm>;
  if (ctx.environment === 'sandbox' && rentProviderName('sandbox') === 'simulator') return <ActionForm action={pretendPayoutAction.bind(null, ...bind)} submitLabel="Make a pretend payout" submitVariant="secondary">{null}</ActionForm>;
  return null;
}

export async function PayoutsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/portal/payouts`;
  const page = pageOf(searchParams.page);
  const { list, waiting, checked } = await withScope(ctx, P.moneyRead, async (s) => ({ list: await listPayouts(s, page), waiting: await notPaidOut(s), checked: await lastCheck(s) }));
  const problems = list.rows.filter((r) => r.problems.length > 0 || r.place === 'late').length;
  const toFind = list.rows.filter((r) => r.place === 'check' || r.place === 'late');
  const late = waiting.filter((w) => w.late);
  return (
    <div className="space-y-4">
      <PageHeader title="Resident portal" description="Online payments reach the bank together, as one deposit a day less Stripe’s fees. Find each deposit on the bank statement and tick it off here." actions={<Buttons ctx={ctx} />} />
      <PortalTabs ctx={ctx} basePath={basePath} current="payouts" />
      <LiveStatus ctx={ctx} />
      {checked?.problem ? <Card title="The last check at Stripe failed" description={`${checked.at ? formatDateTime(checked.at) : ''}. Payouts below may be out of date.`} tone="amber"><p className="text-sm break-words">{checked.problem}</p></Card> : checked?.at ? <p className="text-sm text-zinc-600">Last checked at Stripe {formatDateTime(checked.at)}.</p> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="To find at the bank" value={formatMoney(toFind.reduce((sum, r) => sum + r.payout.amountCents, 0))} />
        <Stat label="Payouts with a question" value={formatNumber(problems)} />
        <Stat label="Cleared, not paid out yet" value={formatMoney(waiting.filter((w) => w.payment.status === 'succeeded').reduce((sum, w) => sum + w.payment.amountCents + w.payment.feeCents - w.payment.refundedCents, 0))} />
      </div>
      {late.length ? (
        <Card title="Cleared more than a week ago, but in no payout" description="Look these up at Stripe by their reference." tone="amber">
          <ul className="space-y-1 text-sm">{late.map(({ payment: p }) => <li key={p.id}><PageLink href={`${basePath}/portal/payments/${p.id}`}>{p.number}</PageLink> · {formatMoney(p.amountCents + p.feeCents)} · cleared {formatDateTime(p.settledAt ?? p.submittedAt)}</li>)}</ul>
        </Card>
      ) : null}
      <Card flush>
        {list.rows.length === 0 ? (
          <EmptyState title="No payouts yet" />
        ) : (
          <>
            <Table>
              <thead><tr><Th>Due at the bank</Th><Th>Status</Th><Th>Payments</Th><Th className="text-right">Fees</Th><Th className="text-right">Deposit</Th></tr></thead>
              <tbody>
                {list.rows.map((r) => (
                  <RowLink key={r.payout.id} href={`${here}/${r.payout.id}`} testId="payout-row">
                    <Td className="whitespace-nowrap"><PageLink href={`${here}/${r.payout.id}`}>{formatDay(r.payout.arrivesOn)}</PageLink></Td>
                    <Td><span className="flex flex-wrap gap-1"><PlaceBadge place={r.place} />{r.problems.length ? <Badge tone="red">{r.problems.length === 1 ? '1 question' : `${r.problems.length} questions`}</Badge> : null}</span></Td>
                    <Td className="tabular-nums">{r.items.filter((i) => i.kind === 'payment').length}</Td>
                    <Td className="text-right tabular-nums">{formatMoney(r.feesCents)}</Td>
                    <Td className="text-right tabular-nums">{formatMoney(r.payout.amountCents)}</Td>
                  </RowLink>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={50} total={list.total} hrefFor={(n) => hrefWith(here, searchParams, { page: String(n) })} />
          </>
        )}
      </Card>
    </div>
  );
}

export async function PayoutPage({ ctx, basePath, params }: PortalPageProps) {
  const { payout, items, problems, place, feesCents } = await withScope(ctx, P.moneyRead, (s) => getPayout(s, params.id));
  const bind = [ctx.business.slug, ctx.environment, payout.id] as const;
  const canMark = can(ctx, P.billingWrite) && place !== 'failed';
  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader title={`Payout of ${formatMoney(payout.amountCents)}`} description={<PageLink href={`${basePath}/portal/payouts`}>All payouts</PageLink>} actions={<PlaceBadge place={place} />} />
      {problems.length ? (
        <Card title="Look at this" tone="amber"><ul className="list-disc space-y-1 pl-5 text-sm">{problems.map((text) => <li key={text}>{text}</li>)}</ul></Card>
      ) : (
        <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Every line matches a payment in the portal, and they add up to the deposit.</p>
      )}
      <Card>
        <Facts>
          <Fact label="Deposit">{formatMoney(payout.amountCents)}</Fact>
          <Fact label="Fees taken">{formatMoney(feesCents)}</Fact>
          <Fact label="Sent">{formatDateTime(payout.sentAt)}</Fact>
          <Fact label="Due at the bank">{formatDay(payout.arrivesOn)}</Fact>
          <Fact label="Stripe’s reference"><span className="break-all">{payout.payoutRef}</span></Fact>
          <Fact label="On the bank statement">{payout.bankSeenOn ? `${formatMoney(payout.bankAmountCents ?? 0)} on ${formatDay(payout.bankSeenOn)}` : 'Not ticked off yet'}</Fact>
        </Facts>
      </Card>
      {canMark && !payout.bankSeenOn ? (
        <Card title="Found it on the bank statement?" description="Enter what the bank shows. If the amount differs, it is saved and flagged.">
          <ActionForm action={markPayoutSeenAction.bind(null, ...bind)} submitLabel="It is at the bank" className="flex flex-wrap items-end gap-3">
            <Field label="Day" htmlFor="po-day"><input id="po-day" name="day" type="date" required defaultValue={payout.arrivesOn < today() ? payout.arrivesOn : today()} max={today()} className={inputClass} /></Field>
            <Field label="Amount ($)" htmlFor="po-amount"><input id="po-amount" name="amount" required inputMode="decimal" defaultValue={(payout.amountCents / 100).toFixed(2)} className={inputClass} /></Field>
          </ActionForm>
        </Card>
      ) : null}
      {canMark && payout.bankSeenOn ? <ConfirmButton action={unmarkPayoutSeenAction.bind(null, ...bind)} variant="ghost">Undo the tick</ConfirmButton> : null}
      <Card title="What is in it" flush>
        {items.length === 0 ? (
          <EmptyState title="Stripe has not listed the payments in it" />
        ) : (
          <Table>
            <thead><tr><Th>What</Th><Th>Payment</Th><Th className="text-right">Amount</Th><Th className="text-right">Fee</Th><Th className="text-right">To the bank</Th></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} data-testid="payout-item">
                  <Td>{KINDS[i.kind]}{i.description && !i.payment ? <span className="text-zinc-500"> · {i.description}</span> : null}</Td>
                  <Td>{i.payment && i.paymentId ? <PageLink href={`${basePath}/portal/payments/${i.paymentId}`}>{i.payment.number}</PageLink> : '—'}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(i.grossCents)}</Td>
                  <Td className="text-right tabular-nums">{i.feeCents ? formatMoney(i.feeCents) : '—'}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(i.netCents)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
