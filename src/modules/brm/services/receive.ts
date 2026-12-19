/** RECEIVING: from a scanned number to a package on the shelf, with its order if there is one. */
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { ValidationError } from '@/core/errors';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { check, requireId, textField } from '../../_shared/kit/services';
import type { Package, Read } from '../board';
import { packageEntity } from '../entities';
import { P } from '../permissions';
import { SIZES, carrierOf, dueDay, extraOwed, isTrackingNumber, sameTracking, trackingKey, type PackageSize } from '../rules';
import { brmPackages } from '../schema';
import { cutoffsOf, loadSettings, pricesOf, type BrmSettings } from '../settings';
import { activePackages, detailsSchema, getPackage, lockPackages, readIn } from './packages';

const t = brmPackages;

export type Lookup =
  | { kind: 'expected'; key: string | null; packages: Read[] }
  | { kind: 'known'; key: string; package: Read }
  | { kind: 'unknown'; key: string | null; carrier: string | null };

/** Whose is it? By tracking number: what is expected first, then everything already handled. Otherwise by the name, order or room on the label. */
export async function lookUp(s: Scope, raw: string): Promise<Lookup> {
  const typed = raw.trim().slice(0, 200);
  if (typed.length < 2) throw new ValidationError('Scan the label, or type the tracking number, name or order number.');
  const key = trackingKey(typed);
  const waiting = (await activePackages(s)).filter((p) => p.status === 'expected' && !p.closed);
  const byNumber = waiting.filter((p) => sameTracking(p.trackingKey, key));
  if (byNumber.length) return { kind: 'expected', key, packages: byNumber };
  if (isTrackingNumber(key)) {
    const ending = key.length >= 10 ? sql`(right(${t.trackingKey}, ${key.length}::int) = ${key} or (length(${t.trackingKey}) >= 10 and right(${key}, length(${t.trackingKey})) = ${t.trackingKey}))` : undefined;
    const [known] = await s.db.select().from(t).where(and(s.where(t), or(eq(t.trackingKey, key), ending))).orderBy(desc(t.receivedAt)).limit(1);
    if (known) return { kind: 'known', key, package: readIn(s, [known])[0] };
  }
  const typedWords = typed.toLowerCase().replace(/^#/, '').split(/\s+/);
  const about = (p: Read) => `${p.recipient ?? ''} ${p.building ?? ''} ${p.room ?? ''}`.toLowerCase();
  const byWords = waiting.filter((p) => !p.stale).filter((p) => p.orderNumber === typedWords.join('') || typedWords.every((word) => about(p).includes(word)) || (p.trackingKey && key && key.length >= 4 && p.trackingKey.endsWith(key)));
  // Found by words or by its last digits: what was typed is not its number, so it must not replace it.
  if (byWords.length) return { kind: 'expected', key: null, packages: byWords.slice(0, 12) };
  return { kind: 'unknown', key: isTrackingNumber(key) ? key : null, carrier: carrierOf(key) };
}

const arrivalSchema = z.object({ actualSize: z.enum(SIZES.map((x) => x.key) as [PackageSize, ...PackageSize[]], 'Choose the size.'), shelf: textField('The shelf', 40), tracking: textField('The tracking number', 80) });
type Arrival = z.infer<typeof arrivalSchema>;

/** What arriving changes on a package that has an order. */
function arrive(s: Scope, p: Package, arrival: { at: Date; by: string; size: PackageSize | null; shelf: string | null; key: string | null; tracking: string | null }, settings: BrmSettings) {
  const extra = extraOwed(p.paidSize, arrival.size, pricesOf(settings));
  return {
    status: 'here' as const,
    receivedAt: arrival.at,
    receivedBy: arrival.by,
    actualSize: arrival.size,
    shelf: arrival.shelf,
    dueOn: dueDay(p.orderedAt ?? arrival.at, arrival.at, cutoffsOf(settings), s.ctx.business.timeZone),
    extraCents: extra,
    extraStatus: extra ? ('owed' as const) : null,
    // The label on the box is right; what was typed on the order may not be. Kept from then on.
    ...(arrival.key && !sameTracking(p.trackingKey, arrival.key) ? { tracking: arrival.tracking, trackingKey: arrival.key, carrier: carrierOf(arrival.key) ?? p.carrier, detailsEdited: Boolean(p.trackingKey) || p.detailsEdited } : {}),
  };
}

/** Puts an expected package on the shelf. */
export async function checkIn(ctx: BusinessContext, id: string, raw: Record<string, string>, now: Date = new Date()): Promise<Package> {
  const v: Arrival = check(arrivalSchema, raw);
  const settings = await loadSettings(ctx);
  return withScope(ctx, P.packagesWrite, async (s) => {
    await lockPackages(s);
    const p = await getPackage(s, id);
    if (p.status !== 'expected') throw new ValidationError('This package was already checked in.');
    if (p.closed) throw new ValidationError('This order was refunded or cancelled. Hold the package instead and ask the customer.');
    return updateRecord(s, packageEntity, id, arrive(s, p, { at: now, by: ctx.actor.name, size: v.actualSize, shelf: v.shelf, tracking: v.tracking, key: trackingKey(v.tracking) }, settings));
  });
}

const holdSchema = detailsSchema.pick({ recipient: true, carrier: true, tracking: true, shelf: true }).extend({ actualSize: arrivalSchema.shape.actualSize });

/** A package with no order: kept on the shelf until its order comes in or somebody finds the owner. */
export async function holdPackage(ctx: BusinessContext, raw: Record<string, string>, now: Date = new Date()): Promise<Package> {
  const v = check(holdSchema, raw);
  const key = trackingKey(v.tracking);
  if (!key && !v.recipient) throw new ValidationError('Enter the tracking number, or at least the name on the label.');
  return withScope(ctx, P.packagesWrite, async (s) => {
    await lockPackages(s);
    if (key) {
      const [again] = await s.db.select({ id: t.id }).from(t).where(and(s.where(t), eq(t.trackingKey, key), inArray(t.status, ['here', 'out']))).limit(1);
      if (again) throw new ValidationError('A package with this number is already in the mailroom.');
    }
    return createRecord(s, packageEntity, { ...v, trackingKey: key, carrier: v.carrier ?? carrierOf(key), status: 'here', receivedAt: now, receivedBy: ctx.actor.name });
  });
}

/** The held package WAS the expected one: what was recorded when it arrived moves over, and the held row is put away. */
export async function joinPackages(s: Scope, held: Package, expected: Package, settings: BrmSettings): Promise<void> {
  await updateRecord(s, packageEntity, expected.id, arrive(s, expected, { at: held.receivedAt ?? new Date(), by: held.receivedBy ?? s.ctx.actor.name, size: held.actualSize, shelf: held.shelf, key: held.trackingKey, tracking: held.tracking }, settings));
  await archiveRecord(s, packageEntity, held.id);
}

export async function matchHeld(ctx: BusinessContext, heldId: string, expectedId: string): Promise<string> {
  requireId(expectedId, 'order');
  const settings = await loadSettings(ctx);
  return withScope(ctx, P.packagesWrite, async (s) => {
    await lockPackages(s);
    const [held, expected] = [await getPackage(s, heldId), await getPackage(s, expectedId)];
    if (!held.held) throw new ValidationError('This package already has an order.');
    if (expected.status !== 'expected' || expected.closed) throw new ValidationError('That order is not waiting for a package any more.');
    await joinPackages(s, held, expected, settings);
    return expected.id;
  });
}

/** Held packages waiting for exactly this number. */
export async function heldWith(s: Scope, key: string): Promise<Package | undefined> {
  const held = await s.db.select().from(t).where(and(s.where(t), eq(t.status, 'here'), isNull(t.orderId)));
  return held.find((p) => sameTracking(p.trackingKey, key));
}

export const receivedToday = async (s: Scope, since: Date): Promise<Read[]> => readIn(s, await s.db.select().from(t).where(and(s.where(t), sql`${t.receivedAt} >= ${since.toISOString()}`)).orderBy(desc(t.receivedAt)).limit(50));
