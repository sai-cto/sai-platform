/** Working on a lease: the new lease and renewal pages, and the cards that change one on its own page. */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import type { BusinessContext } from '@/core/tenancy/context';
import { ActionForm } from '@/ui/action-form';
import { buttonClass } from '@/ui/button';
import { ConfirmButton } from '@/ui/confirm-button';
import { Card, EmptyState, Field, PageHeader, inputClass } from '@/ui/layout';
import { addLeaseAction, addPersonAction, cancelLeaseAction, giveNoticeAction, makeRentHolderAction, moveInAction, moveOutAction, removePersonAction, renewLeaseAction, updateTermsAction, withdrawNoticeAction } from '../lease-actions';
import { isSigned } from '../lease-rules';
import { P } from '../permissions';
import { offersOn } from '../portal/renewals';
import { addDays, isActive } from '../rules';
import type { sareLeases } from '../schema';
import { leaseDefaults, type LeaseDefaults } from '../services/lease-defaults';
import { getLeaseDetail, type Party } from '../services/leases';
import { unitOptions } from '../services/maintenance';
import { fullName, today } from '../services/portfolio';
import { runHere } from '../switchover';
import { formatDay, ROLE_LABELS, Select } from './parts';

type Lease = typeof sareLeases.$inferSelect;

const dollars = (cents: number) => (cents ? (cents / 100).toFixed(2) : '');
const yearAfter = (start: string) => addDays(`${Number(start.slice(0, 4)) + 1}${start.slice(4)}`, -1);

/** Changing who is on a lease or its rent is a manager's work. */
export function canManageLeases(ctx: BusinessContext): boolean {
  return can(ctx, P.recordsWrite) && can(ctx, P.moneyRead);
}

type Terms = { startDate: string; endDate: string; rentCents: number; depositCents: number; signing: string; notes: string };

function TermsFields({ id, terms }: { id: string; terms: Terms }) {
  return (
    <>
      <Field label="Starts" htmlFor={`${id}-start`}><input id={`${id}-start`} name="startDate" type="date" required defaultValue={terms.startDate} className={inputClass} /></Field>
      <Field label="Ends" htmlFor={`${id}-end`} help="Empty for month to month"><input id={`${id}-end`} name="endDate" type="date" defaultValue={terms.endDate} className={inputClass} /></Field>
      <Field label="Rent a month ($)" htmlFor={`${id}-rent`} help="For the whole unit"><input id={`${id}-rent`} name="rent" required inputMode="decimal" defaultValue={dollars(terms.rentCents)} placeholder="1850.00" className={inputClass} /></Field>
      <Field label="Deposit ($)" htmlFor={`${id}-deposit`} help="0 if none"><input id={`${id}-deposit`} name="deposit" required inputMode="decimal" defaultValue={(terms.depositCents / 100).toFixed(2)} className={inputClass} /></Field>
      <Field label="Lease document" htmlFor={`${id}-signing`} help="Only a signed lease starts by itself">
        <Select id={`${id}-signing`} name="signing" defaultValue={terms.signing}>
          <option value="none">Not sent yet</option>
          <option value="out_for_signing">Out for signing</option>
          <option value="signed">Signed by everyone</option>
          <option value="on_file">Signed on paper, on file</option>
        </Select>
      </Field>
      <Field label="Notes (optional)" htmlFor={`${id}-notes`} className="sm:col-span-2"><textarea id={`${id}-notes`} name="notes" rows={2} maxLength={2000} defaultValue={terms.notes} className={`${inputClass} h-auto`} /></Field>
    </>
  );
}

