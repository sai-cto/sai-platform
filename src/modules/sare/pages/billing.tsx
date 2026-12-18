/**
 * BILLING: what a month's rent and recurring charges would post, the late fees due today, and
 * splitting a utility bill. Everything is shown before it is posted; posting twice never charges twice.
 */
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { ConfirmButton } from '@/ui/confirm-button';
import { buttonClass } from '@/ui/button';
import { formatMoney, formatNumber } from '@/ui/format';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import { postLateFeesAction, postMonthlyChargesAction, postUtilityBillAction } from '../actions';
import { isPostableMonth, monthLabel, monthOf, nextMonth } from '../billing-rules';
import { P } from '../permissions';
import { ACCOUNTS, appFolioLines, billingPreview, type BillLine, type SkipReason, type Skipped } from '../services/billing';
import { UTILITY_SPLITS, utilityPreview, type UtilityLine } from '../services/billing-adjustments';
import { today } from '../services/portfolio';
import { switchoverStatus } from '../services/switchover';
import { loadSettings } from '../settings';
import { Chips, PageLink, Select, formatDay, hrefWith } from './parts';
import { SwitchoverCard } from './switchover';

const SKIP_LABELS: Record<SkipReason, string> = {
  'already billed': 'Rent already charged this month',
  'no rent': 'No rent on the lease',
  'no start date': 'No start date',
  'not signed': 'Lease not signed yet',
  'overlaps another lease': 'Overlaps another lease on the unit (fix the dates)',
  'in AppFolio': 'Recurring charge AppFolio already posted',
  'AppFolio bills it': 'AppFolio bills it (not switched yet)',
};
const total = (lines: BillLine[]) => lines.reduce((a, l) => a + l.amountCents, 0);
const count = (n: number, word: string) => `${formatNumber(n)} ${word}${n === 1 ? '' : 's'}`;

function LinesTable({ lines, basePath }: { lines: BillLine[]; basePath: string }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Unit</Th>
          <Th>Charged to</Th>
          <Th>Account</Th>
          <Th>What</Th>
          <Th>Date</Th>
          <Th className="text-right">Amount</Th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.key}>
            <Td><PageLink href={`${basePath}/leases/${l.leaseId}`}>{l.unitName}</PageLink></Td>
            <Td>{l.name ?? '—'}</Td>
            <Td>{l.account}</Td>
            <Td>{l.description}</Td>
            <Td className="whitespace-nowrap">{formatDay(l.day)}</Td>
            <Td className="text-right tabular-nums">{formatMoney(l.amountCents)}</Td>
          </tr>
        ))}
        <tr className="font-semibold">
          <td colSpan={5} className="px-3 py-2 text-sm">Total</td>
          <Td className="text-right tabular-nums">{formatMoney(total(lines))}</Td>
        </tr>
      </tbody>
    </Table>
  );
}

