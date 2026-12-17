/** Payments: the balance and what it is made of, what comes next, how it is paid, and the history. */
import { Download } from 'lucide-react';
import Link from 'next/link';
import { formatDay, formatMoney } from '@/ui/format';
import { dayInZone } from '../../rules';
import { today } from '../../services/portfolio';
import { payableLeases, type Resident, type ResidentLease } from '../access';
import type { Upcoming } from '../balance';
import { leaseForPaying, leaseHistory, listPayments, methodName, moneyFor, type HistoryLine, type RentPayment } from '../payments';
import { unitLabel } from '../pdfs';
import { requireResident } from '../session';
import { cn } from '@/ui/cn';
import { btn, Fact, FileLink, LinkButton, Nothing, PageHead, Rows, Section, shortDay, Status } from '../ui/kit';
import { ordinal, paymentState } from '../ui/words';

const HOME = '/resident/payments';

export async function PaymentsPage({ leaseId, all }: { leaseId?: string; all?: boolean }) {
  const { resident: r } = await requireResident();
  const lease = leaseForPaying(r, leaseId);
  if (!lease) {
    return (
      <>
        <PageHead title="Payments" />
        <Nothing title="You don’t pay on this lease">The people who signed the lease see its payments here.</Nothing>
      </>
    );
  }
  const [money, history, online] = await Promise.all([moneyFor(r, lease), leaseHistory(r, lease), listPayments(r)]);
  const { balance: b, autopay, methods, open } = money;
  const day = today();
  const owed = history.filter((h) => h.kind === 'charge' && h.day <= day && h.amountCents !== h.paidCents);
  const query = leaseId ? `?lease=${lease.id}` : '';
  const usual = methods[0];

  return (
    <>
      <PageHead title="Payments" />
      <LeaseSwitch r={r} lease={lease} />
      <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[1.35fr_1fr]">
        <div className="min-w-0">
          <p className="text-[15px] font-medium text-r-ink-2">{b.separate ? 'Your balance' : 'Balance'}</p>
          <p className="mt-2 font-r-head text-[44px] leading-none font-semibold tracking-[-0.025em] tabular-nums sm:text-[56px]">{formatMoney(b.dueCents)}</p>
          {owed.length || b.creditCents || b.pendingCents ? (
            <dl className="mt-6 divide-y divide-r-line border-y border-r-line">
              {owed.map((h) => <Fact key={h.id} label={<>{h.description}<span className="ml-2 text-sm text-r-ink-3">{shortDay(h.day)}</span></>}>{formatMoney(h.amountCents - h.paidCents)}</Fact>)}
              {b.creditCents ? <Fact label="Paid ahead">{formatMoney(-b.creditCents)}</Fact> : null}
              {b.pendingCents ? <Fact label="Payments on their way">{formatMoney(-b.pendingCents)}</Fact> : null}
              <Fact label="Due now" strong>{formatMoney(b.dueCents)}</Fact>
            </dl>
          ) : (
            <p className="mt-4 text-[17px] text-r-ink-2">You’re paid up.</p>
          )}
          {open && b.maxCents > 0 ? (
            <div className="mt-6"><LinkButton href={`${HOME}/pay${query}`}>{b.dueCents > 0 ? `Pay ${formatMoney(b.dueCents)}` : 'Pay ahead'}</LinkButton></div>
          ) : null}
          {open ? null : <p className="mt-6 text-[15px] text-r-ink-2">Online payments open soon. Until then, pay the way you do now.</p>}
        </div>

        <div className="space-y-10">
          <Section title="Coming up">
            {b.upcoming.length ? (
              <>
                <Rows>{b.upcoming.slice(0, 3).map((u) => <UpcomingRow key={u.key} item={u} />)}</Rows>
                {b.upcoming.length > 3 ? (
                  <details className="group border-t border-r-line">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center text-sm font-medium text-r-ink-2 hover:text-r-ink focus-visible:outline-2 focus-visible:outline-r-ink">
                      <span className="group-open:hidden">Show {b.upcoming.length - 3} more until your lease ends</span>
                      <span className="hidden group-open:inline">Show fewer</span>
                    </summary>
                    <Rows className="border-t border-r-line">{b.upcoming.slice(3).map((u) => <UpcomingRow key={u.key} item={u} />)}</Rows>
                  </details>
                ) : null}
              </>
            ) : (
              <Nothing title="No more charges planned" />
            )}
          </Section>
          {open ? (
            <Section title="How you pay">
              <dl className="divide-y divide-r-line">
                <Fact label="Autopay">
                  <Link href={`${HOME}/autopay${query}`} className="font-medium underline decoration-r-line-2 underline-offset-4 hover:decoration-r-ink">
                    {autopay?.status === 'active' ? `On the ${ordinal(autopay.dayOfMonth)}, next ${shortDay(money.autopayNext!)}` : autopay ? 'Paused, needs your attention' : money.paidByAnother ? 'On, set up by someone on your lease' : 'Turn on'}
                  </Link>
                </Fact>
                <Fact label="Bank accounts and cards">
                  <Link href={`${HOME}/methods`} className="font-medium underline decoration-r-line-2 underline-offset-4 hover:decoration-r-ink">{usual ? `${methodName(usual)}${methods.length > 1 ? ` and ${methods.length - 1} more` : ''}` : 'Add one'}</Link>
                </Fact>
              </dl>
            </Section>
          ) : null}
        </div>
      </div>

      <Section title="History" className="mt-14 sm:mt-16" id="history" action={<a href={`/resident/files/statement/${lease.id}`} className="inline-flex items-center gap-2 text-sm font-medium text-r-ink-2 hover:text-r-ink"><Download className="size-4" strokeWidth={1.75} aria-hidden="true" />Statement (PDF)</a>}>
        <div className="flex gap-2 pt-4 pb-2" role="group" aria-label="What to show">
          <FilterLink href={`${HOME}${query}#history`} on={!all}>Payments</FilterLink>
          <FilterLink href={`${HOME}?${leaseId ? `lease=${lease.id}&` : ''}show=all#history`} on={Boolean(all)}>Payments and charges</FilterLink>
        </div>
        <History lines={all ? history : history.filter((h) => h.kind === 'payment')} unsettled={online.filter((p) => p.leaseId === lease.id && ['created', 'processing', 'failed'].includes(p.status))} />
      </Section>
    </>
  );
}

