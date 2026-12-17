/** The lease, an offer to renew it, the building's papers, and statements. */
import { formatDay, formatMoney } from '@/ui/format';
import { dayInZone } from '../../rules';
import { today } from '../../services/portfolio';
import { mainLease, payableLeases } from '../access';
import { answerOfferAction } from '../actions';
import { documentsFor, kindLabel, type ResidentDocument } from '../documents';
import { unitLabel } from '../pdfs';
import { offerFor, type RenewalOffer } from '../renewals';
import { requireResident } from '../session';
import { ActionButton } from '../ui/forms';
import { Fact, FileLink, LinkButton, Note, Nothing, PageHead, Rows, Section } from '../ui/kit';
import { LeaseFacts } from './home';

function DocumentRow({ href, title, sub }: { href: string; title: string; sub: string }) {
  return (
    <li className="flex items-center justify-between gap-6 py-4">
      <div className="min-w-0">
        <p className="text-[15px] font-medium break-words">{title}</p>
        <p className="text-sm text-r-ink-2">{sub}</p>
      </div>
      <FileLink href={href} target="_blank" rel="noreferrer" className="inline-flex min-h-11 shrink-0 items-center">Open<span className="sr-only"> {title}</span></FileLink>
    </li>
  );
}

const row = (d: ResidentDocument) => <DocumentRow key={d.id} href={`/resident/files/document/${d.id}`} title={d.title} sub={`${kindLabel(d.kind)}, added ${formatDay(dayInZone(d.createdAt))}`} />;

export async function DocumentsPage() {
  const { resident: r } = await requireResident();
  const [documents, offer] = await Promise.all([documentsFor(r), offerFor(r)]);
  const lease = mainLease(r);
  const own = documents.filter((d) => d.leaseId);
  const building = documents.filter((d) => !d.leaseId);
  return (
    <>
      <PageHead title="Lease and documents" />
      {offer ? <Renewal offer={offer} current={lease.rentCents} /> : null}
      <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[1.35fr_1fr]">
        <div className="min-w-0 space-y-12">
          <Section title="Your lease">
            {own.length ? <Rows>{own.map(row)}</Rows> : <Nothing title="Your signed lease isn’t here yet">The office adds it. If you need a copy now, <LinkButton look="quiet" size="text" href="/resident/messages/new">ask for one</LinkButton>.</Nothing>}
          </Section>
          <Section title="Building policies and guides">
            {building.length ? <Rows>{building.map(row)}</Rows> : <Nothing title="Nothing shared yet">House rules and move-in and move-out guides will be here.</Nothing>}
          </Section>
          {payableLeases(r).length ? (
            <Section title="Statements">
              <Rows>{payableLeases(r).map((l) => <DocumentRow key={l.id} href={`/resident/files/statement/${l.id}`} title={`Account statement, ${unitLabel(l)}`} sub="Every charge and payment up to today" />)}</Rows>
            </Section>
          ) : null}
        </div>
        <Section title={unitLabel(lease)}><LeaseFacts lease={lease} /></Section>
      </div>
    </>
  );
}

function Renewal({ offer, current }: { offer: RenewalOffer; current: number }) {
  const over = offer.respondBy < today();
  if (over && !offer.answer) return null;
  const change = offer.rentCents - current;
  return (
    <section id="renewal" className="mb-14 scroll-mt-24 rounded-2xl bg-r-wash p-6 sm:p-8">
      <div className="grid gap-x-14 gap-y-6 lg:grid-cols-[1.35fr_1fr]">
        <div className="min-w-0">
          <h2 className="font-r-head text-[22px] leading-tight font-semibold">Stay for another year</h2>
          {offer.note ? <p className="mt-3 max-w-prose text-[15px] leading-relaxed whitespace-pre-wrap text-r-ink-2">{offer.note}</p> : null}
          <div className="mt-6">
            {offer.answer ? (
              <Note tone="ok" className="bg-r-paper" title={offer.answer === 'interested' ? 'You told us you’d like to stay' : 'You told us you’re moving out'} action={over ? undefined : <ActionButton action={answerOfferAction.bind(null, offer.id, offer.answer === 'interested' ? 'declined' : 'interested')}>Change my answer</ActionButton>}>
                {offer.answer === 'interested' ? 'The office will send your new lease to sign.' : 'Thanks for letting us know.'}
              </Note>
            ) : (
              <>
                <div className="flex flex-wrap gap-3">
                  <ActionButton look="main" size="sm" action={answerOfferAction.bind(null, offer.id, 'interested')}>I’d like to stay</ActionButton>
                  <ActionButton look="line" size="sm" action={answerOfferAction.bind(null, offer.id, 'declined')} ask={{ title: 'Moving out?', body: 'We’ll offer the apartment to someone else. You can change your answer until the offer ends.', yes: 'Yes, I’m moving out', no: 'Not sure yet' }}>I’m moving out</ActionButton>
                </div>
                <p className="mt-4 text-sm text-r-ink-2">This isn’t a signature. It tells the office to prepare your new lease.</p>
              </>
            )}
          </div>
        </div>
        <dl className="divide-y divide-r-line">
          <Fact label="Monthly rent" strong>{formatMoney(offer.rentCents)}</Fact>
          <Fact label="Compared to now">{change === 0 ? 'The same' : `${formatMoney(Math.abs(change))} ${change > 0 ? 'more' : 'less'}`}</Fact>
          <Fact label="New lease">{formatDay(offer.startDate)} to {formatDay(offer.endDate)}</Fact>
          <Fact label="Answer by">{formatDay(offer.respondBy)}</Fact>
        </dl>
      </div>
    </section>
  );
}
