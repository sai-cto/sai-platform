/** The first page after signing in: what is due, what is broken, what is new, and your home. */
import { FileText, MessageSquare, ReceiptText, Wrench, type LucideIcon } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { formatDay, formatMoney } from '@/ui/format';
import { livesNow, mainLease, payableLeases, type ResidentLease } from '../access';
import { newsFor } from '../announcements';
import { payerScope } from '../balance';
import { categoryLabel, CLOSED, listRequests, RESIDENT_STATUS } from '../maintenance';
import { listPayments, moneyFor } from '../payments';
import { unitLabel } from '../pdfs';
import { offerFor } from '../renewals';
import { requireResident } from '../session';
import { DoorPlate, Fact, LinkButton, MoreLink, Note, Nothing, RowLink, Rows, Section, shortDay, Status } from '../ui/kit';
import { monthlyRent, paymentState } from '../ui/words';
import { today } from '../../services/portfolio';

type Money = Awaited<ReturnType<typeof moneyFor>>;

export async function HomePage() {
  const { resident: r } = await requireResident();
  const lease = mainLease(r);
  const payable = payableLeases(r)[0] ?? null;
  const [money, requests, news, payments, offer] = await Promise.all([
    payable ? moneyFor(r, payable) : null,
    listRequests(r),
    newsFor(r, { current: true, limit: 3 }),
    payable ? listPayments(r, 3) : [],
    offerFor(r),
  ]);
  const lives = r.leases.some(livesNow);
  const moving = !lives && lease.status === 'future' && lease.livesThere;
  const open = requests.filter((x) => !CLOSED.includes(x.status));
  const failed = payments[0] && (payments[0].status === 'failed' || payments[0].status === 'returned') && (money?.balance.dueCents ?? 0) > 0 ? payments[0] : null;

  return (
    <>
      <div className="grid items-stretch gap-8 lg:grid-cols-[1fr_1.05fr] lg:gap-14">
        <div className="order-2 flex flex-col justify-center lg:order-1 lg:py-6">{money && payable ? <BalanceBlock money={money} lease={payable} /> : <HomeOnly lease={lease} lives={lives} />}</div>
        <figure className="relative order-1 -mx-5 -mt-8 h-52 overflow-hidden sm:mx-0 sm:mt-0 sm:h-72 sm:rounded-2xl lg:order-2 lg:h-[400px]">
          <Image src="/resident/building.jpg" alt="The Student Agencies Building from above College Avenue" fill priority unoptimized className="object-cover object-[50%_45%]" />
          <figcaption className="absolute bottom-4 left-5 sm:bottom-5 sm:left-5">
            <span className="sr-only">Your home: </span>
            <DoorPlate name={lease.unit.name} />
          </figcaption>
        </figure>
      </div>

      <div className="mt-8 space-y-3 empty:hidden">
        {failed ? (
          <Note tone="bad" title={`Your ${formatMoney(failed.amountCents + failed.feeCents)} payment ${failed.status === 'returned' ? 'was returned by your bank' : 'didn’t go through'}`} action={<LinkButton look="line" size="sm" href="/resident/payments/pay">Try again</LinkButton>}>
            {failed.failureReason}
          </Note>
        ) : null}
        {money?.autopay?.status === 'paused' ? (
          <Note tone="warn" title="Autopay is paused" action={<LinkButton look="line" size="sm" href="/resident/payments/autopay">Fix autopay</LinkButton>}>
            {money.autopay.pausedReason}. Choose another account to turn it back on.
          </Note>
        ) : null}
        {offer && !offer.answer && offer.respondBy >= today() ? (
          <Note title={`Stay for another year at ${formatMoney(offer.rentCents)} a month`} action={<LinkButton look="line" size="sm" href="/resident/documents#renewal">See the offer</LinkButton>}>
            Please answer by {formatDay(offer.respondBy)}.
          </Note>
        ) : null}
      </div>

      <QuickLinks lives={lives} pays={payable} />

      <div className="mt-12 grid gap-x-14 gap-y-12 lg:mt-16 lg:grid-cols-[1.35fr_1fr]">
        <div className="min-w-0 space-y-12">
          {lives || moving || open.length ? <Section title="Repairs" action={<MoreLink href="/resident/maintenance">All requests</MoreLink>}>
            {open.length ? (
              <Rows>
                {open.slice(0, 3).map((x) => (
                  <RowLink key={x.id} href={`/resident/maintenance/${x.id}`} title={x.description} sub={`${categoryLabel(x.category)}, sent ${x.requestedAt ? shortDay(x.requestedAt) : ''}`} right={<Status tone={x.status === 'scheduled' ? 'ok' : 'warn'}>{x.status === 'scheduled' && x.scheduledOn ? shortDay(x.scheduledOn) : RESIDENT_STATUS[x.status].label}</Status>} />
                ))}
              </Rows>
            ) : (
              <Nothing title="Nothing needs fixing">{moving ? 'From the day you move in, ask for repairs here.' : 'If something breaks, tell us here and follow it until it’s done.'}</Nothing>
            )}
          </Section> : null}
          {payable ? (
            <Section title="Recent payments" action={<MoreLink href="/resident/payments">All payments</MoreLink>}>
              {payments.length ? (
                <Rows>
                  {payments.map((p) => {
                    const state = paymentState(p);
                    return <RowLink key={p.id} href={`/resident/payments/${p.id}`} title={formatMoney(p.amountCents + p.feeCents)} sub={`${shortDay(p.submittedAt)}, ${p.methodLabel}`} right={<Status tone={state.tone}>{state.label}</Status>} />;
                  })}
                </Rows>
              ) : (
                <Nothing title="No online payments yet">Your first one will show up here with its receipt.</Nothing>
              )}
            </Section>
          ) : null}
        </div>
        <div className="min-w-0 space-y-12">
          <Section title="Building news" action={<MoreLink href="/resident/messages/news">All news</MoreLink>}>
            {news.length ? (
              <Rows>
                {news.map((n) => (
                  <RowLink key={n.id} href={`/resident/messages/news/${n.id}`} title={n.title} sub={`${n.kind === 'urgent' ? 'Urgent, ' : ''}${shortDay(n.publishedAt)}`} strong={n.kind === 'urgent'} />
                ))}
              </Rows>
            ) : (
              <Nothing title="All quiet in the building" />
            )}
          </Section>
          <Section title={lease.livesThere ? 'Your home' : 'The apartment'} action={<MoreLink href="/resident/documents">Lease and documents</MoreLink>}>
            <LeaseFacts lease={lease} />
          </Section>
        </div>
      </div>
    </>
  );
}

