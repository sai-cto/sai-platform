/** Offers to stay another year. The resident's answer tells the office to prepare a lease; it signs nothing. */
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatDay, formatMoney } from '@/ui/format';
import { isDay } from '../billing-rules';
import { P } from '../permissions';
import { isActive } from '../rules';
import { sareLeaseParties, sareLeases } from '../schema';
import { today } from '../services/portfolio';
import type { Resident } from './access';
import { renewalOfferEntity } from './entities';
import { notify } from './notices';
import { parseDollars } from './payments';
import { sareRenewalOffers, type RenewalAnswer } from './schema';

export type RenewalOffer = typeof sareRenewalOffers.$inferSelect;

const day = z.string().refine(isDay, 'Choose a date');
const input = z.object({ startDate: day, endDate: day, rent: z.string(), respondBy: day, note: z.string().trim().max(1000) });

export async function offerRenewal(ctx: BusinessContext, leaseId: string, raw: unknown): Promise<RenewalOffer> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const v = parsed.data;
  const rentCents = parseDollars(v.rent);
  if (!rentCents) throw new ValidationError('Enter the monthly rent in dollars, like 1850.00.');
  if (v.endDate <= v.startDate) throw new ValidationError('The new lease must end after it starts.');
  if (v.respondBy < today()) throw new ValidationError('The answer date has passed already.');
  return withScope(ctx, P.leasingWrite, async (s) => {
    const [lease] = isUuid(leaseId) ? await s.db.select().from(sareLeases).where(and(s.where(sareLeases), eq(sareLeases.id, leaseId))) : [];
    if (!lease || !isActive(lease.status)) throw new ValidationError('Only a lease people live under now can be renewed.');
    for (const old of await s.db.select({ id: sareRenewalOffers.id }).from(sareRenewalOffers).where(and(s.where(sareRenewalOffers), eq(sareRenewalOffers.leaseId, leaseId)))) await archiveRecord(s, renewalOfferEntity, old.id);
    const offer = await createRecord(s, renewalOfferEntity, { leaseId, unitId: lease.unitId, startDate: v.startDate, endDate: v.endDate, rentCents, respondBy: v.respondBy, note: v.note || null });
    const residents = await s.db.select({ personId: sareLeaseParties.personId }).from(sareLeaseParties).where(and(s.where(sareLeaseParties), eq(sareLeaseParties.leaseId, leaseId), eq(sareLeaseParties.role, 'resident')));
    await notify(s, { personIds: residents.map((p) => p.personId), kind: 'lease', title: 'Stay another year?', body: `Your renewal offer is ${formatMoney(rentCents)} a month from ${formatDay(v.startDate)}. Please answer by ${formatDay(v.respondBy)}.`, path: 'documents', dedupeKey: `renewal:${offer.id}` });
    return offer;
  });
}

export function withdrawOffer(ctx: BusinessContext, id: string): Promise<void> {
  return withScope(ctx, P.leasingWrite, (s) => archiveRecord(s, renewalOfferEntity, id));
}

export async function offersOn(s: Scope, leaseIds: string[]): Promise<RenewalOffer[]> {
  if (!leaseIds.length) return [];
  return s.db.select().from(sareRenewalOffers).where(and(s.where(sareRenewalOffers), inArray(sareRenewalOffers.leaseId, leaseIds))).orderBy(desc(sareRenewalOffers.createdAt));
}

/** Only the residents on the lease are asked; not co-signers or occupants. */
const askable = (r: Resident) => r.leases.filter((l) => l.role === 'resident' && isActive(l.status)).map((l) => l.id);

export async function offerFor(r: Resident): Promise<RenewalOffer | null> {
  const [offer] = await withScope(r.ctx, P.propertiesRead, (s) => offersOn(s, askable(r)));
  return offer ?? null;
}

export function answerOffer(r: Resident, id: string, answer: RenewalAnswer): Promise<void> {
  return withScope(r.ctx, P.portalWrite, async (s) => {
    const offer = (await offersOn(s, askable(r))).find((o) => o.id === id);
    if (!offer) throw new NotFoundError('That offer is no longer open.');
    if (offer.respondBy < today()) throw new ValidationError('The answer date has passed. Message the office and we’ll see what we can do.');
    await updateRecord(s, renewalOfferEntity, id, { answer, answeredAt: new Date(), answeredById: r.person.id });
  });
}
