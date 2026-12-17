/** RESIDENT PORTAL › Online payments: every payment made in the portal, and one with its refund. */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDateTime, formatMoney, formatNumber } from '@/ui/format';
import { Card, EmptyState, Field, inputClass, PageHeader, Stat, Table, Td, Th } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { RowLink } from '@/ui/row-link';
import { P } from '../permissions';
import { pretendBankAnswerAction, refundPaymentAction } from '../portal/office-actions';
import { listOnlinePayments, officePayment, refundable } from '../portal/office-payments';
import type { RentPaymentStatus } from '../portal/schema';
import { pageOf } from '../services/leases';
import { Chips, Fact, Facts, hrefWith, PageLink, SearchBox } from './parts';
import { PaymentStatusBadge, paymentStatusLabel, PortalTabs } from './portal-parts';

const SHOWN: RentPaymentStatus[] = ['processing', 'succeeded', 'failed', 'returned', 'refunded'];

export async function PortalPaymentsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/portal/payments`;
  const page = pageOf(searchParams.page);
  const { rows, total, totals, autopays } = await withScope(ctx, P.moneyRead, (s) => listOnlinePayments(s, { status: searchParams.status, q: searchParams.q, page }));
  const of = (...statuses: RentPaymentStatus[]) => totals.filter((t) => statuses.includes(t.status));
  const sum = (key: 'cents' | 'monthCents' | 'n', ...statuses: RentPaymentStatus[]) => of(...statuses).reduce((a, t) => a + t[key], 0);
  const chip = (key: string, label: string, count?: number) => ({ key, label, count, href: hrefWith(here, searchParams, { status: key === 'all' ? undefined : key, page: undefined }) });
  return (
    <div className="space-y-4">
      <PageHeader title="Resident portal" description="Payments residents made online. Each one is also on its lease’s ledger once it clears." />
      <PortalTabs ctx={ctx} basePath={basePath} current="payments" />
      {ctx.environment === 'sandbox' ? <p role="note" className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">Test mode: these are pretend payments. Open one that is processing to play the bank’s part.</p> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Paid this month" value={formatMoney(sum('monthCents', 'succeeded'))} />
        <Stat label="On its way" value={formatMoney(sum('cents', 'created', 'processing'))} />
        <Stat label="Failed or returned" value={formatNumber(sum('n', 'failed', 'returned'))} />
        <Stat label="On autopay" value={formatNumber(autopays)} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Chips current={SHOWN.find((x) => x === searchParams.status) ?? 'all'} items={[chip('all', 'All', sum('n', 'created', ...SHOWN)), ...SHOWN.map((x) => chip(x, paymentStatusLabel(x), x === 'processing' ? sum('n', 'created', 'processing') : sum('n', x)))]} />
        <SearchBox action={here} q={searchParams.q} placeholder="Name, unit or number" hidden={{ status: searchParams.status }} />
      </div>
      <Card flush>
        {rows.length === 0 ? (
          <EmptyState title="No payments here" />
        ) : (
          <>
            <Table>
              <thead><tr><Th>Number</Th><Th>Resident</Th><Th>Unit</Th><Th>Paid from</Th><Th>When</Th><Th>Status</Th><Th className="text-right">Amount</Th><Th className="text-right">Fee</Th></tr></thead>
              <tbody>
                {rows.map(({ payment: p, unitName, firstName, lastName }) => (
                  <RowLink key={p.id} href={`${here}/${p.id}`}>
                    <Td className="whitespace-nowrap"><PageLink href={`${here}/${p.id}`}>{p.number}</PageLink></Td>
                    <Td>{firstName} {lastName}</Td>
                    <Td>{unitName}</Td>
                    <Td>{p.methodLabel}{p.source === 'autopay' ? <span className="ml-2"><Badge>Autopay</Badge></span> : null}</Td>
                    <Td className="whitespace-nowrap">{formatDateTime(p.submittedAt)}</Td>
                    <Td><PaymentStatusBadge status={p.status} /></Td>
                    <Td className="text-right tabular-nums">{formatMoney(p.amountCents)}{p.refundedCents > 0 && p.status !== 'refunded' ? <span className="block text-xs text-zinc-500">{formatMoney(p.refundedCents)} refunded</span> : null}</Td>
                    <Td className="text-right tabular-nums">{p.feeCents ? formatMoney(p.feeCents) : '—'}</Td>
                  </RowLink>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={50} total={total} hrefFor={(n) => hrefWith(here, searchParams, { page: String(n) })} />
          </>
        )}
      </Card>
    </div>
  );
}

export async function PortalPaymentPage({ ctx, basePath, params }: PortalPageProps) {
  const { payment: p, unitName, person } = await withScope(ctx, P.moneyRead, (s) => officePayment(s, params.id));
  const most = can(ctx, P.billingWrite) ? refundable(p) : 0;
  const bind = [ctx.business.slug, ctx.environment, p.id] as const;
  const plays = ctx.environment === 'sandbox' && p.provider === 'simulator' && p.methodKind === 'bank' && can(ctx, P.billingWrite);
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title={`Payment ${p.number}`} description={<><PageLink href={`${basePath}/people/${p.personId}`}>{person}</PageLink> · <PageLink href={`${basePath}/leases/${p.leaseId}`}>Lease for {unitName}</PageLink> · <PageLink href={`${basePath}/portal/payments`}>All payments</PageLink></>} actions={<PaymentStatusBadge status={p.status} />} />
      <Card>
        <Facts>
          <Fact label="To the balance">{formatMoney(p.amountCents)}</Fact>
          <Fact label="Card fee">{p.feeCents ? formatMoney(p.feeCents) : 'None'}</Fact>
          <Fact label="Charged in total">{formatMoney(p.amountCents + p.feeCents)}</Fact>
          <Fact label="Refunded">{p.refundedCents ? formatMoney(p.refundedCents) : 'Nothing'}</Fact>
          <Fact label="Paid from">{p.methodLabel}{p.source === 'autopay' ? ' (autopay)' : ''}</Fact>
          <Fact label="Started">{formatDateTime(p.submittedAt)}</Fact>
          <Fact label="Finished">{p.settledAt ? formatDateTime(p.settledAt) : 'Not yet'}</Fact>
          <Fact label="Processor’s reference"><span className="break-all">{p.providerRef ?? '—'}</span></Fact>
          {p.failureReason ? <Fact label="Why it failed">{p.failureReason}</Fact> : null}
        </Facts>
      </Card>
      {plays && (p.status === 'processing' || p.status === 'succeeded') ? (
        <Card title="Play the bank’s part" description="Test mode only. A real bank takes about four business days to answer.">
          <div className="flex flex-wrap gap-2">
            {p.status === 'processing' ? <ConfirmButton action={pretendBankAnswerAction.bind(null, ...bind, 'clear')}>The payment clears</ConfirmButton> : null}
            <ConfirmButton action={pretendBankAnswerAction.bind(null, ...bind, 'return')}>The bank returns it</ConfirmButton>
          </div>
        </Card>
      ) : null}
      {most > 0 ? (
        <Card title="Refund" description={`Up to ${formatMoney(most)}. It goes back to the same account or card, and the amount is due again on the ledger.${p.feeCents ? ' The card fee goes back only with a full refund.' : ''}`}>
          <ActionForm action={refundPaymentAction.bind(null, ...bind)} submitLabel="Refund" submitVariant="danger" className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
            <Field label="Amount ($)" htmlFor="rf-amount"><input id="rf-amount" name="amount" required inputMode="decimal" defaultValue={(most / 100).toFixed(2)} className={inputClass} /></Field>
            <Field label="Why (the resident sees this)" htmlFor="rf-reason"><input id="rf-reason" name="reason" required minLength={3} maxLength={200} className={inputClass} /></Field>
          </ActionForm>
        </Card>
      ) : null}
    </div>
  );
}
