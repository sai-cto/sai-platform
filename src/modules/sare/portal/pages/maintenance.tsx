/** Repairs: the list, a new request, and one request with its progress, photos and conversation. */
import { notFound } from 'next/navigation';
import { NotFoundError } from '@/core/errors';
import { cn } from '@/ui/cn';
import { formatDay, formatPhone, formatWeekday, telHref } from '@/ui/format';
import { livesNow } from '../access';
import { cancelRequestAction, writeAboutRequestAction } from '../actions';
import { CATEGORIES, categoryLabel, CLOSED, listRequests, openRequest, RESIDENT_STATUS, type Request } from '../maintenance';
import { unitLabel } from '../pdfs';
import { openPortal, requireResident } from '../session';
import { ActionButton } from '../ui/forms';
import { Fact, LinkButton, Note, Nothing, PageHead, RowLink, Rows, Section, shortDay, Status, when } from '../ui/kit';
import { RequestForm } from '../ui/request-form';
import { Composer, Thread } from '../ui/thread';

const HOME = '/resident/maintenance';

async function Emergency() {
  const phone = (await openPortal())?.settings.emergencyPhone;
  if (!phone) return null;
  return (
    <Note tone="warn" title="Flooding, no heat, a gas smell or locked out?" className="mb-10" action={<LinkButton look="line" size="sm" href={telHref(phone)}>Call {formatPhone(phone)}</LinkButton>}>
      Call us, day or night. If anyone is in danger, call 911 first.
    </Note>
  );
}

function RequestRow({ request: x }: { request: Request }) {
  const closed = CLOSED.includes(x.status);
  const state = RESIDENT_STATUS[x.status];
  return (
    <RowLink
      href={`${HOME}/${x.id}`} title={x.description} sub={`${categoryLabel(x.category)}${x.requestedAt ? `, sent ${shortDay(x.requestedAt)}` : ''}`}
      right={<Status tone={closed ? (x.status === 'canceled' ? 'plain' : 'ok') : x.status === 'scheduled' ? 'ok' : 'warn'}>{x.status === 'scheduled' && x.scheduledOn ? `Visit ${shortDay(x.scheduledOn)}` : state.label}</Status>}
    />
  );
}

export async function MaintenancePage() {
  const { resident: r } = await requireResident();
  const requests = await listRequests(r);
  const open = requests.filter((x) => !CLOSED.includes(x.status));
  const done = requests.filter((x) => CLOSED.includes(x.status));
  const lives = r.leases.some(livesNow);
  return (
    <>
      <PageHead title="Maintenance">{lives ? <LinkButton href={`${HOME}/new`}>Request a repair</LinkButton> : null}</PageHead>
      <Emergency />
      <div className="space-y-12">
        <Section title="Open">
          {open.length ? <Rows>{open.map((x) => <RequestRow key={x.id} request={x} />)}</Rows> : <Nothing title="Nothing needs fixing">{lives ? 'When you send a request, you can follow it here until it’s done.' : 'Requests are for the people living in the apartment.'}</Nothing>}
        </Section>
        {done.length ? <Section title="Finished"><Rows>{done.map((x) => <RequestRow key={x.id} request={x} />)}</Rows></Section> : null}
      </div>
    </>
  );
}

export async function NewRequestPage() {
  const { resident: r } = await requireResident();
  const homes = r.leases.filter(livesNow);
  const back = { href: HOME, label: 'Maintenance' };
  if (!homes.length) {
    return (
      <>
        <PageHead title="Request a repair" back={back} />
        <Nothing title="Requests are for the home you live in now">For anything else, <LinkButton look="quiet" size="text" href="/resident/messages/new">message the office</LinkButton>.</Nothing>
      </>
    );
  }
  return (
    <>
      <PageHead title="Request a repair" back={back} />
      <Emergency />
      <RequestForm leases={homes.map((l) => ({ id: l.id, name: unitLabel(l) }))} categories={CATEGORIES.map((c) => ({ ...c }))} roommates={homes.some((l) => l.parties.filter((p) => p.role !== 'cosigner').length > 1)} />
    </>
  );
}