function FilterLink({ href, on, children }: { href: string; on: boolean; children: React.ReactNode }) {
  return <Link href={href} scroll={false} aria-current={on ? 'true' : undefined} className={cn(btn({ look: 'line', size: 'sm' }), 'h-11 px-4 sm:h-9', on && 'border-r-ink bg-r-ink text-r-paper')}>{children}</Link>;
}

export function LeaseSwitch({ r, lease }: { r: Resident; lease: ResidentLease }) {
  const leases = payableLeases(r);
  if (leases.length < 2) return null;
  return (
    <div className="mb-8 flex flex-wrap gap-2" role="group" aria-label="Lease">
      {leases.map((l) => <FilterLink key={l.id} href={`${HOME}?lease=${l.id}`} on={l.id === lease.id}>{unitLabel(l)}{l.startDate ? `, from ${formatDay(l.startDate)}` : ''}</FilterLink>)}
    </div>
  );
}

function UpcomingRow({ item: { day, description, amountCents } }: { item: Upcoming }) {
  return (
    <li className="flex items-baseline justify-between gap-6 py-3 text-[15px]">
      <span className="min-w-0"><span className="inline-block w-16 text-r-ink-3 tabular-nums">{shortDay(day)}</span>{description}</span>
      <span className="tabular-nums">{formatMoney(amountCents)}</span>
    </li>
  );
}

type Item = { key: string; day: string; title: string; sub: string; cents: number; charge: boolean; href?: string; receipt?: string; state?: ReturnType<typeof paymentState> };

function itemOfPayment(p: RentPayment): Item {
  return { key: p.id, day: dayInZone(p.submittedAt), title: p.source === 'autopay' ? 'Autopay' : 'Online payment', sub: p.methodLabel, cents: p.amountCents, charge: false, href: `${HOME}/${p.id}`, state: paymentState(p) };
}

function itemOfLine(h: HistoryLine): Item {
  if (h.kind === 'payment' && h.online && h.amountCents > 0) return { ...itemOfPayment(h.online), receipt: `/resident/files/receipt/${h.online.id}` };
  return { key: h.id, day: h.day, title: h.description, sub: '', cents: h.amountCents, charge: h.kind === 'charge', href: h.online ? `${HOME}/${h.online.id}` : undefined, state: h.kind === 'payment' && h.amountCents > 0 ? { label: 'Paid', tone: 'ok' } : undefined };
}

function History({ lines, unsettled }: { lines: HistoryLine[]; unsettled: RentPayment[] }) {
  const items = [...unsettled.map(itemOfPayment), ...lines.map(itemOfLine)].sort((a, b) => b.day.localeCompare(a.day));
  if (!items.length) return <Nothing title="Nothing here yet">Payments and their receipts will be listed here.</Nothing>;
  return (
    <Rows>
      {items.map((x) => (
        <li key={x.key} className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-1 py-4 sm:grid-cols-[104px_1fr_160px_120px_72px]">
          <span className="order-3 text-sm text-r-ink-2 tabular-nums sm:order-none">{formatDay(x.day)}</span>
          <span className="order-1 min-w-0 sm:order-none">
            {x.href ? <Link href={x.href} className="text-[15px] font-medium underline decoration-r-line-2 underline-offset-4 hover:decoration-r-ink">{x.title}</Link> : <span className="text-[15px] font-medium">{x.title}</span>}
            {x.sub ? <span className="block truncate text-sm text-r-ink-2">{x.sub}</span> : null}
          </span>
          <span className="order-4 justify-self-end sm:order-none sm:justify-self-start">{x.state ? <Status tone={x.state.tone}>{x.state.label}</Status> : x.charge ? <span className="text-sm text-r-ink-3">Charge</span> : null}</span>
          <span className="order-2 text-right text-[15px] font-medium tabular-nums sm:order-none">{formatMoney(x.cents)}</span>
          <span className="order-5 col-span-2 text-sm sm:order-none sm:col-span-1 sm:text-right">{x.receipt ? <FileLink href={x.receipt} aria-label={`Receipt for ${formatMoney(x.cents)} paid ${formatDay(x.day)}`}>Receipt</FileLink> : null}</span>
        </li>
      ))}
    </Rows>
  );
}

