/** Cards the resident portal adds to a work order (what the resident sent) and to a lease (payments, renewal). */
import type { BusinessContext } from '@/core/tenancy/context';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { Badge } from '@/ui/badge';
import { ConfirmButton } from '@/ui/confirm-button';
import { formatMoney, formatPhone } from '@/ui/format';
import { Card, Field, inputClass } from '@/ui/layout';
import { P } from '../permissions';
import { categoryLabel, REPAIR_PHOTO, type RequestPhoto } from '../portal/maintenance';
import type { Message } from '../portal/messages';
import { offerRenewalAction, recordReceivedPaymentAction, reverseReceivedPaymentAction, setRentSharesAction, updateContactAction, withdrawOfferAction, writeAboutOrderAction } from '../portal/office-actions';
import { RECEIVED_TYPES } from '../portal/office-payments';
import type { sareEmergencyContacts } from '../portal/schema';
import type { RenewalOffer } from '../portal/renewals';
import { addDays } from '../rules';
import type { sareLeases, sareLedgerEntries, sareWorkOrders } from '../schema';
import { today } from '../services/portfolio';
import { Fact, Facts, formatDay, PageLink, Select } from './parts';
import { OfficeThread } from './portal-parts';

type EmergencyContact = typeof sareEmergencyContacts.$inferSelect;
type Order = typeof sareWorkOrders.$inferSelect;
type Lease = typeof sareLeases.$inferSelect;
type Line = typeof sareLedgerEntries.$inferSelect;