async function UtilityBill({ ctx, basePath, searchParams, month, canBill }: PortalPageProps & { month: string; canBill: boolean }) {
  const bill = { month: searchParams.umonth || month, description: searchParams.udesc ?? '', total: searchParams.utotal ?? '', split: searchParams.usplit || 'apartment', day: '' };
  let all: UtilityLine[] | null = null;
  let problem: string | null = null;
  let inAppFolio = 0;
  if (bill.total) {
    try {
      [all, inAppFolio] = await withScope(ctx, P.moneyRead, async (s) => [await utilityPreview(s, bill), (await appFolioLines(s, bill.month, [ACCOUNTS.utility])).size] as const);
    } catch (error) {
      problem = error instanceof Error ? error.message : 'That bill could not be split.';
    }
  }
  const lines = all?.filter((l) => !l.inAppFolio) ?? null;
  const elsewhere = all?.filter((l) => l.inAppFolio) ?? [];
  return (
    <Card title="Utility bill" description="Enter a bill (water, for example) to split it across the apartments occupied that month. You see the split before anything is posted.">
      <form action={`${basePath}/billing`} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-2 xl:grid-cols-[9rem_minmax(0,1fr)_9rem_14rem_auto]">
        <input type="hidden" name="month" value={month} />
        <Field label="Month" htmlFor="u-month"><input id="u-month" name="umonth" type="month" required defaultValue={bill.month} className={inputClass} /></Field>
        <Field label="What" htmlFor="u-desc"><input id="u-desc" name="udesc" required maxLength={200} defaultValue={bill.description} placeholder="December water" className={inputClass} /></Field>
        <Field label="Bill total ($)" htmlFor="u-total"><input id="u-total" name="utotal" required inputMode="decimal" defaultValue={bill.total} placeholder="1,250.00" className={inputClass} /></Field>
        <Field label="Split" htmlFor="u-split">
          <Select id="u-split" name="usplit" defaultValue={bill.split}>{UTILITY_SPLITS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
        </Field>
        <button className={buttonClass({ variant: 'secondary', size: 'md' })}>Show the split</button>
      </form>
      {problem ? <p role="alert" className="mt-3 text-sm text-red-700">{problem}</p> : null}
      {lines ? (
        <div className="mt-4 space-y-3">
          {inAppFolio > 0 ? (
            <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              AppFolio already charged {count(inAppFolio, 'lease')} a utility fee in {monthLabel(bill.month)}. Check this is a different bill before posting it.
            </p>
          ) : null}
          {elsewhere.length > 0 ? (
            <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {count(elsewhere.length, 'apartment')} with {formatMoney(total(elsewhere))} of this bill {elsewhere.length === 1 ? 'is' : 'are'} still billed in AppFolio. Charge that part there: {elsewhere.map((l) => `${l.unitName} ${formatMoney(l.amountCents)}`).join(', ')}.
            </p>
          ) : null}
          {lines.length > 0 ? <div className="overflow-x-auto rounded-md border border-zinc-200"><LinesTable lines={lines} basePath={basePath} /></div> : null}
          {canBill && lines.length > 0 ? (
            <ActionForm action={postUtilityBillAction.bind(null, ctx.business.slug, ctx.environment)} submitLabel={`Post ${count(lines.length, 'utility charge')} (${formatMoney(total(lines))})`} resetOnSuccess={false}>
              {Object.entries(bill).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
            </ActionForm>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

export async function BillingPage(props: PortalPageProps) {
  const { ctx, basePath, searchParams } = props;
  const day = today();
  const thisMonth = monthOf(day);
  const month = searchParams.month && isPostableMonth(searchParams.month, thisMonth) ? searchParams.month : thisMonth;
  const canBill = can(ctx, P.billingWrite);
  const settings = await loadSettings(ctx);
  const [preview, switchover] = await withScope(ctx, P.moneyRead, async (s) => [await billingPreview(s, month, day, settings), await switchoverStatus(s)] as const);
  const skippedByReason = [...new Set(preview.skipped.map((x) => x.reason))].map((reason) => [reason, preview.skipped.filter((x) => x.reason === reason)] as const);
  const months = [thisMonth, nextMonth(thisMonth)];
  const slug = ctx.business.slug;
  const mode = ctx.environment;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Billing"
        description={<>Rent and recurring charges are posted on the 1st; late fees after {settings.lateFeeGraceDays} grace days. A month already charged (in AppFolio or here) is never charged again. The rules are in <PageLink href={`/console/${slug}/settings`}>Business settings</PageLink>.</>}
      />
      <SwitchoverCard ctx={ctx} basePath={basePath} status={switchover} />
      <Chips items={months.map((m) => ({ key: m, label: monthLabel(m), href: hrefWith(`${basePath}/billing`, {}, { month: m }) }))} current={month} />

      <Card
        title={`Rent and recurring charges · ${monthLabel(month)}`}
        description={`${settings.autoMonthlyBilling ? 'Posted automatically on the 1st.' : 'Automatic posting is off: post them here.'} Rent is prorated by the day when a lease starts or ends mid-month; recurring charges are charged in full for any month the lease covers. Only signed leases the console runs are billed.`}
        flush
      >
        {preview.charges.length === 0 ? <EmptyState title="Nothing left to charge this month">Every lease covering the month already has its rent and recurring charges.</EmptyState> : <LinesTable lines={preview.charges} basePath={basePath} />}
        {canBill && preview.charges.length > 0 ? (
          <div className="border-t border-zinc-100 p-3">
            <ConfirmButton action={postMonthlyChargesAction.bind(null, slug, mode, month)} confirmTitle={`Post ${count(preview.charges.length, 'charge')} for ${monthLabel(month)}?`} confirmBody={`${formatMoney(total(preview.charges))} goes on the residents' ledgers. A line can be voided afterwards from its lease.`} confirmLabel="Post charges" variant="primary" size="md">
              Post {count(preview.charges.length, 'charge')} ({formatMoney(total(preview.charges))})
            </ConfirmButton>
          </div>
        ) : null}
        {skippedByReason.length ? (
          <details className="border-t border-zinc-100 px-4 py-3 text-sm text-zinc-600">
            <summary className="cursor-pointer">Not charged: {skippedByReason.map(([reason, rows]) => `${SKIP_LABELS[reason]} (${rows.length})`).join(' · ')}</summary>
            <ul className="mt-2 space-y-1">
              {skippedByReason.map(([reason, rows]) => (
                <li key={reason}>
                  <span className="font-medium text-zinc-700">{SKIP_LABELS[reason]}:</span>{' '}
                  {rows.map((x: Skipped, i) => (
                    <span key={`${x.leaseId}-${i}`}>{i > 0 ? ', ' : ''}<PageLink href={`${basePath}/leases/${x.leaseId}`}>{x.unitName}</PageLink>{x.detail ? ` (${x.detail})` : ''}</span>
                  ))}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Card>

      <Card
        title={`Late fees · ${monthLabel(month)} rent`}
        description={`One fee for each lease whose rent for the month is still open after ${settings.lateFeeGraceDays} full days (rent due on the 1st: from day ${settings.lateFeeGraceDays + 2} of the month), however many roommates owe it. ${formatMoney(Math.round(settings.lateFeeDollars * 100))}, and on an apartment never more than 5% of the monthly rent. Voiding a late fee waives it. ${settings.autoLateFees ? 'Posted automatically.' : 'Automatic late fees are off.'} Check that every check and transfer is recorded before posting.`}
        flush
      >
        {preview.lateFees.length === 0 ? <EmptyState title="No late fees due">{month > thisMonth ? 'That month has not started.' : 'Every lease has paid, already has its late fee, or the grace days have not passed.'}</EmptyState> : <LinesTable lines={preview.lateFees} basePath={basePath} />}
        {canBill && preview.lateFees.length > 0 ? (
          <div className="border-t border-zinc-100 p-3">
            <ConfirmButton action={postLateFeesAction.bind(null, slug, mode, month)} confirmTitle={`Post ${count(preview.lateFees.length, 'late fee')}?`} confirmBody="Each goes on the lease's ledger, charged to the resident who owes the rent, or to the one who holds the lease when several do." confirmLabel="Post late fees" variant="primary" size="md">
              Post {count(preview.lateFees.length, 'late fee')} ({formatMoney(total(preview.lateFees))})
            </ConfirmButton>
          </div>
        ) : null}
      </Card>

      <UtilityBill {...props} month={month} canBill={canBill} />
    </div>
  );
}