function PersonFields({ id, person }: { id: string; person?: LeaseDefaults['person'] }) {
  return (
    <>
      <Field label="First name" htmlFor={`${id}-first`}><input id={`${id}-first`} name="firstName" maxLength={100} defaultValue={person?.firstName} className={inputClass} /></Field>
      <Field label="Last name" htmlFor={`${id}-last`}><input id={`${id}-last`} name="lastName" required maxLength={200} defaultValue={person?.lastName} className={inputClass} /></Field>
      <Field label="Email" htmlFor={`${id}-email`} help="How they sign in to the resident portal"><input id={`${id}-email`} name="email" type="email" maxLength={200} defaultValue={person?.email} className={inputClass} /></Field>
      <Field label="Phone" htmlFor={`${id}-phone`}><input id={`${id}-phone`} name="phone" type="tel" maxLength={40} defaultValue={person?.phone} className={inputClass} /></Field>
    </>
  );
}

const GRID = 'grid grid-cols-1 items-start gap-3 sm:grid-cols-2';

export async function NewLeasePage({ ctx, basePath, searchParams }: PortalPageProps) {
  const { units, from } = await withScope(ctx, P.recordsWrite, async (s) => ({ units: await unitOptions(s), from: await leaseDefaults(s, { unitId: searchParams.unit, applicationId: searchParams.application }) }));
  const sorted = [...units].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title="New lease" description="Start with the resident who holds the rent. Add roommates and co-signers on the next page." />
      <Card>
        <ActionForm action={addLeaseAction.bind(null, ctx.business.slug, ctx.environment)} submitLabel="Create lease" className={GRID}>
          {from.applicationId ? <input type="hidden" name="applicationId" value={from.applicationId} /> : null}
          <Field label="Unit" htmlFor="nl-unit" className="sm:col-span-2">
            <Select id="nl-unit" name="unitId" defaultValue={from.unitId} required>
              <option value="" disabled>Choose a unit</option>
              {sorted.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
          <TermsFields id="nl" terms={from.terms} />
          <h2 className="mt-2 text-sm font-medium text-zinc-900 sm:col-span-2">Resident who holds the rent</h2>
          <PersonFields id="nl" person={from.person} />
        </ActionForm>
      </Card>
      <Link href={`${basePath}/leases`} className="text-sm text-zinc-600 underline-offset-4 hover:underline">Back to leases</Link>
    </div>
  );
}

export async function RenewLeasePage({ ctx, basePath, params }: PortalPageProps) {
  const { detail, offer } = await withScope(ctx, P.recordsWrite, async (s) => ({ detail: await getLeaseDetail(s, params.id), offer: can(ctx, P.leasingRead) ? ((await offersOn(s, [params.id]))[0] ?? null) : null }));
  const { lease, unit, parties } = detail;
  const back = <Link href={`${basePath}/leases/${lease.id}`} className="text-sm text-zinc-600 underline-offset-4 hover:underline">Back to the lease</Link>;
  if (!isActive(lease.status) || !lease.endDate) {
    return <div className="max-w-2xl space-y-4"><PageHeader title={`Renew ${unit.name}`} /><Card><EmptyState title={lease.endDate ? 'Only a lease people live under now can be renewed' : 'This lease has no end date. Set one first, or just change its rent'} /></Card>{back}</div>;
  }
  const start = addDays(lease.endDate, 1);
  const terms: Terms = { startDate: offer?.startDate ?? start, endDate: offer?.endDate ?? yearAfter(start), rentCents: offer?.rentCents ?? lease.rentCents, depositCents: lease.depositCents, signing: 'none', notes: '' };
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title={`Renew ${unit.name}`} description={`Makes next year’s lease for the people who stay. The lease they have now ends by itself on ${formatDay(lease.endDate)}.${offer ? ' Filled in from your renewal offer.' : ''}`} />
      <Card>
        <ActionForm action={renewLeaseAction.bind(null, ctx.business.slug, ctx.environment, lease.id)} submitLabel="Create the new lease" className={GRID}>
          <fieldset className="sm:col-span-2">
            <legend className="mb-1 text-sm font-medium text-zinc-900">Who stays</legend>
            {parties.map((p) => (
              <label key={p.id} className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" name="partyId" value={p.id} defaultChecked className="size-4" /> {fullName(p.person)} <span className="text-zinc-500">{ROLE_LABELS[p.role]}</span></label>
            ))}
          </fieldset>
          <TermsFields id="rl" terms={terms} />
        </ActionForm>
      </Card>
      {back}
    </div>
  );
}