export function LeaseFacts({ lease }: { lease: ResidentLease }) {
  const { unit } = lease;
  const size = [unit.bedrooms ? `${unit.bedrooms} bedroom${unit.bedrooms === 1 ? '' : 's'}` : 'Studio', unit.bathrooms ? `${Number(unit.bathrooms)} bath` : null].filter(Boolean).join(', ');
  return (
    <dl className="divide-y divide-r-line">
      <Fact label="Apartment">{unitLabel(lease).replace(/^Apartment /, '')}</Fact>
      {lease.property.kind === 'residential' ? <Fact label="Size">{size}</Fact> : null}
      <Fact label="Lease starts">{formatDay(lease.startDate)}</Fact>
      <Fact label="Lease ends">{lease.endDate ? formatDay(lease.endDate) : 'Month to month'}</Fact>
      {lease.seesMoney ? <Fact label={!payerScope(lease) ? 'Monthly rent' : lease.role === 'cosigner' ? 'Share you co-signed' : 'Your share of the rent'}>{formatMoney(monthlyRent(lease))}</Fact> : null}
    </dl>
  );
}

function HomeOnly({ lease, lives }: { lease: ResidentLease; lives: boolean }) {
  return (
    <div>
      <p className="text-[15px] font-medium text-r-ink-2">{lease.property.name}</p>
      <h1 className="mt-1 font-r-head text-[40px] leading-none font-semibold tracking-[-0.02em] sm:text-[52px]">{unitLabel(lease)}</h1>
      <p className="mt-4 text-[17px] text-r-ink-2">Your lease runs until {lease.endDate ? formatDay(lease.endDate) : 'further notice'}.</p>
      {lives ? <div className="mt-8"><LinkButton href="/resident/maintenance/new">Request a repair</LinkButton></div> : null}
    </div>
  );
}

