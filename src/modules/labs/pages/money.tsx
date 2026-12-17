/**
 * MONEY: recurring revenue by service line, what our SAI-held accounts cost, margin per client,
 * and the invoice register. Invoices are records of what we billed: nothing here charges a card
 * or sends an email.
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { buttonClass } from '@/ui/button';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatMoney, formatMoneyShort, formatMonth } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import { Pagination } from '@/ui/pagination';
import { draftInvoicesAction, markSentAction, recordPaymentAction, voidInvoiceAction } from '../actions';
import { P } from '../permissions';
import { ENGAGEMENT_KINDS, SERVICE_LINES, isOverdue, labelOf, owedCents, periodLabel } from '../rules';
import { todayFor } from '../services/common';
import { getInvoice, invoicesToDraft, listInvoices, moneySummary } from '../services/money';
import { BackLink, Chips, Fact, Facts, InvoiceBadge, LineTags, Mono, NumberCard, NumberRow, PageLink, formatDay, hrefWith, perMonth } from './parts';

export async function MoneyPage({ ctx, basePath }: PortalPageProps) {
  const today = todayFor(ctx);
  const { m, toDraft } = await withScope(ctx, P.moneyRead, async (s) => ({ m: await moneySummary(s, today), toDraft: await invoicesToDraft(s, today) }));
  const canWrite = can(ctx, P.moneyWrite);
  const maxMonth = Math.max(...m.collectedByMonth.map((b) => b.value), 1);
  const lineTotal = Math.max(m.mrrCents, 1);
  const LINE_BARS = { website: 'bg-sky-600', consulting: 'bg-violet-600', software: 'bg-amber-500' } as const;

  return (
    <>
      <PageHeader
        title="Money"
        description="Recurring revenue, what it costs us to run, and who owes us. Invoices are recorded here; send and collect them in the usual billing tool."
        actions={<Link href={`${basePath}/money/invoices`} className={buttonClass({ variant: 'secondary' })}>Invoices</Link>}
      />
      <NumberRow>
        <NumberCard label="Recurring revenue" value={perMonth(m.mrrCents)} hint={`${formatMoneyShort(m.arrCents)} a year`} testId="mrr" />
        <NumberCard label="Margin after costs" value={perMonth(m.marginCents)} hint={`${perMonth(m.costCents)} for accounts we pay`} tone={m.marginCents < 0 ? 'red' : undefined} />
        <NumberCard label="Owed to us" value={formatMoney(m.owedCents)} hint={m.overdue ? `${m.overdue} overdue · ${formatMoney(m.overdueCents)}` : 'Nothing overdue'} tone={m.overdue ? 'red' : undefined} href={`${basePath}/money/invoices?show=${m.overdue ? 'overdue' : 'sent'}`} />
        <NumberCard label="Collected, last 30 days" value={formatMoney(m.collected30)} hint={`${formatMoney(m.bookedThisYear)} in builds and packages this year`} />
      </NumberRow>

      {toDraft.length ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950" data-testid="money-to-draft">
          <span><strong>{`${toDraft.length} plan${toDraft.length === 1 ? '' : 's'}`}</strong>{` not invoiced for ${periodLabel(today.slice(0, 7))}: ${toDraft.slice(0, 4).map((t) => t.clientName).join(', ')}${toDraft.length > 4 ? '…' : ''}`}</span>
          {canWrite ? <ConfirmButton action={draftInvoicesAction.bind(null, ctx.business.slug, ctx.environment)} variant="primary">Draft them</ConfirmButton> : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="By service line" description={m.proposedMrr ? `${perMonth(m.proposedMrr)} more is proposed.` : undefined} tone="emerald">
          <div className="mb-3 flex h-3 overflow-hidden rounded-full bg-zinc-100" aria-hidden>
            {SERVICE_LINES.map((l) => <span key={l.key} className={LINE_BARS[l.key]} style={{ width: `${(m.byLine[l.key] / lineTotal) * 100}%` }} />)}
          </div>
          <ul className="space-y-1.5 text-sm">
            {SERVICE_LINES.map((l) => (
              <li key={l.key} className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2"><span aria-hidden className={`size-2.5 rounded-sm ${LINE_BARS[l.key]}`} />{l.label}</span>
                <span className="tabular-nums">{perMonth(m.byLine[l.key])}</span>
              </li>
            ))}
          </ul>
          <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-zinc-100 pt-3 text-xs text-zinc-600">
            {ENGAGEMENT_KINDS.filter((k) => k.recurring).map((k) => <li key={k.key} className="flex justify-between gap-2"><span>{k.label}</span><span className="tabular-nums">{m.kinds[k.key]}</span></li>)}
          </ul>
        </Card>

        <Card className="lg:col-span-2" title="Collected per month" description="Paid invoices, by the day they were paid. Last 12 months." tone="emerald">
          <div className="flex h-36 items-end gap-1.5" role="img" aria-label={m.collectedByMonth.map((b) => `${formatMonth(b.bucket, 'short')}: ${formatMoney(b.value)}`).join('; ')}>
            {m.collectedByMonth.map((b) => (
              <div key={b.bucket} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${formatMonth(b.bucket)}: ${formatMoney(b.value)}`}>
                <span className="block rounded-t bg-emerald-600" style={{ height: `${Math.max((b.value / maxMonth) * 100, b.value ? 2 : 0)}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-1.5 text-[10px] text-zinc-600">
            {m.collectedByMonth.map((b) => <span key={b.bucket} className="min-w-0 flex-1 truncate text-center">{formatMonth(b.bucket, 'short').slice(0, 3)}</span>)}
          </div>
        </Card>
      </div>

      <Card className="mt-4" title="Margin per client" description="Recurring revenue minus what the accounts we hold for them cost us each month. Lowest margin first." tone="neutral" flush>
        {m.perClient.length ? (
          <Table>
            <thead><tr><Th>Client</Th><Th>Lines</Th><Th className="text-right">Revenue</Th><Th className="text-right">Costs</Th><Th className="text-right">Margin</Th><Th className="text-right">Owed</Th></tr></thead>
            <tbody>
              {m.perClient.map((c) => (
                <tr key={c.id} data-testid="margin-row">
                  <Td><PageLink href={`${basePath}/clients/${c.id}`}>{c.name}</PageLink></Td>
                  <Td><LineTags lines={c.lines} /></Td>
                  <Td className="text-right tabular-nums">{perMonth(c.mrrCents)}</Td>
                  <Td className="text-right tabular-nums">{perMonth(c.costCents)}</Td>
                  <Td className={`text-right tabular-nums ${c.marginCents < 0 ? 'font-semibold text-red-700' : ''}`}>{formatMoney(c.marginCents)}</Td>
                  <Td className="text-right tabular-nums">{c.owedCents ? formatMoney(c.owedCents) : '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <EmptyState title="No revenue or costs yet">Add engagements on a client’s page.</EmptyState>}
      </Card>
    </>
  );
}

export async function InvoicesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const today = todayFor(ctx);
  const page = Math.max(1, Number.parseInt(searchParams.page ?? '1', 10) || 1);
  const show = searchParams.show ?? 'open';
  const { rows, total } = await withScope(ctx, P.moneyRead, (s) => listInvoices(s, { show, page }, today));
  const base = `${basePath}/money/invoices`;
  const chips = [
    { key: 'open', label: 'Open' },
    { key: 'draft', label: 'Drafts' },
    { key: 'sent', label: 'Sent' },
    { key: 'overdue', label: 'Overdue' },
    { key: 'paid', label: 'Paid' },
    { key: 'void', label: 'Void' },
    { key: 'all', label: 'All' },
  ];
  return (
    <>
      <BackLink href={`${basePath}/money`}>Money</BackLink>
      <PageHeader title="Invoices" description="Each one is a record of what we billed. Recurring plans are drafted from the Money page or Today." />
      <div className="mb-4"><Chips current={show} items={chips.map((c) => ({ ...c, href: hrefWith(base, {}, { show: c.key === 'open' ? undefined : c.key }) }))} /></div>
      <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
        {rows.length ? (
          <>
            <Table>
              <thead><tr><Th>Number</Th><Th>Client</Th><Th>For</Th><Th className="text-right">Amount</Th><Th className="text-right">Owed</Th><Th>Status</Th><Th>Due</Th></tr></thead>
              <tbody>
                {rows.map(({ invoice: i, clientName }) => (
                  <tr key={i.id} data-testid="invoice-row">
                    <Td><PageLink mono href={`${base}/${i.id}`}>{i.number}</PageLink></Td>
                    <Td className="text-sm"><PageLink href={`${basePath}/clients/${i.clientId}`}>{clientName}</PageLink></Td>
                    <Td className="text-sm">{i.description}</Td>
                    <Td className="text-right tabular-nums">{formatMoney(i.amountCents)}</Td>
                    <Td className="text-right tabular-nums">{i.status === 'sent' ? formatMoney(owedCents(i)) : '—'}</Td>
                    <Td><InvoiceBadge status={i.status} overdue={isOverdue(i, today)} /></Td>
                    <Td className="text-sm whitespace-nowrap">{formatDay(i.dueOn)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={50} total={total} hrefFor={(p) => hrefWith(base, { show: searchParams.show }, { page: p > 1 ? String(p) : undefined })} />
          </>
        ) : <EmptyState title="No invoices here" />}
      </div>
    </>
  );
}

export async function InvoicePage({ ctx, basePath, params }: PortalPageProps) {
  const today = todayFor(ctx);
  const slug = ctx.business.slug;
  const mode = ctx.environment;
  const { invoice: i, client, engagement } = await withScope(ctx, P.moneyRead, (s) => getInvoice(s, params.id));
  const canWrite = can(ctx, P.moneyWrite);
  const owed = owedCents(i);
  return (
    <>
      <BackLink href={`${basePath}/money/invoices`}>Invoices</BackLink>
      <PageHeader
        title={i.number}
        description={<span className="flex flex-wrap items-center gap-2"><InvoiceBadge status={i.status} overdue={isOverdue(i, today)} /><span>{i.description}</span></span>}
        actions={canWrite && (i.status === 'draft' || i.status === 'sent') ? <ConfirmButton action={voidInvoiceAction.bind(null, slug, mode, i.id)} confirmTitle={`Void ${i.number}?`} confirmBody="For an invoice that was a mistake. It stays on record as void." confirmLabel="Void it" variant="ghost">Void</ConfirmButton> : null}
      />
      <Card className="mb-4">
        <Facts>
          <Fact label="Client"><PageLink href={`${basePath}/clients/${client.id}`}>{client.name}</PageLink></Fact>
          <Fact label="Amount">{formatMoney(i.amountCents)}</Fact>
          <Fact label="Paid">{i.paidCents ? formatMoney(i.paidCents) : '—'}</Fact>
          <Fact label="Still owed">{i.status === 'sent' ? formatMoney(owed) : '—'}</Fact>
          <Fact label="For">{engagement ? `${engagement.name} (${labelOf(ENGAGEMENT_KINDS, engagement.kind)})` : 'One-off'}</Fact>
          <Fact label="Period">{i.period ? periodLabel(i.period) : '—'}</Fact>
          <Fact label="Sent">{formatDay(i.issuedOn)}</Fact>
          <Fact label="Due">{formatDay(i.dueOn)}</Fact>
          <Fact label="Paid on">{formatDay(i.paidOn)}</Fact>
          <Fact label="Billing tool ref">{i.externalRef ? <Mono>{i.externalRef}</Mono> : '—'}</Fact>
        </Facts>
      </Card>
      {canWrite && i.status === 'draft' ? (
        <Card title="Mark as sent" description="After you sent it from the billing tool. The due date is set from Settings." tone="sky" className="max-w-xl">
          <ActionForm action={markSentAction.bind(null, slug, mode, i.id, i.status)} submitLabel="Mark as sent">
            <Field label="Reference in the billing tool (optional)" htmlFor="externalRef"><input id="externalRef" name="externalRef" defaultValue={i.externalRef ?? ''} maxLength={120} autoComplete="off" className={`${inputClass} font-mono`} /></Field>
          </ActionForm>
        </Card>
      ) : null}
      {canWrite && i.status === 'sent' ? (
        <Card title="Record a payment" description="Leave the amount empty for the full balance." tone="emerald" className="max-w-xl">
          <ActionForm action={recordPaymentAction.bind(null, slug, mode, i.id)} submitLabel="Record payment">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Amount ($)" htmlFor="pay-amount"><input id="pay-amount" name="amountCents" inputMode="decimal" placeholder={(owed / 100).toFixed(2)} autoComplete="off" className={inputClass} /></Field>
              <Field label="Paid on" htmlFor="pay-day"><input id="pay-day" name="paidOn" type="date" defaultValue={today} max={today} className={inputClass} /></Field>
            </div>
          </ActionForm>
        </Card>
      ) : null}
    </>
  );
}