const STEPS = ['Received', 'Assigned', 'Scheduled', 'Done'];
const URGENCY: Record<string, string> = { emergency: 'Emergency', urgent: 'Urgent', normal: 'Normal', low: 'No rush' };

export async function RequestPage({ id, sent }: { id: string; sent: boolean }) {
  const { resident: r } = await requireResident();
  const detail = await openRequest(r, id).catch((error) => (error instanceof NotFoundError ? notFound() : Promise.reject(error)));
  const { request: x, mine, messages, photos } = detail;
  const state = RESIDENT_STATUS[x.status];
  const canceled = x.status === 'canceled';
  return (
    <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[1.35fr_1fr]">
      <div className="min-w-0">
        <PageHead title={`${categoryLabel(x.category)} request`} back={{ href: HOME, label: 'Maintenance' }} />
        {sent && x.status === 'new' ? <Note tone="ok" title="We have your request" className="mb-8">The office sees it now. We’ll let you know here and by email when something changes.</Note> : null}
        {canceled ? (
          <p className="text-[17px] text-r-ink-2">This request was cancelled.</p>
        ) : (
          <>
            <ol className="grid grid-cols-4 gap-2" aria-label="Progress">
              {STEPS.map((label, i) => <li key={label} aria-current={i === state.step ? 'step' : undefined} className={cn('border-t-[3px] pt-2 text-sm', i <= state.step ? 'border-r-ink font-medium' : 'border-r-line text-r-ink-3')}>{label}</li>)}
            </ol>
            <p className="mt-5 text-[17px] text-r-ink-2">{x.status === 'scheduled' && x.scheduledOn ? `A visit is planned for ${formatWeekday(x.scheduledOn)}.` : state.detail}</p>
          </>
        )}
        <p className="mt-8 text-[17px] leading-relaxed break-words whitespace-pre-wrap">{x.description}</p>
        {photos.length ? (
          <ul className="mt-6 flex flex-wrap gap-2.5">
            {photos.map((p) => (
              <li key={p.id}>
                <a href={`/resident/files/photo/${p.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-[10px] border border-r-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-r-ink">
                  {/* eslint-disable-next-line @next/next/no-img-element -- private photo, served per request */}
                  {p.contentType.startsWith('image/') ? <img src={`/resident/files/photo/${p.id}`} alt={p.filename} loading="lazy" className="size-32 object-cover sm:size-36" /> : <span className="flex h-14 items-center px-4 text-sm">{p.filename}</span>}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
        {mine ? (
          <Section title="Messages about this request" className="mt-12">
            <div className="pt-6">
              {messages.length ? <Thread messages={messages} /> : <p className="text-[15px] text-r-ink-2">Something to add, or a question? Write to the people handling it.</p>}
              <Composer action={writeAboutRequestAction.bind(null, x.id)} label="Write to the office" />
            </div>
          </Section>
        ) : null}
      </div>
      <aside className="lg:pt-[52px]">
        <Section title="Details">
          <dl className="divide-y divide-r-line">
            <Fact label="Number">{x.number}</Fact>
            <Fact label="Status">{state.label}</Fact>
            <Fact label="Urgency">{URGENCY[x.priority] ?? x.priority}</Fact>
            {x.requestedAt ? <Fact label="Sent">{when(x.requestedAt)}</Fact> : null}
            {x.completedOn ? <Fact label="Finished">{formatDay(x.completedOn)}</Fact> : null}
            <Fact label="If you’re out">{x.entryPermission === 'anytime' ? 'We may come in' : 'We contact you first'}</Fact>
            {x.entryNotes ? <Fact label="Before coming in">{x.entryNotes}</Fact> : null}
            <Fact label="Seen by">{x.sharedWithLease ? 'You, your roommates and the office' : 'You and the office'}</Fact>
          </dl>
        </Section>
        {mine && x.status === 'new' ? <div className="mt-6"><ActionButton action={cancelRequestAction.bind(null, x.id)} ask={{ title: 'Cancel this request?', body: 'We won’t send anyone. You can always send a new one.', yes: 'Cancel request' }}>Cancel this request</ActionButton></div> : null}
      </aside>
    </div>
  );
}