function BalanceBlock({ money, lease }: { money: Money; lease: ResidentLease }) {
  const { balance: b, autopay, autopayNext, open } = money;
  const due = b.dueCents > 0;
  const next = due ? b.after : b.next;
  const auto = autopay?.status === 'active' ? autopay : null;
  const label = lease.role === 'cosigner' ? `Balance for the ${b.separate ? 'share' : 'lease'} you co-signed` : b.separate ? 'Your balance' : lease.parties.filter((p) => p.role === 'resident').length > 1 ? 'Balance for your apartment' : 'Balance';
  return (
    <div>
      <h1 className="flex items-center gap-3 text-[15px] font-medium text-r-ink-2">
        {label}
        {b.overdue ? <span className="rounded-full bg-r-red-wash px-2.5 py-0.5 text-sm font-semibold text-r-red-ink">Past due</span> : null}
      </h1>
      <p className="mt-2 font-r-head text-[48px] leading-none font-semibold tracking-[-0.025em] tabular-nums sm:text-[64px]">{formatMoney(b.dueCents)}</p>
      <div className="mt-4 max-w-md space-y-1 text-[17px] leading-relaxed text-r-ink-2">
        {due ? <p>Due since {shortDay(b.dueSince!)}.{auto ? ` Autopay will pay it on ${shortDay(autopayNext!)}.` : ''}</p> : null}
        {b.pendingCents > 0 ? <p>{formatMoney(b.pendingCents)} is on its way and already counted.</p> : null}
        {next ? (
          <p>
            {due ? 'Then' : 'Next payment:'} <span className="font-semibold text-r-ink">{formatMoney(next.amountCents)}</span> on <span className="font-semibold text-r-ink">{shortDay(next.day)}</span>.{auto && !due ? ` Autopay takes care of it${autopayNext === next.day ? '' : ` on ${shortDay(autopayNext!)}`}.` : ''}
          </p>
        ) : null}
        {!due && !b.next ? <p>Nothing more to pay on this lease.</p> : null}
      </div>
      {open && b.maxCents > 0 ? (
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          <LinkButton href="/resident/payments/pay" look={due || !auto ? 'main' : 'line'}>{due ? `Pay ${formatMoney(b.dueCents)}` : 'Pay ahead'}</LinkButton>
          {autopay ? <LinkButton look="quiet" size="text" href="/resident/payments/autopay">{auto ? 'Autopay is on' : 'Autopay is paused'}</LinkButton> : money.paidByAnother ? null : <LinkButton look="quiet" size="text" href="/resident/payments/autopay">Set up autopay</LinkButton>}
        </div>
      ) : open ? null : (
        <p className="mt-6 max-w-md text-[15px] text-r-ink-2">Online payments open soon. Until then, pay the way you do now.</p>
      )}
    </div>
  );
}

function QuickLinks({ lives, pays }: { lives: boolean; pays: ResidentLease | null }) {
  const links: { href: string; label: string; Icon: LucideIcon; file?: boolean }[] = [
    ...(lives ? [{ href: '/resident/maintenance/new', label: 'Request a repair', Icon: Wrench }] : []),
    { href: '/resident/messages/new', label: 'Message the office', Icon: MessageSquare },
    { href: '/resident/documents', label: 'See your lease', Icon: FileText },
    ...(pays ? [{ href: `/resident/files/statement/${pays.id}`, label: 'Download a statement', Icon: ReceiptText, file: true }] : []),
  ];
  const look = 'flex min-h-16 items-center gap-3 px-1 text-[15px] font-medium text-r-ink transition-colors duration-150 hover:text-r-red-ink focus-visible:outline-2 focus-visible:outline-r-ink sm:min-h-[72px]';
  return (
    <nav aria-label="Quick actions" className="mt-10 border-y border-r-line lg:mt-14">
      <ul className="grid grid-cols-2 gap-x-6 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
        {links.map(({ href, label, Icon, file }) => {
          const inside = <><Icon className="size-5 shrink-0 text-r-red-ink" strokeWidth={1.6} aria-hidden="true" />{label}</>;
          return <li key={href}>{file ? <a href={href} className={look}>{inside}</a> : <Link href={href} className={look}>{inside}</Link>}</li>;
        })}
      </ul>
    </nav>
  );
}