function Tool({ title, hint, open, children }: { title: string; hint: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-t border-zinc-100 py-3 first:border-t-0 first:pt-0 last:pb-0">
      <summary className="cursor-pointer text-sm font-medium text-zinc-900">{title}</summary>
      <p className="mb-3 mt-1 max-w-2xl text-sm text-zinc-600">{hint}</p>
      {children}
    </details>
  );
}

const ROW = 'flex flex-wrap items-end gap-3';

function DayField({ id, label, value, min, max }: { id: string; label: string; value?: string; min?: string; max?: string }) {
  return <Field label={label} htmlFor={id}><input id={id} name="day" type="date" required defaultValue={value} min={min} max={max} className={inputClass} /></Field>;
}

function EndsLease({ label }: { label: string }) {
  return <label className="flex min-h-9 items-center gap-2 text-sm"><input name="endsLease" type="checkbox" className="size-4" /> {label}</label>;
}

/** Move in, notice, move out, renewing, correcting and cancelling, as far as each fits where the lease stands. */
export function LeaseToolsCard({ ctx, basePath, lease }: { ctx: BusinessContext; basePath: string; lease: Lease }) {
  if (!canManageLeases(ctx)) return null;
  const here = runHere(lease);
  const active = isActive(lease.status);
  const renew = active && lease.endDate ? <Link href={`${basePath}/leases/${lease.id}/renew`} className={buttonClass({ variant: 'secondary', size: 'sm' })}>Renew</Link> : null;
  if (!here) return renew ? <Card title="Next year" description="You can make the next lease here while AppFolio still runs this one." actions={renew}>{null}</Card> : null;
  const bind = [ctx.business.slug, ctx.environment, lease.id] as const;
  const day = today();
  return (
    <Card title="Change this lease" actions={renew}>
      {lease.status === 'future' && isSigned(lease.signing) ? (
        <Tool title="Move in" hint="The lease starts by itself on its first day. Record the move-in if they got the keys on another day.">
          <ActionForm action={moveInAction.bind(null, ...bind)} submitLabel="Record move-in" submitVariant="secondary" className={ROW}><DayField id="lt-in" label="Moved in" value={day} max={day} /></ActionForm>
        </Tool>
      ) : null}
      {active ? (
        <Tool title={lease.status === 'notice' ? 'Change the notice' : 'Give notice'} hint={lease.endDate ? `They told you they are leaving. Rent goes on until the lease ends on ${formatDay(lease.endDate)}, unless you end it on the day they leave.` : 'They told you they are leaving. This lease has no end date, so it ends on the day they leave.'}>
          <ActionForm action={giveNoticeAction.bind(null, ...bind)} submitLabel="Save notice" submitVariant="secondary" className={ROW} resetOnSuccess={false}>
            <DayField id="lt-notice" label="Moving out" value={lease.moveOut ?? lease.endDate ?? undefined} min={day} max={lease.endDate ?? undefined} />
            {lease.endDate ? <EndsLease label="The lease ends that day too" /> : null}
          </ActionForm>
          {lease.status === 'notice' ? <div className="mt-3"><ConfirmButton action={withdrawNoticeAction.bind(null, ...bind)} confirmTitle="Are they staying?" confirmBody="Takes the notice back. The lease keeps the end date it has now; change it below if needed." confirmLabel="They are staying" variant="ghost">Withdraw the notice</ConfirmButton></div> : null}
        </Tool>
      ) : null}
      {active ? (
        <Tool title="Move out" hint="They have left and returned the keys. Deductions from the deposit go on the deposit card.">
          <ActionForm action={moveOutAction.bind(null, ...bind)} submitLabel="Record move-out" submitVariant="secondary" className={ROW} resetOnSuccess={false}>
            <DayField id="lt-out" label="Moved out" value={day} max={day} />
            {lease.endDate && lease.endDate > day ? <EndsLease label="The lease ends that day too, with no more rent" /> : null}
          </ActionForm>
        </Tool>
      ) : null}
      <Tool title="Change dates, rent or document" hint="Corrects the lease from now on. Rent that was already charged stays on the ledger as it is.">
        <ActionForm action={updateTermsAction.bind(null, ...bind)} submitLabel="Save changes" className={`${GRID} max-w-2xl`} resetOnSuccess={false}>
          <TermsFields id="lt" terms={{ startDate: lease.startDate ?? '', endDate: lease.endDate ?? '', rentCents: lease.rentCents, depositCents: lease.depositCents, signing: lease.signing ?? 'none', notes: lease.notes ?? '' }} />
        </ActionForm>
      </Tool>
      {lease.status === 'future' ? (
        <Tool title="Cancel this lease" hint="For a lease entered by mistake, or one that fell through. Not possible once something was charged or paid on it.">
          <ConfirmButton action={cancelLeaseAction.bind(null, ...bind)} confirmTitle="Cancel this lease?" confirmBody="It comes off the unit and the leasing board. Its people stay in Residents." confirmLabel="Cancel the lease" variant="danger">Cancel lease</ConfirmButton>
        </Tool>
      ) : null}
    </Card>
  );
}