/** Only for work orders a resident sent in the portal. `thread` is null for someone without portal access. */
export function ResidentRequestCard({ ctx, basePath, order, resident, photos, thread }: { ctx: BusinessContext; basePath: string; order: Order; resident: { id: string; name: string } | null; photos: RequestPhoto[]; thread: Message[] | null }) {
  if (!order.residentId) return null;
  const files = `${basePath.replace(/\/app$/, '/app-file')}/${REPAIR_PHOTO}`;
  return (
    <Card title="From the resident portal">
      <Facts>
        <Fact label="Sent by">{resident ? <PageLink href={`${basePath}/people/${resident.id}`}>{resident.name}</PageLink> : (order.requestedBy ?? '—')}</Fact>
        <Fact label="About">{categoryLabel(order.category)}</Fact>
        <Fact label="If they’re out">{order.entryPermission === 'anytime' ? <Badge tone="green">May come in</Badge> : <Badge tone="amber">Contact them first</Badge>}</Fact>
        <Fact label="Before coming in">{order.entryNotes ?? '—'}</Fact>
      </Facts>
      {photos.length ? (
        <ul className="mt-4 flex flex-wrap gap-2">
          {photos.map((p) => (
            <li key={p.id}>
              <a href={`${files}${p.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border border-zinc-200 text-sm">
                {/* eslint-disable-next-line @next/next/no-img-element -- private photo, served per request */}
                {p.contentType.startsWith('image/') ? <img src={`${files}${p.id}`} alt={p.filename} loading="lazy" className="size-32 object-cover" /> : <span className="block px-3 py-2">{p.filename}</span>}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {thread ? (
        <div className="mt-5 border-t border-zinc-100 pt-4">
          <h3 className="mb-3 text-sm font-medium text-zinc-900">Messages with the resident</h3>
          <OfficeThread messages={thread} />
          {can(ctx, P.portalWrite) ? (
            <ActionForm action={writeAboutOrderAction.bind(null, ctx.business.slug, ctx.environment, order.id)} submitLabel="Send" submitVariant="secondary" className="mt-4">
              <textarea name="body" required rows={2} maxLength={4000} aria-label="Write to the resident" placeholder="Write to the resident" className={`${inputClass} h-auto`} />
            </ActionForm>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

/** A check, cash or a bank transfer that reached the office. */
export function ReceivedPaymentCard({ ctx, leaseId, payers }: { ctx: BusinessContext; leaseId: string; payers: { id: string; name: string }[] }) {
  if (!can(ctx, P.billingWrite) || payers.length === 0) return null;
  return (
    <Card title="Record a payment" description="For a check, cash or a transfer the office received. It pays the oldest charges first, and the resident gets a receipt in the portal.">
      <ActionForm action={recordReceivedPaymentAction.bind(null, ctx.business.slug, ctx.environment, leaseId)} submitLabel="Record payment" className="grid grid-cols-1 items-end gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_9rem_8rem_9rem_10rem_auto]">
        <Field label="From" htmlFor="rp-person"><Select id="rp-person" name="personId" defaultValue={payers[0].id}>{payers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <Field label="How" htmlFor="rp-type"><Select id="rp-type" name="type" defaultValue="Check">{RECEIVED_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select></Field>
        <Field label="Amount ($)" htmlFor="rp-amount"><input id="rp-amount" name="amount" required inputMode="decimal" placeholder="1850.00" className={inputClass} /></Field>
        <Field label="Check number" htmlFor="rp-ref"><input id="rp-ref" name="reference" maxLength={60} className={inputClass} /></Field>
        <Field label="Received" htmlFor="rp-day"><input id="rp-day" name="day" type="date" required defaultValue={today()} max={today()} className={inputClass} /></Field>
      </ActionForm>
    </Card>
  );
}

/** Next to a payment recorded here, on the ledger. */
export function ReversePaymentButton({ ctx, line, lines }: { ctx: BusinessContext; line: Line; lines: Line[] }) {
  if (!line.billingKey?.startsWith('received:') || line.amountCents <= 0) return null;
  const reversed = line.billingKey.replace(/^received:/, 'reversed:');
  if (lines.some((l) => l.billingKey === reversed)) return null;
  return (
    <ConfirmButton action={reverseReceivedPaymentAction.bind(null, ctx.business.slug, ctx.environment, line.id)} confirmTitle="Reverse this payment?" confirmBody="For a typo or a check that bounced. The charges it paid are open again, and both lines stay on the ledger." confirmLabel="Reverse" variant="ghost">
      Reverse
    </ConfirmButton>
  );
}

const ANSWERS = { interested: { label: 'Wants to stay', tone: 'green' }, declined: { label: 'Moving out', tone: 'red' } } as const;

export function RenewalCard({ ctx, lease, offer }: { ctx: BusinessContext; lease: Lease; offer: RenewalOffer | null }) {
  const canOffer = can(ctx, P.leasingWrite) && (lease.status === 'current' || lease.status === 'notice');
  if (!offer && !canOffer) return null;
  const start = lease.endDate ? addDays(lease.endDate, 1) : today();
  const bind = [ctx.business.slug, ctx.environment] as const;
  return (
    <Card title="Renewal offer" description="The residents see it in the portal and answer there. It is not a signature: the new lease is still signed the way you do now.">
      {offer ? (
        <Facts>
          <Fact label="Rent">{formatMoney(offer.rentCents)} a month</Fact>
          <Fact label="New lease">{formatDay(offer.startDate)} – {formatDay(offer.endDate)}</Fact>
          <Fact label="Answer by">{formatDay(offer.respondBy)}</Fact>
          <Fact label="Answer">{offer.answer ? <Badge tone={ANSWERS[offer.answer].tone}>{ANSWERS[offer.answer].label}</Badge> : 'Waiting'}</Fact>
        </Facts>
      ) : null}
      {offer && canOffer ? <div className="mt-3"><ConfirmButton action={withdrawOfferAction.bind(null, ...bind, offer.id)} confirmTitle="Withdraw this offer?" confirmBody="The residents no longer see it." confirmLabel="Withdraw">Withdraw offer</ConfirmButton></div> : null}
      {!offer && canOffer ? (
        <ActionForm action={offerRenewalAction.bind(null, ...bind, lease.id)} submitLabel="Send offer" className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4">
          <Field label="Rent a month ($)" htmlFor="ro-rent"><input id="ro-rent" name="rent" required inputMode="decimal" defaultValue={(lease.rentCents / 100).toFixed(2)} className={inputClass} /></Field>
          <Field label="From" htmlFor="ro-start"><input id="ro-start" name="startDate" type="date" required defaultValue={start} className={inputClass} /></Field>
          <Field label="To" htmlFor="ro-end"><input id="ro-end" name="endDate" type="date" required defaultValue={addDays(`${Number(start.slice(0, 4)) + 1}${start.slice(4)}`, -1)} className={inputClass} /></Field>
          <Field label="Answer by" htmlFor="ro-by"><input id="ro-by" name="respondBy" type="date" required min={today()} defaultValue={addDays(today(), 30)} className={inputClass} /></Field>
          <Field label="Note to the residents (optional)" htmlFor="ro-note" className="sm:col-span-4"><textarea id="ro-note" name="note" rows={2} maxLength={1000} className={`${inputClass} h-auto`} /></Field>
        </ActionForm>
      ) : null}
    </Card>
  );
}

/** Who pays which part of the rent, when there are roommates. */
export function RentSharesCard({ ctx, lease, residents }: { ctx: BusinessContext; lease: Lease; residents: { id: string; name: string; shareCents: number | null }[] }) {
  if (residents.length < 2) return null;
  const canEdit = can(ctx, P.recordsWrite) && can(ctx, P.billingWrite);
  return (
    <Card title="Who pays what" description={`With a share for each resident, everyone is billed for and sees only their own part, from the next rent on. Left empty, the ${formatMoney(lease.rentCents)} is one amount they owe together.`}>
      {canEdit ? (
        <ActionForm action={setRentSharesAction.bind(null, ctx.business.slug, ctx.environment, lease.id)} submitLabel="Save shares" submitVariant="secondary" className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
          {residents.map((r) => (
            <Field key={r.id} label={`${r.name} ($ a month)`} htmlFor={`share-${r.id}`}>
              <input id={`share-${r.id}`} name={`share:${r.id}`} inputMode="decimal" defaultValue={r.shareCents ? (r.shareCents / 100).toFixed(2) : ''} className={inputClass} />
            </Field>
          ))}
        </ActionForm>
      ) : (
        <Facts>{residents.map((r) => <Fact key={r.id} label={r.name}>{r.shareCents ? formatMoney(r.shareCents) : 'Together'}</Fact>)}</Facts>
      )}
    </Card>
  );
}

export function ContactCard({ ctx, person, contacts }: { ctx: BusinessContext; person: { id: string; email: string | null; phone: string | null }; contacts: EmergencyContact[] }) {
  return (
    <>
      {can(ctx, P.recordsWrite) && can(ctx, P.portalWrite) ? (
        <Card title="Contact details" description="The email is also how they sign in to the resident portal. Changing it ends the old one’s access.">
          <ActionForm action={updateContactAction.bind(null, ctx.business.slug, ctx.environment, person.id)} submitLabel="Save" submitVariant="secondary" className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_14rem_auto]">
            <Field label="Email" htmlFor="pc-email"><input id="pc-email" name="email" type="email" maxLength={200} defaultValue={person.email ?? ''} className={inputClass} /></Field>
            <Field label="Phone" htmlFor="pc-phone"><input id="pc-phone" name="phone" type="tel" maxLength={40} defaultValue={person.phone ?? ''} className={inputClass} /></Field>
          </ActionForm>
        </Card>
      ) : null}
      {contacts.length ? (
        <Card title="Emergency contacts" description="Kept up to date by the resident in the portal.">
          <Facts>{contacts.map((c) => <Fact key={c.id} label={`${c.name} (${c.relationship})`}><span className="block">{formatPhone(c.phone)}</span>{c.email ? <span className="block">{c.email}</span> : null}</Fact>)}</Facts>
        </Card>
      ) : null}
    </>
  );
}
