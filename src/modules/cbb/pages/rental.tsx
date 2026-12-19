/** ONE RENTAL: where the bed is, what comes next, who to call, and everything that happened. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { buttonClass } from '@/ui/button';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatDay, formatMoney } from '@/ui/format';
import { Card, Field, PageHeader, inputClass } from '@/ui/layout';
import { Badge } from '@/ui/badge';
import { DORM_NAMES } from '../../_shared/campus/dorms';
import { BackLink, EmailLink, Fact, Facts, Notes, Notice, OutsideLink, PageLink, PhoneLink, SeenAt, Select, StepTrack } from '../../_shared/kit/kit';
import { photosOf } from '../../_shared/kit/photos';
import { teamNames } from '../../_shared/kit/services';
import { getOrder } from '../../_shared/shop/read';
import { keptCents } from '../../_shared/shop/money';
import { addChargeAction, addNoteAction, cancelVisitAction, correctRentalAction, scheduleOneAction, settleChargeAction, settleConditionAction, updatePlaceAction } from '../actions';
import type { Bed, Visit } from '../board';
import { OrderSource } from '../../_shared/kit/shop-tables';
import { P } from '../permissions';
import { CHARGE_LABELS, CONDITIONS, STAGES, conditionLabel, refundUntil, sizeLabel, visitNoun, type ChargeKind } from '../rules';
import { cbbOrders } from '../schema';
import { bedsOfOrder, getBed, todayIn } from '../services/beds';
import { chargesOf, type Charge } from '../services/charges';
import { notesFor } from '../services/rentals';
import { admin } from '../services/shopify';
import { VISIT_PHOTO, visitsOf } from '../services/visits';
import { loadSettings, usualCharges, type CbbSettings } from '../settings';
import { BedBadges, FormDialog, PlanFields, TextArea, bedLine, bedName, orderAddress, placeOf, whenOf, windowOf, type Bind } from './parts';

type Seen = { bed: Bed; today: string; bind: Bind; base: string };

function NextStep({ bed, today, bind, base, team, canPlan }: Seen & { team: string[]; canPlan: boolean }) {
  const { visit, waitsFor } = bed;
  if (!waitsFor) return null;
  const noun = waitsFor === 'delivery' ? 'delivery' : 'pickup';
  const plan = canPlan ? (
    <FormDialog key="plan" testId="plan-visit" label={visit ? 'Change the day' : `Plan the ${noun}`} title={visit ? `Change the ${noun}` : `Plan the ${noun}`} variant={visit ? 'secondary' : 'primary'} submitLabel="Put on the schedule" action={scheduleOneAction.bind(null, ...bind, bed.rental.id)}>
      <PlanFields id="plan" team={team} today={today} visit={visit} />
    </FormDialog>
  ) : null;
  return (
    <Card title="Next" tone={bed.late || bed.overdue || bed.refundedButOut ? 'rose' : 'sky'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-56 text-sm text-zinc-800">
          {visit ? <><strong>{visitNoun(visit.kind)}</strong> {whenOf(visit, today)}{visit.crew ? `, ${visit.crew}` : ''}.</> : bed.refundedButOut ? 'This order was refunded, but the student still has the bed. Plan the pickup.' : waitsFor === 'delivery' ? 'Not on the schedule yet.' : bed.toSchedule ? 'Time to plan the pickup.' : `The student has the bed. ${bed.term?.pickupFrom ? `Pickups start ${formatDay(bed.term.pickupFrom)}.` : 'The pickup dates for this term are not set yet.'}`}
        </p>
        <div className="flex flex-wrap gap-2">
          {visit ? <Link href={`${base}/schedule/${visit.id}`} className={buttonClass({ variant: 'primary' })}>Open the stop</Link> : null}
          {plan}
          {visit && canPlan ? <ConfirmButton action={cancelVisitAction.bind(null, ...bind, visit.id)} variant="ghost" size="md" confirmTitle="Take it off the schedule?" confirmBody="The bed goes back to “To schedule”." confirmLabel="Take it off">Take off the schedule</ConfirmButton> : null}
        </div>
      </div>
    </Card>
  );
}

function PlaceForm({ bed, bind, bedsOnOrder }: Seen & { bedsOnOrder: number }) {
  const r = bed.rental;
  const field = (name: 'studentName' | 'phone' | 'email' | 'room', label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => <Field label={label} htmlFor={`place-${name}`}><input id={`place-${name}`} name={name} defaultValue={r[name] ?? ''} className={inputClass} {...props} /></Field>;
  return (
    <FormDialog testId="edit-place" label={r.building ? 'Edit' : 'Fill in the address'} variant={r.building ? 'secondary' : 'primary'} title="Student and address" description="Changes stay here. Shopify is not touched, and a later update will not undo them." submitLabel="Save" action={updatePlaceAction.bind(null, ...bind, r.id)}>
      <SeenAt row={r} />
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2">
        <Field label="Building" htmlFor="place-building"><input id="place-building" name="building" list="dorm-names" defaultValue={r.building ?? ''} className={inputClass} placeholder="Start typing" autoComplete="off" /></Field>
        {field('room', 'Room')}
      </div>
      <datalist id="dorm-names">{DORM_NAMES.map((d) => <option key={d} value={d} />)}</datalist>
      <Field label="Getting there (optional)" htmlFor="place-notes"><TextArea id="place-notes" name="placeNotes" defaultValue={r.placeNotes ?? ''} maxLength={500} placeholder="Entrance, elevator, roommate" /></Field>
      {field('studentName', 'Student')}
      <div className="grid gap-2 sm:grid-cols-2">{field('phone', 'Phone', { type: 'tel' })}{field('email', 'Email', { type: 'email' })}</div>
      {bedsOnOrder > 1 ? <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-800"><input type="checkbox" name="wholeOrder" value="1" className="size-5 sm:size-4" />Use this for all {bedsOnOrder} beds on the order</label> : null}
    </FormDialog>
  );
}

function CorrectForm({ bed, bind, today }: Seen) {
  const r = bed.rental;
  return (
    <FormDialog testId="correct-rental" label="Correct a mistake" variant="ghost" title="Correct this rental" description="For when something was recorded wrongly, or happened without the app." submitLabel="Save the correction" action={correctRentalAction.bind(null, ...bind, r.id)}>
      <SeenAt row={r} />
      <Field label="Where is the bed?" htmlFor="c-stage"><Select id="c-stage" name="stage" defaultValue={r.stage}>{STAGES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}<option value="canceled">Called off, no delivery</option></Select></Field>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Delivered on" htmlFor="c-delivered"><input id="c-delivered" type="date" name="deliveredOn" max={today} defaultValue={r.deliveredOn ?? ''} className={inputClass} /></Field>
        <Field label="Picked up on" htmlFor="c-returned"><input id="c-returned" type="date" name="returnedOn" max={today} defaultValue={r.returnedOn ?? ''} className={inputClass} /></Field>
      </div>
      <Field label="Shape it came back in (if picked up)" htmlFor="c-condition"><Select id="c-condition" name="condition" defaultValue={r.condition ?? ''}><option value="">Not picked up</option>{CONDITIONS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select></Field>
      <Field label="Why called off (if it was)" htmlFor="c-reason"><input id="c-reason" name="cancelReason" maxLength={300} defaultValue={r.cancelReason ?? ''} className={inputClass} /></Field>
    </FormDialog>
  );
}

function Charges({ bed, bind, charges, canWrite, settings }: Seen & { charges: Charge[]; canWrite: boolean; settings: CbbSettings }) {
  const usual = usualCharges(settings);
  const suggested: ChargeKind = bed.rental.condition === 'damaged' || bed.rental.condition === 'missing' ? 'damage' : bed.rental.condition === 'needs_cleaning' ? 'cleaning' : 'missed_visit';
  return (
    <Card title="Charges" tone="violet" actions={canWrite ? (
      <FormDialog testId="add-charge" label="Add a charge" title="Write down a charge" description="This only keeps track of it. Collect the money in Shopify." submitLabel="Add it" action={addChargeAction.bind(null, ...bind, bed.rental.id)}>
        <Field label="For" htmlFor="charge-kind" help={`Usual amounts: ${(Object.keys(CHARGE_LABELS) as ChargeKind[]).filter((k) => usual[k]).map((k) => `${CHARGE_LABELS[k].toLowerCase()} ${formatMoney(usual[k])}`).join(', ')}.`}><Select id="charge-kind" name="kind" defaultValue={suggested}>{Object.entries(CHARGE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></Field>
        <Field label="Amount ($)" htmlFor="charge-amount"><input id="charge-amount" name="amount" inputMode="decimal" required defaultValue={(usual[suggested] / 100).toFixed(2)} className={inputClass} /></Field>
        <Field label="Note (optional)" htmlFor="charge-note"><input id="charge-note" name="note" maxLength={300} className={inputClass} /></Field>
      </FormDialog>
    ) : null}>
      {charges.length === 0 ? <p className="text-sm text-zinc-600">None.</p> : (
        <ul className="divide-y divide-zinc-100">
          {charges.map((c) => (
            <li key={c.id} data-testid="charge-row" className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span><strong className="tabular-nums">{formatMoney(c.amountCents)}</strong> {CHARGE_LABELS[c.kind]}{c.note ? `: ${c.note}` : ''}<span className="block text-xs text-zinc-600">Added {formatDay(c.addedOn)}{c.settledOn ? `, ${c.status} ${formatDay(c.settledOn)}` : ''}</span></span>
              <span className="flex items-center gap-2">
                <Badge tone={c.status === 'owed' ? 'amber' : c.status === 'paid' ? 'green' : 'neutral'}>{c.status === 'owed' ? 'Owed' : c.status === 'paid' ? 'Paid' : 'Waived'}</Badge>
                {canWrite ? c.status === 'owed' ? <><ConfirmButton action={settleChargeAction.bind(null, ...bind, c.id, 'paid')}>Mark paid</ConfirmButton><ConfirmButton variant="ghost" action={settleChargeAction.bind(null, ...bind, c.id, 'waived')}>Waive</ConfirmButton></> : <ConfirmButton variant="ghost" action={settleChargeAction.bind(null, ...bind, c.id, 'owed')}>Undo</ConfirmButton> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const OUTCOME: Record<Visit['status'], string> = { scheduled: 'Planned', done: 'Done', missed: 'Missed', canceled: 'Taken off' };

function History({ visits, photos, file }: { visits: Visit[]; photos: Map<string, { id: string }[]>; file: string }) {
  return (
    <Card title="Visits" tone="emerald">
      {visits.length === 0 ? <p className="text-sm text-zinc-600">None recorded in the app.</p> : (
        <ul className="space-y-3">
          {visits.map((v) => (
            <li key={v.id} className="border-l-2 border-zinc-200 pl-3 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium text-zinc-900">{visitNoun(v.kind)}, {formatDay(v.day)} <Badge tone={v.status === 'done' ? 'green' : v.status === 'missed' ? 'red' : v.status === 'scheduled' ? 'blue' : 'neutral'}>{OUTCOME[v.status]}</Badge></p>
              <p className="text-zinc-600">{[windowOf(v), v.finishedBy ?? v.crew, v.outcomeNote].filter(Boolean).join(' · ')}</p>
              {/* eslint-disable-next-line @next/next/no-img-element -- a private photo, served by the app itself */}
              {photos.get(v.id)?.map((p) => <a key={p.id} href={`${file}/${p.id}`} target="_blank" rel="noopener noreferrer" className="mt-2 mr-2 inline-block"><img src={`${file}/${p.id}`} alt={`Photo from the ${visitNoun(v.kind).toLowerCase()}`} className="h-28 rounded-md border border-zinc-200 object-cover" /></a>)}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export async function RentalPage({ ctx, params, basePath }: PortalPageProps) {
  const bind = [ctx.business.slug, ctx.environment] as const;
  const [canPlan, seesMoney] = [can(ctx, P.rentalsWrite), can(ctx, P.moneyRead)];
  const settings = await loadSettings(ctx);
  const data = await withScope(ctx, P.rentalsRead, async (s) => {
    const bed = await getBed(s, params.id);
    const visits = await visitsOf(s, bed.rental.id);
    const photos = new Map<string, { id: string }[]>();
    for (const v of visits.filter((x) => x.status === 'done' || x.status === 'missed')) photos.set(v.id, await photosOf(s, VISIT_PHOTO, v.id));
    return { today: todayIn(s), bed, visits, photos, siblings: await bedsOfOrder(s, bed.rental.orderId), order: await getOrder(s, cbbOrders, bed.rental.orderId), notes: await notesFor(s, { rentalId: bed.rental.id }), charges: seesMoney ? await chargesOf(s, [bed.rental.id]) : [] };
  });
  const team = canPlan ? await teamNames(ctx) : [];
  const { bed, today, order, siblings } = data;
  const r = bed.rental;
  const seen: Seen = { bed, today, bind, base: basePath };
  const refund = r.stage === 'with_student' ? refundUntil(r.deliveredOn, settings.returnDays, today) : null;

  return (
    <div className="space-y-4">
      <BackLink href={`${basePath}/rentals`}>Rentals</BackLink>
      <PageHeader title={bedName(bed)} description={`Order #${r.orderNumber}${siblings.length > 1 ? `, bed ${r.ordinal} of ${siblings.length}` : ''} · ${bedLine(bed)}`} actions={<span className="flex flex-wrap items-center gap-2"><BedBadges bed={bed} today={today} />{canPlan ? <CorrectForm {...seen} /> : null}</span>} />
      {bed.group === 'canceled' ? <Notice tone="sky" title={r.canceledInShopify ? 'Refunded or cancelled in Shopify' : 'Called off'}>{r.cancelReason ?? 'Nothing to deliver.'}</Notice> : <StepTrack steps={STAGES} current={bed.likelyDelivered ? 'to_deliver' : r.stage} />}
      {bed.risk === 'high' && bed.group === 'to_deliver' && !bed.likelyDelivered ? <Notice tone="red" title="Shopify’s fraud check is worried about this order" action={<OutsideLink button href={admin.order(order.shopifyId, order.orderNumber)}>Look at it in Shopify</OutsideLink>}>Check the payment before you deliver a bed.</Notice> : null}
      {bed.likelyDelivered ? <Notice tone="amber" title="Was this bed delivered?">It was sold for a move-in that is over, but no delivery was ever recorded. Use “Correct a mistake” to say it is with the student, or plan the delivery below.</Notice> : null}
      {bed.outOfUse ? (
        <Notice tone="amber" title={`Came back: ${conditionLabel(r.condition).toLowerCase()}`} action={can(ctx, P.stockWrite) ? <span className="flex flex-wrap gap-2"><ConfirmButton size="md" action={settleConditionAction.bind(null, ...bind, r.id, 'back_in_use')}>{r.condition === 'missing' ? 'It turned up' : 'Ready to rent again'}</ConfirmButton><ConfirmButton size="md" variant="danger" action={settleConditionAction.bind(null, ...bind, r.id, 'written_off')} confirmTitle="Write off this bed?" confirmBody="It is taken off the number of beds you own." confirmLabel="Write it off">Write it off</ConfirmButton></span> : null}>It is not counted as free to rent until this is settled.</Notice>
      ) : null}
      <NextStep {...seen} team={team} canPlan={canPlan} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Student and address" tone="sky" actions={canPlan ? <PlaceForm {...seen} bedsOnOrder={siblings.length} /> : null}>
          <Facts half>
            <Fact label="Where">{r.building ? placeOf(bed) : <span className="font-medium text-amber-800">No campus address yet</span>}</Fact>
            <Fact label="Address on the order">{orderAddress(order.shipTo)}</Fact>
            <Fact label="Phone"><PhoneLink phone={r.phone} /></Fact>
            <Fact label="Email"><EmailLink email={r.email} /></Fact>
            {r.placeNotes ? <Fact label="Getting there">{r.placeNotes}</Fact> : null}
          </Facts>
        </Card>
        <Card title="Rental" tone="sky">
          <Facts half>
            <Fact label="Bed">{sizeLabel(r.size)}</Fact>
            <Fact label="Sheets">{r.sheets === null ? 'Not said' : r.sheets ? 'Included' : 'No'}</Fact>
            <Fact label="Term">{bed.term?.label}</Fact>
            <Fact label="Delivered">{r.deliveredOn ? formatDay(r.deliveredOn) : r.stage === 'to_deliver' ? 'Not yet' : 'Yes, day not known'}</Fact>
            <Fact label="Picked up">{r.returnedOn ? `${formatDay(r.returnedOn)}, ${conditionLabel(r.condition).toLowerCase()}` : r.stage === 'returned' ? `Yes, ${conditionLabel(r.condition).toLowerCase()}` : 'Not yet'}</Fact>
            {refund ? <Fact label="May return it for a refund until">{formatDay(refund)}</Fact> : null}
          </Facts>
        </Card>
        <Card title="Order" tone="neutral" actions={<OrderSource orderNumber={order.orderNumber} href={admin.order(order.shopifyId, order.orderNumber)}>Open in Shopify</OrderSource>}>
          <Facts half>
            <Fact label="Ordered">{formatDay(r.placedOn)}</Fact>
            <Fact label="Customer">{r.customerId && can(ctx, 'customers.read') ? <PageLink href={`${basePath}/customers/${r.customerId}`}>{order.buyerName ?? 'Open'}</PageLink> : order.buyerName}</Fact>
            {seesMoney ? <Fact label={siblings.length > 1 ? `Paid for all ${siblings.length} beds` : 'Paid'}><PageLink href={`${basePath}/money/orders/${order.id}`}>{formatMoney(keptCents(order))}</PageLink></Fact> : null}
            {siblings.length > 1 ? <Fact label="Other beds on it">{siblings.filter((b) => b.rental.id !== r.id).map((b) => <PageLink key={b.rental.id} href={`${basePath}/rentals/${b.rental.id}`} className="mr-2">Bed {b.rental.ordinal}</PageLink>)}</Fact> : null}
            {order.note ? <Fact label="Note in Shopify">{order.note}</Fact> : null}
          </Facts>
        </Card>
        {seesMoney ? <Charges {...seen} charges={data.charges} canWrite={can(ctx, P.moneyWrite)} settings={settings} /> : null}
        <History visits={data.visits} photos={data.photos} file={`/console/${ctx.business.slug}/${ctx.environment}/app-file/visit-photo`} />
        <Notes action={addNoteAction.bind(null, ...bind, { rentalId: r.id })} notes={data.notes} canWrite={can(ctx, P.visitsWrite)} />
      </div>
    </div>
  );
}