/** Next to each person on the lease. */
export function PartyButtons({ ctx, lease, party }: { ctx: BusinessContext; lease: Lease; party: Party }) {
  const bind = [ctx.business.slug, ctx.environment, lease.id, party.id] as const;
  const name = fullName(party.person);
  return (
    <span className="flex justify-end gap-1">
      {party.role === 'resident' && !party.isPrimary ? <ConfirmButton action={makeRentHolderAction.bind(null, ...bind)} confirmTitle={`Put the rent in ${name}’s name?`} confirmBody="The next rent is charged to them, unless every roommate has a share." confirmLabel="Yes" variant="ghost" size="sm">Holds the rent</ConfirmButton> : null}
      {!party.isPrimary ? <ConfirmButton action={removePersonAction.bind(null, ...bind)} confirmTitle={`Take ${name} off this lease?`} confirmBody="Whoever co-signs for them comes off too. They no longer see the lease in the resident portal, and their autopay for it stops. What the lease owes together stays with the resident who holds the rent. Rent shares are cleared when a resident leaves, so set them again." confirmLabel="Take off the lease" variant="ghost" size="sm">Remove</ConfirmButton> : null}
    </span>
  );
}

export function canChangePeople(ctx: BusinessContext, lease: Lease): boolean {
  return canManageLeases(ctx) && runHere(lease) && lease.status !== 'past';
}

export function AddPersonCard({ ctx, lease, parties }: { ctx: BusinessContext; lease: Lease; parties: Party[] }) {
  if (!canChangePeople(ctx, lease)) return null;
  const residents = parties.filter((p) => p.role === 'resident');
  return (
    <Card title="Add someone to this lease" description="A roommate, a co-signer or someone who lives there without signing. A new roommate clears the rent shares, so set them again after.">
      <ActionForm action={addPersonAction.bind(null, ctx.business.slug, ctx.environment, lease.id)} submitLabel="Add to lease" submitVariant="secondary" className={`${GRID} max-w-2xl`}>
        <Field label="They are" htmlFor="ap-role">
          <Select id="ap-role" name="role" defaultValue="resident">
            <option value="resident">Resident (signs the lease)</option>
            <option value="cosigner">Co-signer</option>
            <option value="occupant">Occupant (does not sign)</option>
          </Select>
        </Field>
        <Field label="Co-signs for" htmlFor="ap-for" help="Only for a co-signer">
          <Select id="ap-for" name="cosignsForId" defaultValue="">
            <option value="">The whole lease</option>
            {residents.map((r) => <option key={r.id} value={r.personId}>{fullName(r.person)}</option>)}
          </Select>
        </Field>
        <PersonFields id="ap" />
      </ActionForm>
    </Card>
  );
}
